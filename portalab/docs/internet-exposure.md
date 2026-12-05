# Putting Portalab on the internet

Portalab runs as its Docker image (`deploy/docker-compose.yml`) behind a reverse proxy that terminates TLS —
Nginx Proxy Manager (NPM) here — and optionally Authentik for the single sign-on. This page lists what has
to be set for that, and why.

## 1. Tell Portalab who its proxy is (#273)

Behind a proxy, every request reaches Portalab from the proxy's address. Portalab believes the visitor's
address the proxy writes in `X-Forwarded-For` **only from the proxies it is told about**:

```env
# .env next to docker-compose.yml
PORTALAB_TRUSTED_PROXIES=172.18.0.0/16   # the Docker network NPM reaches Portalab on (or NPM's host address)
```

- Find the right value with `docker network inspect <network>` (NPM and Portalab on one network), or use the
  address of the host NPM runs on when Portalab is published on a port.
- Never `0.0.0.0/0`: anyone could then claim any address.
- Without it, every visitor has the proxy's address: one rate limit for the whole community, and one
  visitor probing the API blocks everyone's sign-in for a while. Portalab logs
  `requests arrive through a reverse proxy that is not trusted` when it sees that.

## 2. What answers whom

| Setting (`.env`) | Default in compose | What it opens |
| --- | --- | --- |
| `PORTALAB_HEALTH_NETWORKS` | `127.0.0.1/32,::1/128` | `/healthz`, `/readyz`, `/metrics` (the container's own health check asks from itself) |
| `PORTALAB_SETUP_NETWORKS` | the private ranges | setting a new (or reset) portal up, bringing a backup into it (#275) |

Without a session, besides signing in, the sign-in page reads the site's name and images and its background
(#545): `/api/v1/auth/sign-in-background`. By default that background is a **wall of the library's posters**,
shown to every visitor (titles rated 16 or more are left out; only the posters of the current draw — 40,
drawn again every ten minutes — are served, never the rest of the library). Choose « Neutral » or a pack's
sign-in background in Settings → General if the library's content should stay private.

A portal that is not set up yet answers its arrival wizard to the local networks only: set it up (or import
its backup) from the LAN, then open it to the internet. A request a non-trusted proxy brings never counts as
local, whatever the proxy's own address.

## 3. Nginx Proxy Manager

- Proxy host → scheme `http`, forward to the Portalab container on port `8080`; **Force SSL**, **HTTP/2**,
  **HSTS** on. Websockets support is not needed (live updates are Server-Sent Events; Portalab already sends
  `X-Accel-Buffering: no`).
- NPM forwards `X-Forwarded-For` and `X-Forwarded-Proto` by default — keep it so (the single sign-on builds
  its way back from them).
- Custom locations, or in *Advanced*:

  ```nginx
  location ~ ^/(healthz|readyz|metrics)$ { deny all; }
  ```

- Optional: `/api/v1/admin/` only from the LAN (`allow 192.168.1.0/24; deny all;` in a custom location) —
  the administrators then manage the portal from home only.
- Do not publish the container's port on the router: only NPM is reachable from outside.

## 4. Authentik (single sign-on)

### Setting up the provider (Authentik or any OpenID Connect provider)

Settings → Authentication → *Single sign-on* shows these values with a copy button (also in the
first-run wizard). With `https://portal.example.org` the portal's public address:

| At the provider | Value |
|---|---|
| Provider type | OAuth2/OpenID Connect (Authentik: *Applications → Create with provider*) |
| Client type | Confidential |
| Redirect URI (strict) | `https://portal.example.org/api/v1/auth/oidc/callback` |
| Launch URL (optional, the tile signs straight in) | `https://portal.example.org/api/v1/auth/oidc/start` |
| Scopes | `openid`, `email`, `profile` — the `email` one saying `email_verified: true` (below) |
| Signing key | a certificate (RS256/ES256, e.g. *authentik Self-signed Certificate*); without one Authentik signs with the secret (HS256), which the portal refuses |
| Subject mode | the default (hashed user ID) — never change it later: the accounts are linked by it |

Then in the portal: *Provider's address* = the provider's issuer (Authentik: *OpenID Configuration
Issuer*, e.g. `https://auth.example.org/application/o/portalab/`), the client ID and the client secret.

The redirect URI is built from the address the request arrives at: behind the reverse proxy,
`PORTALAB_TRUSTED_PROXIES` must name it, otherwise the portal sees `http://` and the provider refuses the
redirect URI (`redirect_uri` mismatch).

An `email` scope mapping saying the e-mail is verified (one mapping may serve several applications):

```python
return {
    "email": request.user.email,
    "email_verified": bool(request.user.email),
}
```

Scope name `email`; on the portal's provider, replace *authentik default OAuth Mapping: OpenID 'email'*
with it. Only together with *System → Settings → Allow users to change email* off.

### How accounts are linked

- Accounts are linked by the server: a provider account signs in as the member it is linked to, else the
  member of the same e-mail, else a new member (unless *Create accounts* is off).
- The Admin's account is linked by e-mail **only when Authentik vouches for the e-mail**
  (`email_verified: true` in the `email` scope mapping); otherwise the Admin keeps signing in with their
  password.
- In Authentik: bind the application to the group of the community's members; **forbid members from
  changing their own e-mail** (the user settings flow); enforce MFA on that group.
- A sign-on is finished only in the browser that started it (a short cookie): nobody can sign a victim in
  as themselves with a link.
- A member already linked to an Authentik account is never linked to another one by e-mail (#541): a
  second account carrying their e-mail is refused. A member whose Authentik account was recreated links the
  new one from a browser already signed in to the portal (password or old link).

### Authentik in front of every page (forward-auth) and the direct sign-in

- In NPM, put the Authentik outpost in front of the whole proxy host (Authentik's *Proxy provider*, mode
  *Forward auth (single application)*): nobody reaches a single page of Portalab without an Authentik session,
  and a member disabled in Authentik no longer reaches it at all.
- In Portalab, *Settings → Authentication*: turn on **Sign in straight with the single sign-on** (`identity.oidc.direct`).
  The sign-in page then goes to Authentik by itself; already signed in there, the member comes back signed in.
  Signing out keeps the member on the sign-in page (no immediate sign-in again in that tab).
- The portal password stays reachable at `/login?local=1` — keep it for the Admin, in case Authentik is down.
- Portalab trusts only Authentik's signed ID tokens, never a header set by the proxy: a request that bypasses
  the proxy cannot claim to be someone.

## 4 bis. Sensitive actions ask to confirm it is you (#280)

- The plugins, the backups (create, download), the services (add, change, test a draft), the configuration
  import and the sensitive settings (`security.*` — the outbound allow-list —, `identity.oidc.*`, sessions,
  registration, password policy, `plugins.*`) need a proof of who holds the session less than 5 minutes old:
  a password sign-in counts; otherwise the portal asks the password, a code of the authenticator app, or a
  new Authentik sign-in (Authentik asks to sign in again), then sends the action again.
- A sign-on riding on an older Authentik session (the forward-auth's) proves nothing: Authentik's
  `auth_time` must be newer than the sign-on itself.
- `configuration.manage`, `plugins.manage`, `connectors.manage`, `modules.manage` and `services.manage` belong
  to the Admin only (never granted to a role or a group).
- Sessions: 3 days without activity, 14 days at most; the Admin's 1 day without activity. *My account →
  Sessions* lists where the account is signed in and signs a device, or every other one, out.
- Recommended: turn on the outbound allow-list (*Settings → Security*) once the portal works — it is off by
  default because a call the portal does not declare (a news feed, a notification webhook) would stop.

## 5. Checklist

- [ ] `PORTALAB_TRUSTED_PROXIES` set; no warning about an untrusted proxy in the logs
- [ ] portal set up from the LAN before the proxy host exists
- [ ] `/healthz` from outside answers 401 (or NPM's 403)
- [ ] dependencies up to date (`uv lock --upgrade`, `npm audit --omit=dev`)
- [ ] backups enabled and copied off the machine
- [ ] Authentik outpost in front of the proxy host; *Sign in straight with the single sign-on* on
- [ ] MFA on the Admin's account (Portalab's own, or enforced by Authentik)
- [ ] outbound allow-list on, after checking the portal still reaches what it needs
