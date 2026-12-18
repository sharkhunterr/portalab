"""``ai.structured`` (issue 647): one question, its answer read as data — a JSON object following a schema —
for a module that uses the answer rather than shows it (« Une envie ? » picks titles from the library).

The member's own assistant rules hold: ``ai.use``, the kill switch, the rate limit, the daily budget (the
tokens are counted on their day) and the concurrency caps. No tool is offered: the module hands the model
everything it may read. The provider is asked for the schema's shape when it can follow one
(``response_format``); the answer is parsed either way, and the caller still checks every value."""

import asyncio
import dataclasses
import json
import re
import time
from collections.abc import Awaitable, Callable, Mapping
from typing import Any
from uuid import UUID

from portalab.capabilities.ai import AIError, ChatMessage, LLMProvider, ProviderError
from portalab.capabilities.observability import report_ai_call
from portalab.core.authz_port import Authorizer, Principal
from portalab.core.errors import Forbidden
from portalab.modules.ai.errors import AiUnavailable
from portalab.modules.ai.governor import Governor
from portalab.modules.ai.observability import log, metrics
from portalab.modules.ai.permissions import AI_USE
from portalab.modules.ai.principal import ai_principal, subject_of
from portalab.modules.ai.providers.openai_compat import OpenAICompatibleProvider
from portalab.modules.ai.settings import AiConfig

MAX_INPUT = 24_000  # characters of system + user: a module's list of titles, never a whole library
MAX_TOKENS = 1_200
_OBJECT = re.compile(r"\{.*\}", re.DOTALL)
_THOUGHTS = re.compile(r"<think>.*?</think>", re.DOTALL)


class AiNotAllowed(Forbidden):
    default_code = "ai.forbidden"
    default_title = "The assistant is not available to you"


def parse_object(text: str) -> dict[str, Any]:
    """The JSON object in an answer — bare, fenced (```json … ```) or after a thinking model's thoughts."""
    found = _OBJECT.search(_THOUGHTS.sub("", text))
    if found is None:
        raise AIError("no JSON object in the answer")
    try:
        value = json.loads(found.group(0))
    except json.JSONDecodeError as exc:
        raise AIError("the answer is not valid JSON") from exc
    if not isinstance(value, dict):
        raise AIError("the answer is not a JSON object")
    return value


# where a feature's use is kept (the dashboard's): the member, the feature, its outcome, how long it took
UseRecorder = Callable[[UUID, str, str, int], Awaitable[None]]


class StructuredFacade:
    def __init__(
        self,
        provider: Callable[[AiConfig], LLMProvider | None],
        config: Callable[[], AiConfig],
        governor: Governor,
        authorizer: Authorizer,
        recorder: UseRecorder | None = None,
    ) -> None:
        self.provider = provider
        self.config = config
        self.governor = governor
        self.authorizer = authorizer
        self.recorder = recorder

    def offers(self, feature: str) -> bool:
        """Whether the Admin keeps this feature built on the assistant on (Settings > AI)."""
        config = self.config()
        return config.enabled and feature not in config.features_disabled

    async def used(self, principal: Principal, feature: str, outcome: str, latency_ms: int) -> None:
        """Issue 647: the dashboard counts each use of a feature beside the assistant's tools."""
        if self.recorder is None:
            return
        try:
            await self.recorder(subject_of(principal), feature[:60], outcome[:16], max(0, latency_ms))
        except Exception:
            log.warning("ai feature use not recorded")

    def candidates(self, feature: str) -> int:
        """How many titles a feature hands the model to choose from (« Une envie ? »: 15 unless set)."""
        return max(5, min(30, self.config().mood_candidates))

    async def ask(
        self,
        principal: Principal,
        system: str,
        user: str,
        schema: Mapping[str, Any],
        *,
        max_tokens: int = 400,
        on_answer: Callable[[], Awaitable[None]] | None = None,
    ) -> dict[str, Any]:
        member = subject_of(principal)
        try:
            allowed = await self.authorizer.is_allowed(ai_principal(principal), AI_USE)
        except Exception:
            allowed = False
        if not allowed:
            raise AiNotAllowed("The assistant is not available to you.")
        await self.governor.admit(member)
        # a quick reading, not a reflection: a thinking model (qwen3…) answers at once, whatever the chat's
        config = dataclasses.replace(self.config(), provider_reasoning="none")
        provider = self.provider(config)
        if provider is None:
            raise AiUnavailable("The assistant is not configured.")
        messages = [ChatMessage("system", system[:MAX_INPUT]), ChatMessage("user", user[: MAX_INPUT // 2])]
        budget = min(MAX_TOKENS, max(64, max_tokens))
        shape = {
            "type": "json_schema",
            "json_schema": {"name": "answer", "strict": True, "schema": dict(schema)},
        }
        extra = {"response_format": shape} if isinstance(provider, OpenAICompatibleProvider) else {}
        text: list[str] = []
        tokens_in = tokens_out = 0
        started = time.monotonic()
        outcome = "error"
        try:
            async with self.governor.slot(member), asyncio.timeout(max(1, config.request_timeout_seconds)):
                async for item in provider.chat(  # the adapter's own option: response_format
                    messages, (), max_tokens=budget, timeout=config.request_timeout_seconds, **extra
                ):
                    if item.kind == "delta" and item.text:
                        if not text and on_answer is not None:
                            await on_answer()  # the model is loaded and has read: it starts answering
                        text.append(item.text)
                    elif item.kind == "usage":
                        tokens_in += item.tokens_in
                        tokens_out += item.tokens_out
            answer = parse_object("".join(text))
            outcome = "ok"
            return answer
        except (ProviderError, TimeoutError) as exc:
            code = exc.code if isinstance(exc, ProviderError) else "timeout"
            outcome = "timeout" if code == "timeout" else "error"
            metrics.increment(f"ai.provider.errors.{code if code.isidentifier() else 'other'}")
            log.warning("ai structured answer failed", extra={"fields": {"code": code}})
            raise AiUnavailable("The assistant failed to answer.") from exc
        finally:
            await self.governor.record(member, tokens_in, tokens_out, 0)
            report_ai_call(
                provider=config.provider_kind,
                model=config.provider_model or "unknown",
                latency_ms=(time.monotonic() - started) * 1000,
                outcome=outcome,  # type: ignore[arg-type]
                tools=[],
                actions=0,
            )
