# Members and roles

Manage accounts and their linked service accounts, roles and permissions, single sign-on with Authentik or any OpenID Connect provider, privacy policies and request quotas.

## Where things are

| Administration hub | Pages |
|---|---|
| **Members & access** | **Members** (`/admin/members`), **Roles & permissions** (`/admin/roles`), **Privacy policies** (`/admin/privacy`), **Terms of use** (`/admin/terms`, see [Content and communication](content.md#terms-of-use)) |
| **Media** | **Request quotas** (`/admin/media-quotas`) |
| **System** | **Configuration** (area Accounts), **Security blocks** |

## Members

**Members**: "Every account of the portal: invite, suspend, reactivate or delete." It has two tabs, **Portal accounts** and **Service accounts**.

### Portal accounts

Each account has a state:

| State | Meaning |
|---|---|
| **Invited** | Created, waiting for the member to choose a password. **Activate** makes the account active at once (no e-mail awaited, the link stops working); an invited account nobody activates is deleted when its link expires. |
| **Active** | Can sign in. |
| **Inactive** | Has not signed in for a while (setting *Inactive account delay*). |
| **Suspended** | Can no longer sign in; its data is kept. |
| **Being deleted** | Waiting for final deletion; the deletion can still be cancelled. |
| **Deleted** | Gone. |

- **Invite a member**: a login, a display name and an optional e-mail. The member receives a link to choose a password; share it as you like (message, e-mail…). It works once and expires; **New link** makes another.
- **Edit** changes the display name, the e-mail and the roles. The User role is implicit; the Admin role is handed over only by transfer.
- **Suspend** and **Reactivate**.
- **Password** (on the member's card, **Profile & roles**): set a new password for a member who signs in with a password of their own — forgotten, or to see the portal as they do. Confirm with your own password; every session of the member is signed out and the change is recorded in the audit log (never the password itself). Share the new password with them yourself. It is not offered on your own card (use **Change my password**), and the Admin's password and the accounts of the single sign-on are changed elsewhere (an Admin who forgot their password gets a new one on the server: `docker compose run --rm portalab admin reset-password --login <login>`). Members can also reset a forgotten password themselves by e-mail when you turn it on (see [Forgotten passwords](#forgotten-passwords-forgot-password)).
- **API tokens** (your own account, **Security**, administrators only): for a script or a diagnosis that calls the portal as you with the header `Authorization: Bearer <token>`. Give it a name, **Read only** (it can only look) or **Full**, and a validity (7, 30, 90 or 365 days, or none). Creating one asks you to confirm it is you (unless you just did); the token is shown once — copy it then — and only its fingerprint is kept. Each token shows when it expires and when it was last used; **Revoke** stops it at once. A suspended account's tokens stop working too.
- **Two-step verification** (on the member's card): when a member lost their phone and their recovery codes, turn their second factor off. Confirm with your own password; the member is told and can turn it back on from their account. It is not offered on your own card, and the Admin's is turned off from their own account only.
- **Delete** starts the deletion: the account waits for the *Account deletion delay*, during which you can **Cancel deletion**; **Confirm deletion (after the legal delay)** finishes it. The Admin account cannot be deleted: transfer the Admin role first.

Open a member's **card** for everything about them, in tabs: **Profile & roles**, **Linked accounts**, **Progression**, **Economy** (give or take Coins, XP, Contribution and items, see [Gamification and economy](gamification-and-economy.md#manual-grants-and-corrections)), **Requests**, **Support** and **Vigilance**, plus **Account suspension**.

### Warnings, restrictions and bans

**Act** sits in the **Vigilance** tab of a member's card, and on each line of **To look at** on the dashboard (the rule the alert answers is then ticked). Nothing is ever decided by Portalab: an alert warns nobody, closes nothing.

| Level | What it does |
|---|---|
| **Warn** | The rules concerned and your own words. Nothing is cut. |
| **Restrict** | Closes only what you tick: requests, playing in the portal, games, shop purchases, community, assistant, their account on a given service. Or lowers their number of requests in Seerr. |
| **Ban** | Signs them out, closes the portal and cuts every linked service account. Can be undone. |
| **Delete for good** | Only for a banned member, their name typed. The service accounts are deleted at once; the portal's account follows after its usual delay. |

- **The rules come from your terms of use**: write them once in **Communication → Terms of use → Rules of the server** (see [Content](content.md)), then tick one or several here. The member reads them as they were written that day, even if the terms change later. **Another reason** is for what no rule says.
- **From a Tracearr alert**, the matching rules are ticked in advance: from a line of **To look at**, those of that alert; from a member's card, those of all the alerts still to look at. You can untick them.
- You read what the member will read before anything leaves. They get a portal notification, an e-mail, or both; a banned member can only be told by e-mail. In the portal, a window comes back at each visit until they answer **I understand**.
- A restriction or a ban lasts 7 days, 30 days, or until you **Lift** it. At the end, everything comes back as it was before.
- A service that does not answer is shown as **Not cut yet** and asked again every 5 minutes, or with **Try again**.
- No measure reaches an administrator, yourself, or a household profile (act on the main account: its profiles follow).
- **Only linked accounts are cut.** The ban names the services where the member has none linked.

What a service allows:

| Service | Cut | Deleted |
|---|---|---|
| Plex | The libraries are no longer shared with them | Removed from the friends of the server |
| Jellyfin, RomM, Authentik | Account disabled | Account deleted |
| Seerr | Every permission removed | Account deleted |
| Grimmory | It cannot disable an account: rights removed, one library left at most, and for a ban the password replaced. Once the ban is lifted, **New password** gives the one to pass on, once | Account deleted |

Plex offers no official way to stop a share from another application: try it first with an account of yours.

### Service accounts

The portal attributes plays, requests and statistics to members through their accounts on the media services. **Service accounts** lists the accounts of every connected service that lists them (Plex, Jellyfin, Seerr, RomM), the member each one is linked to and its pending, unattributed activity.

The tab opens on **Proposed members**: the unlinked accounts that look like the same person across services, grouped — by **same e-mail** first, then **same user name**, then **same name** (display name, user name or the e-mail's name; accents, case and punctuation ignored). A group never holds two accounts of one service. Each proposal goes either to a **new member** (name, login and e-mail taken from the accounts) or to an **existing member** (an account already linked to them, or the same e-mail, login or name). Before applying, change what is wrong in each one: the member it goes to, the new member's name, login and e-mail, its accounts (**take one out**: it becomes a proposal of its own; **Add an account** moves one from another proposal). Groups and known members are ticked; a lone account is left to you. Above the proposals (and on the manual screen), **New members** chooses how members are made: **Create them directly** (the default: active at once, nothing sent; each signs in with the single sign-on — same e-mail — or a password you set from their card) or **Invite them** (an activation link each, e-mailed when the portal sends e-mails, shown once). **Apply the ticked proposals** creates the members that way and links every account, attributing its past activity — through the same endpoints, permissions and audit as the manual screen.

**Advanced: link by hand** opens the manual screen, service by service:

- **Suggestions** match accounts to members by **same e-mail** or **same name**; **Apply the suggestions** links them and attributes their past activity.
- **Link to** a member by hand, or **Unlink**.
- **Create a member from this account**, or **Create the missing members** at once: each new member activates their account from a link, sent by e-mail when the portal sends e-mails, or shown once for you to hand over.

Members can link their own media accounts in **My settings → Media accounts** (see [Media](../members/media.md)).

### Registration and welcome

In Configuration, area Accounts:

| Setting | What it does |
|---|---|
| *Registration* | **Open registration** (people sign up themselves) or **Invitation only**. |
| *Welcome new members*, *Welcome message* | A few welcome steps and a guided tour at the first sign-in: a face and a name, media accounts, how far the member plays (the play gauge, from **Just the media** to **Keen**, see [Playing on the portal](../members/gamification.md#choosing-to-play)), public or anonymous in the community (a screen of its own, whatever the play gauge), their home to their taste, how they are told, a look. |
| *Password length*, *Password hashing strength* | Local password policy. |
| *Idle session expiry*, *Maximum session length* | Sessions. |
| *Verification link validity*, *Data export availability* | Links and exports. |

### Forgotten passwords (« Forgot password? »)

Off by default. In Configuration, area Authentication, section *Forgotten passwords*:

| Setting | What it does |
|---|---|
| *« Forgot password? » by e-mail* | Shows **Forgot password?** on the sign-in page: the member gives their login or e-mail address and receives a link to choose a new password. It can only be turned on once the e-mail sending **and** the portal's public address are set (*Communication*): the link is built from that address, never from the address the request came in on. If e-mail stops working later, the link disappears from the sign-in page by itself. |
| *Validity of a reset link (minutes)* | 30 minutes by default, 5 minutes to 2 hours. |

What it does and does not do:

- **Who can use it**: a local account (a password of its own) with an e-mail address, activated (by its invitation link or by you), active or dormant. Never the **Admin** (the server's command line stays their way: `docker compose run --rm portalab admin reset-password --login <login>`, so that a stolen mailbox cannot take the portal over), never an account linked to the **single sign-on** (its provider's own recovery), a **household profile**, or a suspended, deleted or invited account. Members cannot change their own e-mail address: the address you set on their card is the one the link goes to.
- **Always the same answer**: whatever is typed, the page says « if an account matches, an e-mail was sent », after the same time. Whether an account matched is only decided afterwards, by the worker (keep the `worker` container running, as for every e-mail).
- **The link**: works once, for the time set above; asking again replaces the previous link; changing the password by any other way (the member, you, a previous reset) or changing the member's e-mail address makes it worthless. Only a fingerprint of it is kept.
- **Limits**: five requests per network address, then a growing wait (up to 15 minutes); three e-mails per account, then a growing wait too, so nobody's mailbox gets flooded; wrong links tried from one address are held back as well.
- **After the reset**: the password policy applies, **every session** of the member is signed out, the reset is recorded in the audit log (`identity.password_reset`, sensitive), and the member is told on the portal **and by e-mail** (*Account recovery* notifications cannot be turned off), with what to do if it was not them. A second factor (two-step verification) stays on: the reset does not bypass it.

### Household profiles

A member account can hold **profiles** for the people sharing it at home (a shared Plex account with a family behind it). Each profile is a member of its own — dashboard, recommendations, quests, achievements, streaks, notifications — without a login: it is used from its master account's session, picked on « Who's there? » after signing in, optionally behind a 4–6 digit PIN. A member **makes a household** in their welcome or later from their account page; until then they see nothing of it. See [Households and profiles](../members/households.md).

Profiles are the **household** module: switch it off in the module manager and the picker, « My household » and every profile restriction disappear (existing profiles stay, and cannot be entered). Its setting, in Configuration, area Accounts:

| Setting | What it does |
|---|---|
| *Profiles per account* | How many profiles one account may hold (8 by default, 1 to 20). |

What administrators should know:

- **Economy — each master's choice** in *My household*: a **common pot** (the default) records every XP, Coin and Contribution a profile earns or spends — boosters and rewards too — once more on its master account (a ledger row with `profile_id`), so the master's balances and leaderboard scores are the household's and the profiles stay out of the community; **separate profiles** keep their own wallets and appear in the community, publicly or anonymously. Switching rebuilds the pot from the profiles' balances or gives it back (new ledger rows: the ledger is never rewritten). Daily caps and streaks apply per profile. Profiles never take part in community projects.
- **The administration's charts**: in **Gamification**, **Group profiles on their master in the charts** (on by default) shows a profile's figures on its master's row — a common pot's gains are never counted twice; off, each profile has its own row. The members' streaks list the profiles. An **erased** account (a deleted profile included) leaves no trace on the administration's screens: leaderboards, charts, history and requests.
- **Media services**: profiles are never offered when matching service accounts; plays read from a shared Plex/Jellyfin account stay the master's (whose statistics are therefore the household's, shown to every member as « My household »). A profile plays and reads in the portal with its master's linked account; a stream it starts with the portal's player is remembered (`media.portal_streams`, two days) so the live session the server reports is told the profile's (XP, streak and its own statistics), the master's history row staying the master's. Nothing is changed in Plex, Jellyfin or Tautulli.
- **Restrictions are enforced by the portal**: a kept-out feature withdraws its permissions from the profile whatever its roles grant (shop → `marketplace.purchase`, requests → `media.request`, AI → `ai.use`, community → `community.participate`/`community.propose`, games → `games.play`, support → `tickets.*`, `feedback.submit`); a maximum age (fixed, or from a birth date, growing at each birthday) hides — or, as the master chooses, shows locked — the films and series rated above it from the catalog, title pages, shelves, search, recommendations, « My feed », the media widgets and the player. A title's age is **its rating in the portal's country** (the system language's, see [Customization](customization.md#system-language-and-country)); without one, the strictest of its other ratings — TMDB's for France, the United States, the United Kingdom and Germany, and the media server's (Plex `contentRating`, Jellyfin `OfficialRating`, read at the next library sync); enriched details are looked up again once to fetch the countries' ratings. Without any rating a title is unrated (a child profile hides unrated titles). Any genre may be kept out whatever its rating (horror, thriller, crime, war, or any of the catalog's), so may kinds of content (films, series, books, audiobooks, music, games) and single titles; a profile may be kept to the portal's player and reader (the title page's sources then carry no link to the services); screen time is a week of spans (each open from start to end or with its own time) and a maximum per day, counting **the media only** or **every minute on Portalab** as the master chooses (`household.screen_time_up` once spent; with *every minute*, a guard covers the portal until the next span).
- **Account security** (password, second factor, single sign-on, sessions, deletion, export) answers `household.owner_only` to a profile. Deleting a profile signs out the browsers using it; deleting an account deletes its profiles (and cancelling it keeps them).
- Profiles are never made inactive for dormancy, and are listed in the users table without a login.

## Roles and permissions

**Roles & permissions**: "Who may do what: roles and groups, and the permissions they grant."

### Base roles

| Role | What it is for |
|---|---|
| **User** | Every account holds it: reading the portal, requesting, playing, opening tickets. |
| **Editor** | News and wiki writing and publishing. |
| **Support** | Tickets, incidents, feedback; wiki editing. |
| **Moderator** | Community proposals and community events. |
| **Admin** | Everything. There is exactly one Admin; the role is never granted or removed like the others, only transferred. |

You can create your own roles (**New role**: a key, a name, a base role) and groups (**New group**), then choose a role or a group to see and change its permissions.

### Permissions

**Add the permission** grants a permission to the chosen role or group, with:

- an **Effect**: **Allow** or **Deny**;
- a **Scope**: **Everywhere**, **One module**, **One service**, **One plugin**, **Own objects only** or **Own account only**.

Some permissions are marked **Admin only**: they can never be granted to anyone else. **Sensitive** permissions are audited each time they are allowed or denied, and some actions ask for an explicit confirmation. The assistant and automations never hold more rights than the member they act for (see [Assistant and automations](ai-and-automations.md)).

Shop products of type **Access** can grant a member a permission, only among those listed in *Permissions for sale*, never an Admin-only one.

## Single sign-on (Authentik or OpenID Connect)

Members can sign in with their homelab account through any OpenID Connect provider; Authentik is the tested setup. The sign-in page then shows a "Sign in with …" button.

### In the provider

1. Create an OAuth2/OpenID application for Portalab (confidential client, authorization code).
2. Set its redirect URI to `https://<your portal>/api/v1/auth/oidc/callback`.
3. Make sure the scopes `openid`, `email` and `profile` are provided, and that the `email` scope reports `email_verified: true` for the e-mails the provider has verified.
4. Bind the application to the group of your community's members, **forbid members from changing their own e-mail**, and enforce multi-factor authentication on that group.

### In Portalab

In Configuration, area Accounts:

| Setting | What it does |
|---|---|
| *Enable single sign-on* | Offer the "Sign in with" button on the sign-in page. |
| *Single sign-on provider address* | The issuer URL, for example `https://sso.example.org/application/o/portalab/`. |
| *Single sign-on client ID*, *Single sign-on client secret* | Given by the provider (the secret is write-only). |
| *Single sign-on button name* | The provider's name shown on the button. |
| *Create accounts on first sign-in* | Create a portal account for a provider user who signs in for the first time. |

### How accounts are linked

Accounts are linked **by the server**; nobody links them by hand. When someone signs in through the provider, Portalab looks, in order, for:

1. the member this provider account is already linked to;
2. the member already signed in in this browser, if any;
3. the member with the same e-mail address, when the provider vouches for it (`email_verified: true`);
4. otherwise, a new member, if *Create accounts on first sign-in* is on (else the sign-in is refused).

An e-mail the provider does not vouch for links nobody, and no second account is made with it: the sign-in is refused. Authentik leaves `email_verified` out for its own users. Either make its `email` scope report it, or turn on *Trust the provider's e-mails*, but only if your members cannot change their e-mail at the provider (otherwise anyone there could take a portal account by setting its e-mail).

The **Admin** account is linked by e-mail only when the provider vouches for that e-mail (`email_verified: true`), whatever that setting; otherwise the Admin keeps signing in with their password. A sign-on can only be finished in the browser that started it, so nobody can sign someone else in with a link. The provider's ID token is checked (signature, issuer, audience, expiry, nonce) and the flow uses PKCE.

Behind a reverse proxy, also set the trusted proxies so the sign-on can build its way back: see [Operations](operations.md) and the [internet exposure notes](../../portalab/docs/internet-exposure.md).

A **Service access** product of the shop can name an **Access group** of the identity provider; approving the request can create the account there (see [Gamification and economy](gamification-and-economy.md#orders-to-handle)).

## Privacy policies

Each member decides who sees each kind of their data in their **Privacy center**: **Everyone**, **Portal members**, **Leaderboards only** or **Only me**. A permission alone never reveals private data, even to administrators.

**Privacy policies** shows **Visibility overrides**: "Force a datum private or visible for everyone or one member; their own choice is kept."

1. Choose the **Data** (profile, progression, activity, projects…).
2. Choose the **Rule**: **Force private**, **Force visible** or **Follow the member's choice**.
3. Leave the member empty for everyone, or name one member; give a **Reason**.
4. **Apply**. **Remove the override** brings members' own choices back.

Members see "Set by the administrator for now; your own choice is kept and comes back afterwards."

Retention settings (Configuration, area Privacy) set how long each kind of data is kept: personal, activity, history, aggregated, technical and audit data, plus *Smallest group in totals* for aggregated figures and *Data export availability*. Members can download a copy of their data or delete their account from their Privacy center.

## Request quotas

**Request quotas** sets the request service's (Seerr) limits from the portal: "a number of requests every so many days, films and series apart. Every change is audited."

- **Defaults** apply to every account without limits of its own (empty or 0: no limit).
- **Accounts** lists every account of the service, the member it belongs to and what it used. **Edit** one, or tick several and **Apply** the same limits to all. **Manager: no quota** marks exempt accounts.

Members see their remaining quota on their requests page and can top it up with **Request quota** products from the shop, if you sell them. No product can buy priority.

## Security blocks

The intrusion guard blocks accounts, sessions or addresses that send suspicious requests. **Security blocks** lists the blocks in force with their time left; **Lift** or **Lift all**. See [Operations](operations.md).

---

Next: [Content and communication](content.md) · [Assistant and automations](ai-and-automations.md) · [Operations](operations.md) · [Configuration](../configuration.md)
