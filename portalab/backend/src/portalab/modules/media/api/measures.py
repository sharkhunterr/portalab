"""HTTP API of issue 684: an administrator's measures towards a member — warned, restricted, banned, deleted —
and the member's own. Each is audited (never the words written: who, which kind, what it closes)."""

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from portalab.capabilities.media.access import AccessFailed
from portalab.core.authorization import require
from portalab.core.authz_port import Principal
from portalab.core.errors import NotFound, Unavailable
from portalab.modules.media.api.board import _names
from portalab.modules.media.api.router import Module, User, _audit, _me
from portalab.modules.media.measures.service import MANAGE, Draft

router = APIRouter(prefix="/api/v1", tags=["media"])
Admin = Annotated[Principal, require(MANAGE)]
ProvenAdmin = Annotated[Principal, require(MANAGE, recent=True)]  # no way back: who they are, asked again
Kind = Literal["warning", "restriction", "ban"]
Feature = Literal["requests", "player", "games", "shop", "community", "ai"]


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class MeasureLimit(_In):
    limit: int = Field(ge=1, le=100)  # none at all: close the requests instead (0 is « no limit » in Seerr)
    days: int = Field(ge=1, le=365)


class MeasureQuota(_In):
    movie: MeasureLimit | None = None
    tv: MeasureLimit | None = None


class MeasureIn(_In):
    kind: Kind
    rule: str = Field(default="", max_length=200)
    rules: list[Annotated[int, Field(ge=1, le=40)]] = Field(default_factory=list, max_length=40)
    terms: int | None = Field(default=None, ge=1)  # the version those numbers were read in
    message: str = Field(default="", max_length=2000)
    features: list[Feature] = Field(default_factory=list, max_length=6)
    services: list[UUID] = Field(default_factory=list, max_length=20)
    quota: MeasureQuota | None = None
    channels: list[Literal["portal", "email"]] = Field(default_factory=lambda: ["portal"], max_length=2)  # type: ignore[arg-type]
    ends_at: datetime | None = None

    def draft(self) -> Draft:
        quota = self.quota.model_dump(exclude_none=True) if self.quota else {}
        ends = self.ends_at.astimezone() if self.ends_at is not None else None
        return Draft(
            self.kind,
            self.rule,
            self.message,
            tuple(dict.fromkeys(self.features)),
            tuple(dict.fromkeys(self.services)),
            quota,
            tuple(dict.fromkeys(self.channels)),
            ends,
            tuple(dict.fromkeys(self.rules)),
            self.terms,
        )


class MeasureRuleOut(BaseModel):
    number: int
    title: str
    text: str


class MeasureRuleChoice(MeasureRuleOut):
    alerts: list[str]  # words found in the name of the alerts it answers


class OwnMeasureOut(BaseModel):
    id: UUID
    kind: Kind
    rule: str | None
    rules: list[MeasureRuleOut]
    message: str
    features: list[Feature]
    services: list[str]
    quota: MeasureQuota | None
    created_at: datetime
    ends_at: datetime | None
    read_at: datetime | None


class MeasureOut(OwnMeasureOut):
    channels: list[str]
    emailed: bool | None
    created_by: UUID | None
    author: str | None = None
    lifted_at: datetime | None
    lifted_by: UUID | None
    active: bool
    deleting: bool


class MeasureServiceOut(BaseModel):
    id: UUID
    name: str
    account: str | None
    linked: bool  # no account of theirs is linked: a ban cannot close it


class MeasureAccountOut(BaseModel):
    service_id: UUID
    name: str
    state: Literal["cutting", "cut", "restoring", "restored", "deleted"]
    error: str | None
    needs_password: bool


class MemberMeasuresOut(BaseModel):
    state: str
    name: str | None
    refusal: Literal["self", "administrator", "profile"] | None
    email: bool  # an e-mail can reach them
    terms: int | None  # the version of the terms the rules come from
    rules: list[MeasureRuleChoice]
    measures: list[MeasureOut]
    services: list[MeasureServiceOut]
    accounts: list[MeasureAccountOut]
    quota: bool
    quota_error: str | None


class MeasureLineOut(BaseModel):
    text: str
    why: str


class MeasureBlockOut(BaseModel):
    title: str
    lines: list[MeasureLineOut]


class MeasurePreviewOut(BaseModel):
    subject: str
    body: str
    blocks: list[MeasureBlockOut]
    said_title: str | None
    said: str | None
    notification: str  # the line under the notification's title


class MeasureDeletionIn(_In):
    name: str = Field(min_length=1, max_length=200)


