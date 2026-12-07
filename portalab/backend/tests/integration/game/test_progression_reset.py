"""Issue 557 — every member back to zero on the whole portal (the production wiring): a member who earned XP,
Coins and Contribution, unlocked an achievement, completed a quest, kept a streak, bought a freeze, owns and
wears a badge (and a free banner), keeps items in their reserve, funded a project, owns a card, unlocked a
statistic and holds rescues bought in the shop. The reset erases all of it — the ledger included, its guards
back afterwards — and keeps the accounts, the definitions (catalog, projects, cards' sets, rules), the
member's preferences and what was spent (a title rescued stays rescued); the economy works again at once."""

import secrets
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from portalab.app.wiring import wire_platform
from portalab.capabilities.catalog import new_registry
from portalab.core.authz_port import Principal
from portalab.core.db import Database
from portalab.core.ids import new_id
from portalab.modules.cards.models import Card, CardSet, Copy, Pack
from portalab.modules.community.models import FeedEntry
from portalab.modules.gamification.models import (
    AppliedEvent,
    FreezeGrant,
    ProgressionPreference,
    QuestProgress,
    StreakDay,
    UserAchievement,
    WheelSpin,
)
from portalab.modules.marketplace.models import Equipped, ProjectFunding, Refund, ReserveItem
from portalab.modules.media.models import QuotaUnits, RescueLedger
from portalab.modules.statistics.models import Unlock
from tests.integration.identity.helpers import create_user

pytestmark = pytest.mark.integration

NOW = datetime(2026, 12, 7, 12, 0, tzinfo=UTC)
PASSPHRASE = "correct horse battery staple"

WIPED = (
    "gamification.transactions",
    "gamification.balances",
    "gamification.user_achievements",
    "gamification.quest_progress",
    "gamification.streak_days",
    "gamification.freeze_grants",
    "gamification.wheel_spins",
    "marketplace.ownerships",
    "marketplace.refunds",
    "marketplace.reserve",
    "marketplace.project_fundings",
    "cards.copies",
    "cards.packs",
    "stats.unlocks",
)
KEPT = (
    "identity.users",
    "marketplace.products",
    "marketplace.product_versions",
    "marketplace.projects",
    "cards.sets",
    "cards.cards",
    "gamification.level_curves",
    "gamification.applied_events",
    "gamification.progression_preferences",
)


async def _count(database: Database, table: str, where: str = "true") -> int:
    async with database.session() as session:
        sql = f"SELECT count(*) FROM {table} WHERE {where}"
        return int(await session.scalar(text(sql)) or 0)


async def _seed(platform: Any, admin: UUID, alice: UUID) -> None:
    boss = Principal(user_id=admin)
    rewards = platform.gamification.rewards
    for value, amount in (("xp", 150), ("coins", 80), ("contribution", 5)):
        await rewards.grant_manual(
            boss, alice, value, amount, reason="earned", idempotency_key=f"seed-{value}"
        )
    catalog = platform.marketplace.catalog
    await catalog.create(
        boss,
        {
            "key": "night_owl",
            "type": "badge",
            "version": {
                "names": {"en": "Night owl", "fr": "Oiseau de nuit"},
                "payload": {"label": "Night owl"},
            },
        },
    )
    await catalog.move(boss, "night_owl", "available")
    owned = await platform.marketplace.grants.grant(boss, alice, "night_owl", "a gift")
    await platform.marketplace.looks.equip(alice, "badges", ["night_owl"])
    project = await platform.marketplace.projects.register("proposal-dark", alice, "Dark mode")
    async with platform.gamification.database.unit_of_work() as uow:
        session = uow.session
        product = await session.scalar(text("SELECT id FROM marketplace.products WHERE key = 'night_owl'"))
        session.add_all(
            [
                UserAchievement(
                    user_id=alice,
                    achievement_key="first_steps",
                    version=1,
                    unlocked_at=NOW,
                    transaction_ids=[],
                ),
                QuestProgress(
                    user_id=alice,
                    quest_key="watch_3",
                    period_key="once",
                    version=1,
                    counts=[3],
                    completed_at=NOW,
                    updated_at=NOW,
                ),
                StreakDay(user_id=alice, day=date(2026, 12, 6)),
                FreezeGrant(source="marketplace:freeze", user_id=alice, count=2, granted_at=NOW),
                WheelSpin(user_id=alice, day=date(2026, 12, 6), segment="coins", kind="coins", spun_at=NOW),
                AppliedEvent(event_id=new_id(), user_id=alice, applied_at=NOW),
                ProgressionPreference(user_id=alice, level="community", updated_at=NOW),
                Refund(ownership_id=owned.id, amount=0, percent=0, reason="test", created_at=NOW),
                Equipped(user_id=alice, slot="banner", value={"key": "free-banner"}, updated_at=NOW),
                ReserveItem(user_id=alice, product_id=product, quantity=2, updated_at=NOW),
                ProjectFunding(
                    project_id=project.id,
                    user_id=alice,
                    amount=10,
                    idempotency_key="fund-1",
                    tranches=[],
                    status="reserved",
                    acknowledged_at=NOW,
                    created_at=NOW,
                ),
                CardSet(
                    key="set-1",
                    object_id=new_id(),
                    kind="film",
                    name="A film",
                    code="AF",
                    fingerprint="f",
                    generated_at=NOW,
                ),
                Unlock(user_id=alice, stat_key="hours_watched", unlocked_at=NOW, reason={}),
                RescueLedger(
                    user_id=alice, delta=2, reason="purchase", source_ref="marketplace:r", created_at=NOW
                ),
                RescueLedger(
                    user_id=alice,
                    delta=-1,
                    reason="rescue",
                    source_ref="rescue:1",
                    object_id=new_id(),
                    title="Saved",
                    created_at=NOW,
                ),
                QuotaUnits(user_id=alice, units_remaining=3, updated_at=NOW),
            ]
        )
        await session.flush()
        card = Card(set_key="set-1", number=1, ident="title", kind="title", name="A film", updated_at=NOW)
        pack = Pack(user_id=alice, source="admin", set_key="set-1", idempotency_key="pack-1", given_at=NOW)
        session.add_all([card, pack])
        await session.flush()
        session.add(Copy(user_id=alice, card_id=card.id, variant="normal", pack_id=pack.id, acquired_at=NOW))


