"""Issue 280: the sensitive actions (plugins, backups, services, outbound connections) ask the session's
holder to prove who they are again — a stolen session alone does not reach them. The proof: the account's
password, a code of its authenticator app, or (the account's provider) a sign-on where the provider asks to
sign in again (``/auth/oidc/start?confirm=1``, opening a new session already proven). It holds a few
minutes (``RECENT_CONFIRMATION``)."""

from dataclasses import dataclass

from sqlalchemy import select

from portalab.core.authz_port import Principal
from portalab.core.errors import Unauthorized, ValidationFailed
from portalab.modules.identity.context import IdentityContext
from portalab.modules.identity.models import Credential, ExternalIdentity
from portalab.modules.identity.services.auth import AuthService
from portalab.modules.identity.services.common import audit, user_ref
from portalab.modules.identity.services.mfa import MfaService
from portalab.modules.identity.services.oidc import OidcService


@dataclass(frozen=True, slots=True)
class Ways:
    """How this account can prove who holds the session."""

    password: bool
    code: bool
    sso: bool


class StepUpService:
    def __init__(self, ctx: IdentityContext, auth: AuthService, mfa: MfaService, oidc: OidcService) -> None:
        self.ctx = ctx
        self.auth = auth
        self.mfa = mfa
        self.oidc = oidc

    @staticmethod
    def _holder(principal: Principal) -> Principal:
        """The account whose session this is (a household profile rides on its master's)."""
        if principal.user_id is None or principal.session_id is None:
            raise Unauthorized()
        return Principal(user_id=principal.profile_of or principal.user_id, session_id=principal.session_id)

    async def ways(self, principal: Principal) -> Ways:
        holder = self._holder(principal)
        async with self.ctx.database.session() as session:
            password = await session.get(Credential, holder.user_id) is not None
            linked = await session.scalar(
                select(ExternalIdentity.user_id).where(ExternalIdentity.user_id == holder.user_id).limit(1)
            )
        sso = linked is not None and (await self.oidc.settings()).ready
        assert holder.user_id is not None
        return Ways(password=password, code=await self.mfa.enabled(holder.user_id), sso=sso)

    async def confirm(
        self, principal: Principal, *, password: str | None, code: str | None, client_ip: str | None
    ) -> None:
        """The holder proves who they are; the session is then confirmed (refused: the usual wrong-password
        or wrong-code answer, the usual throttling)."""
        holder = self._holder(principal)
        assert holder.user_id is not None and holder.session_id is not None
        if password:
            await self.auth.reauthenticate(holder, password, client_ip=client_ip)
            how = "password"
        elif code:
            await self.mfa.finish(await self.mfa.challenge(holder.user_id), code)
            how = "code"
        else:
            raise ValidationFailed("Give the password or a code.", code="auth.confirm_missing")
        now = self.ctx.now()
        async with self.ctx.database.unit_of_work() as uow:
            await self.auth.sessions.confirm(uow.session, holder.session_id, now)
            await audit(
                self.ctx,
                uow.session,
                "auth.confirmed",
                holder,
                resource=user_ref(holder.user_id),
                context={"method": how},
            )