class MeasureDeletionOut(BaseModel):
    due_at: datetime | None


class ServicePasswordOut(BaseModel):
    password: str


@router.get("/me/measures", response_model=list[OwnMeasureOut])
async def my_measures(principal: User, module: Module) -> list[dict[str, Any]]:
    """What was decided about me: the measures in force, and the warnings I have not read."""
    return await module.measures.mine(_me(principal))


@router.post("/me/measures/{measure_id}/read", status_code=204)
async def read_measure(principal: User, measure_id: UUID, module: Module) -> None:
    await module.measures.read(_me(principal), measure_id)


@router.get("/admin/members/{user_id}/measures", response_model=MemberMeasuresOut)
async def member_measures(principal: Admin, user_id: UUID, module: Module) -> dict[str, Any]:
    found = await module.measures.overview(user_id, principal)
    names = await _names(module, (UUID(m["created_by"]) for m in found["measures"] if m["created_by"]))
    for measure in found["measures"]:
        measure["author"] = names.get(UUID(measure["created_by"])) if measure["created_by"] else None
    return found


@router.post("/admin/members/{user_id}/measures/preview", response_model=MeasurePreviewOut)
async def preview_measure(_: Admin, user_id: UUID, body: MeasureIn, module: Module) -> dict[str, Any]:
    """What the member would read, in their language. Nothing is sent."""
    told = await module.measures.told(user_id, body.draft())
    title, said = told.said or (None, None)
    return {
        "subject": told.subject,
        "body": told.body,
        "blocks": [
            {"title": b.title, "lines": [{"text": text, "why": why} for text, why in b.lines]}
            for b in told.blocks
        ],
        "said_title": title,
        "said": said,
        "notification": told.short,
    }


@router.post("/admin/members/{user_id}/measures", response_model=MemberMeasuresOut, status_code=201)
async def take_measure(principal: Admin, user_id: UUID, body: MeasureIn, module: Module) -> dict[str, Any]:
    draft = body.draft()
    row = await module.measures.take(user_id, draft, principal)
    context = {
        "measure": str(row.id),
        "rules": list(draft.rules),
        "terms": draft.terms if draft.rules else None,
        "features": list(draft.features),
        "services": [str(s) for s in draft.services],
        "quota": draft.quota,
        "ends_at": draft.ends_at.isoformat() if draft.ends_at else None,
    }
    await _audit(module, principal, f"member.{draft.kind}", f"member:{user_id}", context)
    return await member_measures(principal, user_id, module)


@router.post("/admin/members/{user_id}/measures/retry", response_model=MemberMeasuresOut)
async def retry_measures(principal: Admin, user_id: UUID, module: Module) -> dict[str, Any]:
    """The services that did not answer are asked again."""
    await module.measures.retry(user_id)
    return await member_measures(principal, user_id, module)


@router.post("/admin/members/{user_id}/measures/deletion", response_model=MeasureDeletionOut)
async def delete_banned(
    principal: ProvenAdmin, user_id: UUID, body: MeasureDeletionIn, module: Module
) -> dict[str, Any]:
    """A banned member deleted: their accounts on the services now, the portal's after its usual delay."""
    due = await module.measures.delete(user_id, body.name, principal)
    await _audit(module, principal, "member.deletion", f"member:{user_id}", {})
    return {"due_at": due}


@router.post("/admin/members/{user_id}/measures/{measure_id}/lift", response_model=MemberMeasuresOut)
async def lift_measure(principal: Admin, user_id: UUID, measure_id: UUID, module: Module) -> dict[str, Any]:
    await module.measures.lift(user_id, measure_id, principal)
    await _audit(
        module, principal, "member.measure_lifted", f"member:{user_id}", {"measure": str(measure_id)}
    )
    return await member_measures(principal, user_id, module)


@router.post("/admin/members/{user_id}/services/{service_id}/password", response_model=ServicePasswordOut)
async def give_password(
    principal: ProvenAdmin, user_id: UUID, service_id: UUID, module: Module
) -> dict[str, str]:
    """A new password where a ban replaced it, shown this once."""
    try:
        password = await module.measures.access.new_password(user_id, service_id)
    except AccessFailed as exc:
        raise Unavailable("The service did not answer.", code="media.measure_service") from exc
    if password is None:
        raise NotFound("No password is to be given there.", code="media.measure_no_password")
    await _audit(
        module, principal, "member.service_password", f"member:{user_id}", {"service": str(service_id)}
    )
    return {"password": password}