async def test_every_member_starts_again_from_zero(database: Database, tmp_path: Path) -> None:
    platform = wire_platform(
        database, data_dir=tmp_path / "data", capabilities=new_registry(), secret_key=secrets.token_bytes(32)
    )
    await platform.authz.catalog.sync()
    await platform.refresh_config()
    await platform.gamification.start()
    admin = await platform.identity.bootstrap.create_first_admin(
        login="admin", password=secrets.token_urlsafe(16), display_name="Admin", email=None
    )
    alice = await create_user(platform.identity, "alice")
    await _seed(platform, admin, alice)
    async with database.unit_of_work() as uow:  # issue 566: the feed told her quest, and her project
        for kind in ("quest.completed", "project.created"):
            uow.session.add(
                FeedEntry(
                    source_event_id=new_id(),
                    actor_user_id=alice,
                    kind=kind,
                    text_key=f"community:feed.{kind}",
                    params={},
                    visibility_class="community",
                    occurred_at=NOW,
                    created_at=NOW,
                )
            )
    reset = platform.administration.progression_reset
    kept = {table: await _count(database, table) for table in KEPT}

    preview = await reset.preview()
    assert preview["members"] >= 1 and preview["backup"] is True
    counts = preview["counts"]
    assert {"gamification", "marketplace", "cards", "statistics", "media"} <= set(counts)
    assert counts["gamification"]["xp"] == 150 and counts["gamification"]["coins"] == 80
    assert counts["gamification"]["achievements"] == 1 and counts["gamification"]["quests"] == 1
    assert counts["marketplace"]["items"] == 1 and counts["marketplace"]["reserve"] == 2
    assert counts["marketplace"]["fundings"] == 1
    assert counts["cards"] == {"cards": 1, "packs": 1}
    assert counts["statistics"] == {"unlocks": 1}
    assert counts["media"] == {"rescues": 1, "radio_requests": 0, "request_units": 3}
    assert counts["community"] == {"feed": 1}  # her quest told in the feed; not her project

    done = await reset.run(Principal(user_id=admin), PASSPHRASE)

    assert (tmp_path / "data" / "backups" / done["backup"]).is_file()
    for table in WIPED:
        assert await _count(database, table) == 0, table
    for table, before in kept.items():
        assert await _count(database, table) == before, table
    # the badge (sold) is taken off, the free banner stays worn
    assert await _count(database, "marketplace.equipped") == 1
    assert await _count(database, "marketplace.equipped", "slot = 'banner'") == 1
    # what the shop credited to Media is spent to zero; the title rescued stays rescued
    async with database.session() as session:
        rescues = await session.scalar(
            text("SELECT sum(delta) FROM media.rescues WHERE user_id = :u"), {"u": alice}
        )
        units = await session.scalar(
            text("SELECT units_remaining FROM media.request_quota_units WHERE user_id = :u"), {"u": alice}
        )
    assert rescues == 0 and units == 0
    assert await _count(database, "media.rescues", "reason = 'rescue'") == 1
    # the feed no longer tells a progression that is gone; the project she proposed is still told
    assert await _count(database, "community.feed_entries", "kind = 'quest.completed'") == 0
    assert await _count(database, "community.feed_entries", "kind = 'project.created'") == 1
    progress = await platform.gamification.progression.progress(alice)
    assert progress.xp == 0 and progress.coins == 0
    again = await reset.preview()
    assert again["members"] == 0
    assert all(value == 0 for module in again["counts"].values() for value in module.values()), again

    # the economy works again at once, and the ledger is append-only again
    await platform.gamification.rewards.grant_manual(
        Principal(user_id=admin), alice, "xp", 10, reason="after the reset", idempotency_key="after"
    )
    assert (await platform.gamification.progression.progress(alice)).xp == 10
    with pytest.raises(DBAPIError):
        async with database.unit_of_work() as uow:
            await uow.session.execute(text("DELETE FROM gamification.transactions"))
