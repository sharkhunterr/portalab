"""Request/response bodies of the identity API (contracts/identity-contracts.md)."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"
Visibility = Literal["public", "community", "leaderboard", "private"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LoginRequest(Strict):
    login: str = Field(min_length=1, max_length=256)
    password: str = Field(min_length=1, max_length=1024)


class RegisterRequest(Strict):
    login: str = Field(min_length=1, max_length=64)
    display_name: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=1024)
    email: str | None = Field(default=None, max_length=320, pattern=EMAIL_PATTERN)


class VerifyRequest(Strict):
    token: str = Field(min_length=16, max_length=128)
    password: str | None = Field(default=None, max_length=1024)


class PasswordResetRequest(Strict):
    """Issue 588: « Forgot password? » — the login or the e-mail address of the account."""

    identifier: str = Field(min_length=1, max_length=320)


class PasswordResetConfirm(Strict):
    """Issue 588: the link's token (sent in the body, never in an address) and the new password."""

    token: str = Field(min_length=16, max_length=128)
    password: str = Field(min_length=1, max_length=1024)


class PasswordResetStatus(BaseModel):
    """Issue 588: whether the sign-in page offers « Forgot password? »."""

    enabled: bool


class PasswordConfirmation(Strict):
    password: str = Field(min_length=1, max_length=1024)


class CredentialsConfirmation(Strict):
    login: str = Field(min_length=1, max_length=256)
    password: str = Field(min_length=1, max_length=1024)


class SessionInfo(BaseModel):
    user_id: UUID
    display_name: str | None
    csrf_token: str
    expires_at: datetime


class MfaRequired(BaseModel):
    """Issue 408: the password was right; the second factor's code finishes the sign-in (no session yet)."""

    mfa_required: bool = True
    challenge: str
    expires_in: int


class MfaCode(Strict):
    challenge: str = Field(min_length=10, max_length=128)
    code: str = Field(min_length=6, max_length=32)


class PasswordProof(Strict):
    password: str = Field(min_length=1, max_length=1024)


class MfaConfirm(Strict):
    code: str = Field(min_length=6, max_length=32)


class MfaOff(Strict):
    password: str = Field(min_length=1, max_length=1024)
    code: str = Field(min_length=6, max_length=32)


class MfaStatus(BaseModel):
    enabled: bool
    recovery_codes_left: int


class MfaSetup(BaseModel):
    secret: str
    uri: str
    qr_svg: str


class RecoveryCodes(BaseModel):
    codes: list[str]


class OnboardingStep(BaseModel):
    step: str
    completed_at: datetime | None


class Me(BaseModel):
    id: UUID
    login: str | None
    display_name: str | None
    email: str | None
    state: str
    created_at: datetime
    verified_at: datetime | None
    has_avatar: bool
    onboarding: list[OnboardingStep]
    deletion_due_at: datetime | None = None
    # a password of the portal's own (else the account signs in through the single sign-on)
    has_password: bool = True
    # 032: the household — set when this is a profile (its master); how many profiles the household holds
    profile_of: UUID | None = None
    household_profiles: int = 0


class FieldUpdateBody(Strict):
    value: str | None = Field(default=None, max_length=1000)
    visibility: Visibility = "private"


class ProfilePatch(Strict):
    display_name: str | None = Field(default=None, max_length=64)
    fields: dict[str, FieldUpdateBody] | None = None


class ProfileFieldOut(BaseModel):
    key: str
    value: str | None
    visibility: Visibility


class ProfileOut(BaseModel):
    user_id: UUID
    display_name: str | None
    has_avatar: bool
    fields: list[ProfileFieldOut]


class AdminCreateUser(Strict):
    login: str = Field(min_length=1, max_length=64)
    display_name: str = Field(min_length=1, max_length=64)
    email: str | None = Field(default=None, max_length=320, pattern=EMAIL_PATTERN)
    # issue 583: False = the account is simply created (active, nothing sent, no invitation link)
    invite: bool = True


class VerificationTokenOut(BaseModel):
    user_id: UUID
    verification_token: str
    expires_at: datetime


class CreatedUserOut(BaseModel):
    """``verification_token``/``expires_at`` only for an invited account (``invite``)."""

    user_id: UUID
    verification_token: str | None = None
    expires_at: datetime | None = None


class AdminReason(Strict):
    reason: str = Field(default="admin_action", min_length=1, max_length=64, pattern=r"^[a-z0-9_.:-]+$")


class UserListItem(BaseModel):
    id: UUID
    login: str | None
    display_name: str | None
    state: str
    created_at: datetime
    last_sign_in_at: datetime | None
    email: str | None = None  # administrators only (this list requires ``users.manage``)


class PresenceOut(BaseModel):
    """Issue 671: when an account was last here (administrators only)."""

    id: UUID
    login: str | None
    display_name: str | None
    state: str
    online: bool
    sessions: int
    last_seen_at: datetime | None
    last_sign_in_at: datetime | None
    master: UUID | None  # a household profile's master


class AdminEditUser(Strict):
    """027: what an administrator may correct on an account (empty e-mail removes it)."""

    display_name: str | None = Field(default=None, min_length=1, max_length=64)
    email: str | None = Field(default=None, max_length=320, pattern=r"^$|" + EMAIL_PATTERN)


class UserList(BaseModel):
    items: list[UserListItem]
    next_cursor: str | None


class AdminTransferRequest(Strict):
    target_user_id: UUID
    password: str = Field(min_length=1, max_length=1024)


class AdminPasswordSet(Strict):
    """#348: the administrator's own password (a step-up), then the member's new one."""

    password: str = Field(min_length=1, max_length=1024)
    new_password: str = Field(min_length=1, max_length=1024)


class AdminPasswordSetOut(BaseModel):
    sessions_signed_out: int


class DeletionStatus(BaseModel):
    state: str
    deletion_due_at: datetime | None


class ExportOut(BaseModel):
    id: UUID
    status: str
    requested_at: datetime
    completed_at: datetime | None
    expires_at: datetime | None


class Accepted(BaseModel):
    status: Literal["accepted"] = "accepted"
    detail: str
