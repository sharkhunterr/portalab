"""Issue 647 — an answer told as it is made: the model loading (« model »), reading the question
(« understand »), each look-up (``tool_call``), then writing from what it found (« write »)."""

from uuid import UUID

import httpx
import pytest

from tests.integration.ai.conftest import AiHarness, parse_sse, start
from tests.integration.identity.helpers import login

pytestmark = pytest.mark.integration


async def test_the_steps_of_an_answer(
    ai: AiHarness, client: httpx.AsyncClient, people: dict[str, UUID]
) -> None:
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


async def test_after_the_results_the_question_and_its_language_come_again(
    ai: AiHarness, client: httpx.AsyncClient, people: dict[str, UUID]
) -> None:
    """A small model writes in the language of the data it read (English) and drifts from the question: what
    it reads last, after the tools' results, is the member's question and the language to answer in."""
    from portalab.capabilities.ai.testkit import call
    from tests.integration.ai.conftest import make_tool

    ai.tools.register(make_tool("docs.search", "ai.use"))
    await login(client, "ursula")
    conversation = await start(client)
    question = "Est-ce que tous les services fonctionnent ?"
    ai.provider.turns = [[call("docs.search", q="services")], ["Oui, tout fonctionne."]]
    await client.post(f"/api/v1/ai/conversations/{conversation}/messages", json={"content": question})
    written, _ = ai.provider.calls[-1]
    last = written[-1]
    assert last.role == "tool" and last.content.startswith("<tool_result")
    assert last.content.endswith(
        f"(Réponds maintenant, en français, exactement à ma question : « {question} »)"
    )
    # the reminder riding on the question is not repeated in it
    assert last.content.count("Réponds en français") == 0

    conversation = await start(client)
    ai.provider.turns = [[call("docs.search", q="avatar")], ["See the wiki."]]
    await client.post(
        f"/api/v1/ai/conversations/{conversation}/messages", json={"content": "How do I change my avatar?"}
    )
    written, _ = ai.provider.calls[-1]
    assert written[-1].content.endswith(
        "(Now answer exactly my question, in English: « How do I change my avatar? »)"
    )
