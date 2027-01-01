"""Privacy participant (T003): media history, play/read activity (027), progress, sessions, account links,
what a member said of a title (#190) and requests are personal (``activity``) — exported and erased with the
account; catalog objects and community aggregates are not personal and stay (requests keep their catalog
effect, the requester is removed)."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import and_, delete, exists, select, update

from portalab.capabilities.privacy_participants import ErasureMode, ExportRecord
from portalab.core.db import Database
from portalab.modules.media.insights.ingest import mark_days
from portalab.modules.media.models import (
    AccessCut,
    Activity,
    AddressPlace,
    BookPosition,
    DeviceVerdict,
    FeedNotified,
    FeedSeen,
    Follow,
    HistoryEntry,
    LiveSitting,
    Measure,
    MediaObject,
    MediaRequest,
    PlaybackSession,
    PlayOrigin,
    QuotaHold,
    QuotaLedger,
    QuotaUnits,
    RadioCreditLedger,
    RadioSitting,
    RescueLedger,
    Review,
    ScreenBeat,
    TasteVerdict,
    UserLink,
    UserProgress,
    WatchParty,
    WatchPartyMember,
    WatchPartyVote,
)


class MediaParticipant:
    def __init__(self, database: Database) -> None:
        self.database = database

    async def export(self, user_id: UUID) -> Sequence[ExportRecord]:
        records: list[ExportRecord] = []
        async with self.database.session() as session:
            for entry, obj in await session.execute(
                select(HistoryEntry, MediaObject)
                .join(MediaObject, MediaObject.id == HistoryEntry.object_id)
                .where(HistoryEntry.user_id == user_id, HistoryEntry.kind != "progress")
                .order_by(HistoryEntry.occurred_at)
            ):
                records.append(
                    ExportRecord(
                        "media.history",
                        {
                            "title": obj.title,
                            "kind": obj.kind,
                            "at": entry.occurred_at.isoformat(),
                            "finished": entry.completed,
                        },
                    )
                )
            for activity, place in (
                await session.execute(
                    select(Activity, AddressPlace)
                    .outerjoin(
                        PlayOrigin,
                        and_(PlayOrigin.service_id == Activity.service_id, PlayOrigin.ref == Activity.ref),
                    )
                    .outerjoin(AddressPlace, AddressPlace.spot == PlayOrigin.spot)
                    .where(Activity.user_id == user_id)
                    .order_by(Activity.started_at)
                )
            ).all():
                records.append(
                    ExportRecord(
                        "media.activity",
                        {
                            "title": activity.title,
                            "series": activity.parent_title,
                            "kind": activity.kind,
                            "at": activity.started_at.isoformat(),
                            "seconds": round(activity.watched_s),
                            "progress": activity.progress,
                            "device": activity.device,
                            "platform": activity.platform,
                            "city": place.city if place is not None else None,  # issue 682
                            "country": place.country if place is not None else None,
                        },
                    )
                )
            for measure in await session.scalars(
                select(Measure).where(Measure.user_id == user_id).order_by(Measure.created_at)
            ):
                records.append(  # issue 684: what the administrators decided about me
                    ExportRecord(
                        "media.measure",
                        {
                            "kind": measure.kind,
                            "rule": measure.rule,
                            "rules": [rule["title"] for rule in measure.rules],
                            "message": measure.message,
                            "at": measure.created_at.isoformat(),
                            "until": measure.ends_at.isoformat() if measure.ends_at else None,
                        },
                    )
                )
            for link in (
                await session.execute(select(UserLink).where(UserLink.user_id == user_id))
            ).scalars():
                records.append(
                    ExportRecord(
                        "media.link",
                        {
                            "service_id": str(link.service_id),
                            "account": link.external_user_id,
                            "verified": link.verified,
                        },
                    )
                )
            for request in (
                await session.execute(select(MediaRequest).where(MediaRequest.requester_user_id == user_id))
            ).scalars():
                records.append(
                    ExportRecord(
                        "media.request",
                        {
                            "title": request.external_ref.get("title"),
                            "state": request.state,
                            "requested_at": request.requested_at.isoformat(),
                        },
                    )
                )
            for credit in (
                await session.execute(select(RadioCreditLedger).where(RadioCreditLedger.user_id == user_id))
            ).scalars():
                records.append(  # issue 184: radio request credits bought and requests made
                    ExportRecord(
                        "media.radio_credit",
                        {
                            "delta": credit.delta,
                            "reason": credit.reason,
                            "at": credit.created_at.isoformat(),
                        },
                    )
                )
            for sitting in (
                await session.execute(select(RadioSitting).where(RadioSitting.user_id == user_id))
            ).scalars():
                records.append(  # #259: the radio heard in the portal, sitting by sitting
                    ExportRecord(
                        "media.radio_sitting",
                        {
                            "started_at": sitting.started_at.isoformat(),
                            "until": sitting.updated_at.isoformat(),
                            "seconds": round(sitting.seconds),
                        },
                    )
                )
            for rescue in (
                await session.execute(select(RescueLedger).where(RescueLedger.user_id == user_id))
            ).scalars():
                records.append(  # #57: rescues bought and titles saved
                    ExportRecord(
                        "media.rescue",
                        {
                            "reason": rescue.reason,
                            "delta": rescue.delta,
                            "title": rescue.title,
                            "at": rescue.created_at.isoformat(),
                        },
                    )
                )
            for book in (
                await session.execute(select(BookPosition).where(BookPosition.user_id == user_id))
            ).scalars():
                records.append(  # #20, #21: where I stopped listening or reading in the portal
                    ExportRecord(
                        "media.book_position",
                        {
                            "object": str(book.object_id),
                            "format": book.format,
                            "position": book.position,
                            "percent": book.percent,
                            "at": book.updated_at.isoformat(),
                        },
                    )
                )
            for verdict, title in await session.execute(
                select(TasteVerdict, MediaObject.title)
                .join(MediaObject, MediaObject.id == TasteVerdict.object_id)
                .where(TasteVerdict.user_id == user_id)
                .order_by(TasteVerdict.updated_at)
            ):
                records.append(  # #190: what I said of a title — like, not for me, seen, later
                    ExportRecord(
                        "media.taste",
                        {"title": title, "verdict": verdict.verdict, "at": verdict.updated_at.isoformat()},
                    )
                )
            for party, member in await session.execute(
                select(WatchParty, WatchPartyMember)
                .join(WatchPartyMember, WatchPartyMember.party_id == WatchParty.id)
                .where(WatchPartyMember.user_id == user_id)
                .order_by(WatchParty.created_at)
            ):
                records.append(  # spec 033: the watch parties I took part in
                    ExportRecord(
                        "media.watch_party",
                        {
                            "kind": party.kind,
                            "screening_at": party.screening_at.isoformat(),
                            "state": party.state,
                            "created_by_me": party.creator_id == user_id,
                            "my_state": member.state,
                        },
                    )
                )
            for vote, title in await session.execute(
                select(WatchPartyVote, MediaObject.title)
                .join(MediaObject, MediaObject.id == WatchPartyVote.object_id)
                .where(WatchPartyVote.user_id == user_id)
                .order_by(WatchPartyVote.at)
            ):
                records.append(  # spec 033: what I answered in a watch party
                    ExportRecord(
                        "media.watch_party_vote",
                        {"title": title, "liked": vote.liked, "at": vote.at.isoformat()},
                    )
                )
            for review, title in await session.execute(
                select(Review, MediaObject.title)
                .join(MediaObject, MediaObject.id == Review.object_id)
                .where(Review.user_id == user_id)
                .order_by(Review.created_at)
            ):
                records.append(  # #355: what I thought of a title
                    ExportRecord(
                        "media.review",
                        {
                            "title": title,
                            "rating": review.rating,
                            "comment": review.comment,
                            "at": review.updated_at.isoformat(),
                        },
                    )
                )
            for follow in (  # #299: what I follow for « Mon fil »
                await session.execute(
                    select(Follow).where(Follow.user_id == user_id).order_by(Follow.created_at)
                )
            ).scalars():
                records.append(
                    ExportRecord(
                        "media.follow",
                        {"kind": follow.kind, "name": follow.label, "at": follow.created_at.isoformat()},
                    )
                )
        return records

    async def erase(self, user_id: UUID, mode: ErasureMode) -> None:
        async with self.database.unit_of_work() as uow:
            session = uow.session
            await session.execute(  # issue 682: from where they watched goes first, it is found by the plays
                delete(PlayOrigin).where(
                    exists().where(
                        Activity.user_id == user_id,
                        Activity.service_id == PlayOrigin.service_id,
                        Activity.ref == PlayOrigin.ref,
                    )
                )
            )
            erased = (
                await session.execute(
                    delete(Activity).where(Activity.user_id == user_id).returning(Activity.started_at)
                )
            ).scalars()
            await mark_days(session, erased)
            for model in (
                HistoryEntry,
                UserProgress,
                PlaybackSession,
                UserLink,
                QuotaUnits,
                QuotaLedger,
                RescueLedger,
                RadioCreditLedger,
                RadioSitting,
                BookPosition,
                TasteVerdict,
                Review,  # #355
                Follow,  # #299
                FeedSeen,
                FeedNotified,
                ScreenBeat,  # 439
                LiveSitting,  # issue 558
                DeviceVerdict,  # issue 682
                Measure,  # issue 684
                AccessCut,
                QuotaHold,
                WatchPartyVote,  # spec 033
                WatchPartyMember,
            ):
                await session.execute(delete(model).where(model.user_id == user_id))
            await session.execute(delete(WatchParty).where(WatchParty.creator_id == user_id))
            await session.execute(
                update(MediaRequest)
                .where(MediaRequest.requester_user_id == user_id)
                # 027: the account id on the request service goes too
                .values(requester_user_id=None, external_ref=MediaRequest.external_ref.op("-")("requester"))
            )
