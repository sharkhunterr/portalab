# Security policy

## Supported versions

Security fixes go into the latest release. Upgrade to it before reporting, in case the issue is already fixed.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Include:

- the Portalab version (shown in *Administration › About*) and how it is deployed (Docker Compose, Unraid, behind a reverse proxy…);
- what an attacker can do, and what they need first (an account, a role, network access);
- the steps or a request that reproduce it;
- any logs or screenshots that help (remove your own secrets and personal data first).

You will get an answer as soon as possible. The fix is prepared privately, released, and then the report is published with credit to you, unless you prefer to stay anonymous.

## What Portalab does about security

Every release goes through these checks before it is published:

- static analysis of the code (Bandit, Semgrep with the OWASP Top 10 rules);
- known vulnerabilities in dependencies (pip-audit, npm audit) and in the Docker image (Trivy);
- secrets in the repository's history (gitleaks);
- the Dockerfile and Compose file (Hadolint, Trivy config, a hardening test);
- OWASP ZAP against the running image, and the API fuzzed from its OpenAPI contract (Schemathesis);
- more than 75 security test files: permissions, CSRF, sessions, injection, isolation of plugins, crafted archives, secrets and personal data kept out of the logs.

Each release also comes with an SBOM (CycloneDX) of the image.

## Password reset by e-mail

A member who forgot their password can get a reset link by e-mail **only if the administrator turned it on** (off by default; *Configuration › Authentication › Forgotten passwords*), and only while e-mail sending and the portal's public address are set. How it is built:

- **No account enumeration**: the request always gives the same answer after the same minimum time, whether the login or address matches an account or not; whether a link is sent is decided afterwards by the background worker.
- **Who can use it**: local accounts with an e-mail address that were activated. Never the Admin (who resets from the server's command line, so a stolen mailbox cannot take the portal over), single sign-on accounts, household profiles, or suspended, deleted and invited accounts.
- **The link**: a 256-bit random token, stored only as a SHA-256 hash, single use, expiring (30 minutes by default, 2 hours at most), replaced by any new request and made worthless by any password change or a change of the account's e-mail address. It is built from the configured public address, never from the request's `Host` header, and carries the token after `#`, so it never reaches server logs or a `Referer`; the reset page removes it from the address bar and sends it in the request body. The page loads nothing from third parties and is served with `Referrer-Policy: no-referrer`.
- **Rate limits** per network address (requests and failed uses) and per account (e-mails sent), with generic errors.
- **After a reset**: the password policy applies, every session is signed out, a sensitive audit record is written, and the member is told on the portal and by e-mail (this notification cannot be turned off), with what to do if it was not them. A second factor stays on.

Deployment advice lives in [docs/configuration.md](docs/configuration.md): reverse proxy, trusted proxies, plain HTTP on a LAN, going on the internet.
