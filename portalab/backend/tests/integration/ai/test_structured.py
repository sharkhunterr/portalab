"""Issue 647 — ``ai.structured``: one question, its answer read as a JSON object, as the member and on their
assistant budget (the tokens counted on their day; refused past it, before any provider call); offered as
a capability only while the assistant can answer."""

from uuid import UUID

import pytest
from sqlalchemy import select, text

from portalab.capabilities.ai import STRUCTURED, AIError
from portalab.modules.ai.errors import AiBudgetExceeded, AiUnavailable
from portalab.modules.ai.models import UsageDaily
from tests.integration.ai.conftest import AiHarness

pytestmark = pytest.mark.integration
SCHEMA = {"type": "object", "properties": {"kind": {"type": "string"}}, "required": ["kind"]}


def _facade(ai: AiHarness):  # type: ignore[no-untyped-def]
    providers = ai.full.identity.capabilities.system_providers(STRUCTURED)
    assert providers, "the assistant answers: the capability is offered"
    return providers[0].provider


async def test_answer_read_as_data_and_counted(ai: AiHarness, people: dict[str, UUID]) -> None:
    ai.provider.turns = [['Voici :\n```json\n{"kind": ', '"game"}\n```']]
    answer = await _facade(ai).ask(ai.p("ursula"), "You turn wishes into criteria.", "un jeu", SCHEMA)
    assert answer == {"kind": "game"}
    messages, tools = ai.provider.calls[-1]
    assert [m.role for m in messages] == ["system", "user"] and tools == []  # no tool offered
    async with ai.full.database.session() as session:
        usage = (
            await session.execute(select(UsageDaily).where(UsageDaily.user_id == people["ursula"]))
        ).scalar_one()
    assert usage.requests == 1 and usage.tokens_out == 10


async def test_not_an_object_and_provider_failure(ai: AiHarness, people: dict[str, UUID]) -> None:
    facade = _facade(ai)
    ai.provider.turns = [["Je ne sais pas."]]
    with pytest.raises(AIError):
        await facade.ask(ai.p("ursula"), "s", "u", SCHEMA)
    ai.provider.fail = "unreachable"
    with pytest.raises(AiUnavailable):
        await facade.ask(ai.p("ursula"), "s", "u", SCHEMA)


async def test_refused_past_the_budget_before_any_call(ai: AiHarness, people: dict[str, UUID]) -> None:
    facade = _facade(ai)
    ai.provider.turns = [['{"kind": "movie"}']]
    await facade.ask(ai.p("ursula"), "s", "u", SCHEMA)
    ai.module.config = type(ai.module.config)(
        enabled=True, rate_limit_per_minute=50, daily_token_budget_per_user=100
    )
    async with ai.full.database.unit_of_work() as uow:
        await uow.session.execute(
            text("UPDATE ai.usage_daily SET tokens_in = 1000 WHERE user_id = :u"), {"u": people["ursula"]}
        )
    calls = len(ai.provider.calls)
    with pytest.raises(AiBudgetExceeded):
        await facade.ask(ai.p("ursula"), "s", "u", SCHEMA)
    assert len(ai.provider.calls) == calls


async def test_withdrawn_when_the_assistant_is_off(ai: AiHarness, people: dict[str, UUID]) -> None:
    assert _facade(ai) is not None
    ai.module.config = type(ai.module.config)(enabled=False)
    ai.module.sync_facades()
    assert ai.full.identity.capabilities.system_providers(STRUCTURED) == []


async def test_a_quick_reading_never_a_reflection(ai: AiHarness, people: dict[str, UUID]) -> None:
    from dataclasses import replace

    from portalab.modules.ai.facades.structured import StructuredFacade

    asked: list[str] = []

    def provider_for(config):  # type: ignore[no-untyped-def]
        asked.append(config.provider_reasoning)
        return ai.provider

    ai.module.config = replace(ai.module.config, provider_reasoning="low")
    facade = StructuredFacade(
        provider_for, lambda: ai.module.config, ai.module.governor, ai.full.authz.engine
    )
    ai.provider.turns = [['{"kind": "movie"}']]
    assert await facade.ask(ai.p("ursula"), "s", "u", SCHEMA) == {"kind": "movie"}
    assert asked == ["none"]  # the chat thinks if its settings say so; a reading answers at once


async def test_each_feature_on_until_the_admin_turns_it_off(ai: AiHarness, people: dict[str, UUID]) -> None:
    from dataclasses import replace

    from portalab.capabilities.ai import FEATURE_MOOD

    facade = _facade(ai)
    assert facade.offers(FEATURE_MOOD)  # on by default
    ai.module.config = replace(ai.module.config, features_disabled=[FEATURE_MOOD])
    assert not facade.offers(FEATURE_MOOD)
    assert facade.offers("other.feature")


async def test_the_titles_to_choose_from_as_set(ai: AiHarness, people: dict[str, UUID]) -> None:
    from dataclasses import replace

    from portalab.capabilities.ai import FEATURE_MOOD

    facade = _facade(ai)
    assert facade.candidates(FEATURE_MOOD) == 15  # by default
    ai.module.config = replace(ai.module.config, mood_candidates=25)
    assert facade.candidates(FEATURE_MOOD) == 25
    ai.module.config = replace(ai.module.config, mood_candidates=500)
    assert facade.candidates(FEATURE_MOOD) == 30  # never past what the model can read


async def test_told_once_when_the_model_starts_answering(ai: AiHarness, people: dict[str, UUID]) -> None:
    told: list[int] = []

    async def started() -> None:
        told.append(len(ai.provider.calls))

    ai.provider.turns = [['{"kind": ', '"book"}']]
    answer = await _facade(ai).ask(ai.p("ursula"), "s", "u", SCHEMA, on_answer=started)
    assert answer == {"kind": "book"} and told == [1]  # once, after the call began, not per piece
