"""Issue 647 — an answer told as it is made: the model loading (« model »), reading the question
(« understand »), each look-up (``tool_call``), then writing from what it found (« write »)."""

from uuid import UUID

import httpx
import pytest

from tests.integration.ai.conftest import AiHarness, parse_sse, start
from tests.integration.identity.helpers import login

pytestmark = pytest.mark.integration


async def test_the_steps_of_an_answer(ai: AiHarness, client: httpx.AsyncClient, people: dict[str, UUID]) -> None:
    from portalab.capabilities.ai.testkit import call
    from tests.integration.ai.conftest import make_tool

    ai.tools.register(make_tool("docs.search", "ai.use"))
    await login(client, "ursula")
    conversation = await start(client)
    ai.provider.turns = [[call("docs.search", q="avatar")], ["See ", "the wiki."]]
    body = (
        await client.post(
            f"/api/v1/ai/conversations/{conversation}/messages",
            json={"content": "How do I change my avatar?"},
        )
    ).text
    told = [
        data["step"] if name == "step" else name
        for name, data in parse_sse(body)
        if name in ("step", "tool_call", "done")
    ]
    assert told == ["model", "understand", "tool_call", "write", "done"]


async def test_small_talk_is_only_read_then_answered(
    ai: AiHarness, client: httpx.AsyncClient, people: dict[str, UUID]
) -> None:
    await login(client, "ursula")
    conversation = await start(client)
    ai.provider.turns = [["Hello!"]]
    body = (
        await client.post(f"/api/v1/ai/conversations/{conversation}/messages", json={"content": "Bonjour"})
    ).text
    steps = [data["step"] for name, data in parse_sse(body) if name == "step"]
    assert steps == ["model", "understand"]  # nothing looked up: nothing written « from what it found »
