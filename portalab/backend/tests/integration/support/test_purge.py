"""An administrator deletes a ticket or a feedback for good: the ticket with its messages, history, tags and
files; the feedback with its history and the ticket made from it. The append-only guards still hold for
everything else, and the support team (without the permission) cannot delete."""

from uuid import UUID

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from tests.integration.identity.helpers import login
from tests.integration.support.conftest import SupportHarness


async def _count(support: SupportHarness, sql: str, **params: object) -> int:
    async with support.full.database.session() as session:
        return int((await session.execute(text(sql), params)).scalar_one())


async def _bug(client: httpx.AsyncClient) -> str:
    await login(client, "ursula")
    sent = await client.post(
        "/api/v1/feedback",
        json={"form_key": "bug_report", "values": {"what": "Clouds in triangles", "steps": "Open"}},
    )
    return str(sent.json()["id"])


async def _converted(client: httpx.AsyncClient) -> tuple[str, str]:
    fid = await _bug(client)
    await login(client, "boss")
    made = await client.post(f"/api/v1/support/feedback/{fid}/convert", json={"target_kind": "ticket"})
    return fid, made.json()["ref"].rsplit("/", 1)[1]


async def test_deleting_a_ticket_takes_everything_it_holds(
    client: httpx.AsyncClient, support: SupportHarness, people: dict[str, UUID]
) -> None:
    fid, tid = await _converted(client)
    assert (await client.post(f"/api/v1/tickets/{tid}/comments", json={"body": "On it"})).status_code == 200
    assert (
        await client.post(f"/api/v1/tickets/{tid}/tags", json={"add": ["ui"], "remove": []})
    ).status_code == 200
    await support.module.attachments.upload(support.p("ursula"), UUID(tid), b"plain text log\n", "log.txt")
    blob = await _blob_key(support, tid)

    assert (await client.delete(f"/api/v1/tickets/{tid}")).status_code == 204

    for table in ("ticket_history", "ticket_comments", "ticket_tags", "attachments"):
        assert (
            await _count(support, f"SELECT count(*) FROM support.{table} WHERE ticket_id = :t", t=UUID(tid))
            == 0
        )
    assert await _count(support, "SELECT count(*) FROM support.tickets WHERE id = :t", t=UUID(tid)) == 0
    assert support.module.blobs is not None
    with pytest.raises(Exception):  # noqa: B017 — the stored file is gone too
        await support.module.blobs.get(blob)
    assert (await client.get(f"/api/v1/tickets/{tid}")).status_code == 404
    # its feedback stays, no longer converted: it may be converted again
    feedback = (await client.get(f"/api/v1/support/feedback/{fid}")).json()
    assert feedback["status"] == "reviewed"
    assert not next(c for c in feedback["conversions"] if c["target"] == "ticket")["done"]
    audited = await _count(
        support,
        "SELECT count(*) FROM audit.audit_entries WHERE action = 'ticket.deleted' AND resource_id = :t",
        t=tid,
    )
    assert audited == 1


async def _blob_key(support: SupportHarness, tid: str) -> str:
    async with support.full.database.session() as session:
        return str(
            (
                await session.execute(
                    text("SELECT blob_key FROM support.attachments WHERE ticket_id = :t"), {"t": UUID(tid)}
                )
            ).scalar_one()
        )


async def test_deleting_a_feedback_takes_the_ticket_made_from_it(
    client: httpx.AsyncClient, support: SupportHarness, people: dict[str, UUID]
) -> None:
    fid, tid = await _converted(client)
    kept = await _bug(client)  # another feedback, untouched
    await login(client, "boss")
    assert (await client.delete(f"/api/v1/support/feedback/{fid}")).status_code == 204

    assert (
        await _count(support, "SELECT count(*) FROM support.feedback_items WHERE id = :f", f=UUID(fid)) == 0
    )
    assert (
        await _count(
            support, "SELECT count(*) FROM support.feedback_events WHERE feedback_id = :f", f=UUID(fid)
        )
        == 0
    )
    assert (
        await _count(
            support, "SELECT count(*) FROM support.feedback_conversions WHERE feedback_id = :f", f=UUID(fid)
        )
        == 0
    )
    assert await _count(support, "SELECT count(*) FROM support.tickets WHERE id = :t", t=UUID(tid)) == 0
    assert (await client.get(f"/api/v1/support/feedback/{fid}")).status_code == 404
    assert (await client.get(f"/api/v1/support/feedback/{kept}")).status_code == 200
    assert (await client.delete(f"/api/v1/support/feedback/{fid}")).status_code == 404


async def test_only_who_holds_the_permission_deletes(
    client: httpx.AsyncClient, support: SupportHarness, people: dict[str, UUID]
) -> None:
    fid, tid = await _converted(client)
    await login(client, "sam")  # the support team manages tickets, but does not delete them
    assert (await client.delete(f"/api/v1/tickets/{tid}")).status_code == 403
    assert (await client.delete(f"/api/v1/support/feedback/{fid}")).status_code == 403
    await login(client, "ursula")  # nor the member who sent it
    assert (await client.delete(f"/api/v1/tickets/{tid}")).status_code == 403
    assert await _count(support, "SELECT count(*) FROM support.tickets WHERE id = :t", t=UUID(tid)) == 1


async def test_the_append_only_guards_still_hold_elsewhere(
    client: httpx.AsyncClient, support: SupportHarness, people: dict[str, UUID]
) -> None:
    fid, tid = await _converted(client)
    other_fid, other_tid = await _converted(client)
    async with support.full.database.unit_of_work() as uow:  # no ticket named: refused
        with pytest.raises(DBAPIError):
            async with uow.session.begin_nested():
                await uow.session.execute(
                    text("DELETE FROM support.ticket_history WHERE ticket_id = :t"), {"t": UUID(tid)}
                )
        # naming one ticket lets only its rows go
        await uow.session.execute(text("SELECT set_config('portalab.purge_ticket', :t, true)"), {"t": tid})
        with pytest.raises(DBAPIError):
            async with uow.session.begin_nested():
                await uow.session.execute(
                    text("DELETE FROM support.ticket_history WHERE ticket_id = :t"), {"t": UUID(other_tid)}
                )
        await uow.session.execute(text("SELECT set_config('portalab.purge_feedback', :f, true)"), {"f": fid})
        with pytest.raises(DBAPIError):  # an update stays refused, even for the feedback named
            async with uow.session.begin_nested():
                await uow.session.execute(
                    text("UPDATE support.feedback_conversions SET target_ref = 'x' WHERE feedback_id = :f"),
                    {"f": UUID(fid)},
                )
        with pytest.raises(DBAPIError):
            async with uow.session.begin_nested():
                await uow.session.execute(
                    text("DELETE FROM support.feedback_conversions WHERE feedback_id = :f"),
                    {"f": UUID(other_fid)},
                )
        await uow.session.rollback()
