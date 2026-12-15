import { type CSSProperties, type ReactNode, useState } from "react";
import { useNavigate } from "react-router";
import { Avatar } from "../../../design-system/components/Avatar";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useMe } from "../../auth/useAuth";
import {
  type AccessRequest,
  chooseProfile,
  type Household,
  type HouseholdMember,
  useAccessRequests,
  useDecideAccess,
  useFamilyActivity,
  useHousehold,
  useScreenTime,
} from "../../household/api";
import { PinSheet } from "./householdScreens";
import { Empty, Ghosts, Group, Item, Screen, Section, useAgo } from "./kit";
import "./community.css";
import "./household.css";

const HOUSEHOLD = "/app/household";

/**
 * My household in the phone app (issues 548, 633): who shares the account — a tap on a face switches to it (its
 * PIN pad if need be), the holder's « + » adds one —, my screen time today as a ring; for the holder, the
 * requests waiting (answered right here), the household's wallet and the family's week; then one row per page:
 * the profiles (each its own page: its time, its settings by subject, its activity), the screen-time calendar,
 * the requests, my code. Each says a thing once.
 */
export function HouseholdView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const me = useMe().data;
  const household = useHousehold();
  const data = household.data;
  const manage = Boolean(data?.can_manage);
  const requests = useAccessRequests(manage);
  const pending = (requests.data ?? []).filter((r) => r.status === "pending");
  const active = data?.me ?? me?.id ?? null;
  const mine = data?.members.find((m) => m.id === active);
  const [pin, setPin] = useState(false);
  const profiles = data?.members.filter((m) => m.kind !== "owner") ?? [];

  return (
    <Screen title={t("household:page.title")} scrolled={scrolled} back="/app/me" className="mc-house">
      {household.isPending ? (
        <Ghosts count={4} />
      ) : !data?.enabled ? (
        <Empty
          page
          icon="home"
          title={t("household:page.title")}
          hint={t("household:page.empty")}
          action={
            <button type="button" className="mc-button" onClick={() => navigate("/household")}>
              <Icon name="external" size={16} />
              {t("media:center.household.open")}
            </button>
          }
        />
      ) : (
        <>
          <ul className="mc-house__members" aria-label={t("household:switch")}>
            {data.members.map((member) => (
              <li key={member.id}>
                <MemberFace member={member} active={member.id === active} />
              </li>
            ))}
            {manage && profiles.length < data.max_profiles ? (
              <li>
                <button
                  type="button"
                  className="mc-house__member mc-house__member--add"
                  onClick={() => navigate(`${HOUSEHOLD}/profile/new`)}
                >
                  <span className="mc-house__face mc-house__face--add" aria-hidden="true">
                    <Icon name="plus" size={26} />
                  </span>
                  <strong>{t("household:page.add")}</strong>
                </button>
              </li>
            ) : null}
          </ul>
          {mine?.restrictions ? <ScreenToday /> : null}
          {manage && pending.length ? (
            <Section
              title={t("household:page.requestsTitle")}
              more={t("media:center.today.all")}
              onMore={() => navigate(`${HOUSEHOLD}/requests`)}
            >
              <Group>
                {pending.slice(0, 3).map((request) => (
                  <RequestRow key={request.id} request={request} />
                ))}
              </Group>
            </Section>
          ) : null}
          {data.economy !== "dispatch" && data.totals ? <Wallet household={data} /> : null}
          <FamilyWeek members={data.members} onMore={() => navigate(`${HOUSEHOLD}/family`)} />
          <Group>
            {manage ? (
              <Item
                icon="users"
                title={t("household:page.profilesTitle")}
                subtitle={t("household:page.count", { count: profiles.length, max: data.max_profiles })}
                onClick={() => navigate(`${HOUSEHOLD}/profiles`)}
              />
            ) : null}
            {manage || mine?.restrictions ? (
              <Item
                icon="calendar-week"
                title={t(manage ? "household:page.scheduleTitle" : "household:page.scheduleMineTitle")}
                onClick={() => navigate(`${HOUSEHOLD}/schedule`)}
              />
            ) : null}
            {manage ? (
              <Item
                icon="key"
                title={t("household:page.requestsTitle")}
                meta={pending.length ? String(pending.length) : undefined}
                unread={pending.length > 0}
                onClick={() => navigate(`${HOUSEHOLD}/requests`)}
              />
            ) : null}
            {mine ? (
              <Item
                icon="lock"
                title={t("household:page.myPin")}
                subtitle={
                  manage && profiles.length && !mine.has_pin
                    ? t("household:page.pinAdvice")
                    : t(mine.has_pin ? "media:center.household.pinOn" : "media:center.household.pinOff")
                }
                tone={manage && profiles.length && !mine.has_pin ? "warning" : undefined}
                onClick={() => setPin(true)}
              />
            ) : null}
          </Group>
          {!manage ? (
            <p className="mc-house__seen mc-muted">
              <Icon name={data.economy === "dispatch" ? "users" : "coins"} size={14} />{" "}
              {t(`household:economy.mine_${data.economy === "dispatch" ? "dispatch" : "pot"}`)}
            </p>
          ) : null}
          {pin && mine ? <PinSheet member={mine} asMaster={manage} onClose={() => setPin(false)} /> : null}
        </>
      )}
    </Screen>
  );
}

/** The household's wallet (a common pot): its Coins large, its XP, contribution and level beside. */
function Wallet({ household }: { household: Household }) {
  const t = useT();
  const format = useFormat();
  const totals = household.totals;
  if (!totals) return null;
  return (
    <Section title={t("household:page.totals")}>
      <div className="mc-house__wallet">
        <span className="mc-house__wallet-coins">
          <Icon name="coins" size={22} />
          <strong>{format.number(totals.coins)}</strong>
          <small>{t("household:figures.coins")}</small>
        </span>
        <dl className="mc-house__stats">
          <div>
            <dt>{t("household:figures.xp")}</dt>
            <dd>{format.number(totals.xp)}</dd>
          </div>
          <div>
            <dt>{t("household:figures.contribution")}</dt>
            <dd>{format.number(totals.contribution)}</dd>
          </div>
          <div>
            <dt>{t("media:center.household.level")}</dt>
            <dd>{format.number(totals.level)}</dd>
          </div>
        </dl>
      </div>
    </Section>
  );
}

function MemberFace({ member, active }: { member: HouseholdMember; active: boolean }) {
  const t = useT();
  const face = (
    <>
      <span className="mc-house__face" style={{ "--house": member.color } as CSSProperties}>
        <Avatar
          name={member.display_name}
          userId={member.id}
          src={member.has_avatar ? `/api/v1/users/${member.id}/avatar` : null}
          size="lg"
          decorative
        />
        {member.has_pin ? (
          <span className="mc-house__pin" aria-hidden="true">
            <Icon name="lock" size={12} />
          </span>
        ) : null}
      </span>
      <strong>{member.display_name}</strong>
      <small>{active ? t("household:picker.active") : t(`household:kind.${member.kind}`)}</small>
    </>
  );
  if (active)
    return (
      <span className="mc-house__member" data-active aria-current="true">
        {face}
      </span>
    );
  return (
    <button
      type="button"
      className="mc-house__member"
      aria-label={`${t("household:guard.switch")} — ${member.display_name}`}
      onClick={() => chooseProfile(member.id)}
    >
      {face}
    </button>
  );
}

/** My screen time today: what is used of what is allowed, as a ring. */
function ScreenToday() {
  const t = useT();
  const format = useFormat();
  const screen = useScreenTime(null, true, true).data;
  if (!screen) return null;
  const allowed = typeof screen.allowed === "number" ? screen.allowed : null;
  const left = allowed !== null ? Math.max(0, allowed - screen.used) : null;
  return (
    <Section title={t("household:quick.title")}>
      <div className="mc-house__screen">
        <Ring
          ratio={allowed ? screen.used / allowed : 0}
          label={
            left !== null
              ? t("media:center.household.left", { minutes: left })
              : t("household:editor.screenNone")
          }
        >
          <strong>{left !== null ? format.number(left) : "∞"}</strong>
          <small>{left !== null ? t("media:center.household.min") : t("household:editor.screenNone")}</small>
        </Ring>
        <div className="mc-house__screen-text">
          <strong>
            {left !== null
              ? t("media:center.household.left", { minutes: left })
              : t("household:editor.screenNone")}
          </strong>
          <span className="mc-muted">
            {allowed !== null
              ? t("media:center.household.used", { used: screen.used, allowed })
              : t("household:family.screenFree")}
          </span>
          {!screen.open && screen.next ? (
            <span className="mc-muted">
              {t("media:center.household.next", { time: format.time(screen.next.start) })}
            </span>
          ) : null}
        </div>
      </div>
    </Section>
  );
}

function RequestRow({ request }: { request: AccessRequest }) {
  const t = useT();
  const ago = useAgo();
  const decide = useDecideAccess();
  return (
    <li className="mc-item mc-house__request">
      <div className="mc-setting mc-item__main">
        <span className="mc-setting__icon" aria-hidden="true">
          <Icon name="key" size={18} />
        </span>
        <span className="mc-item__text">
          <span className="mc-item__title">
            {t("household:requests.asks", { name: request.profile_name, title: request.title })}
          </span>
          <span className="mc-item__sub">
            {[request.rating, request.note, ago(request.created_at)].filter(Boolean).join(" · ")}
          </span>
        </span>
      </div>
      <span className="mc-item__trailing">
        <button
          type="button"
          className="mc-icon-button mc-house__no"
          aria-label={`${t("household:requests.deny")} — ${request.title}`}
          disabled={decide.isPending}
          onClick={() => decide.mutate({ id: request.id, approve: false })}
        >
          <Icon name="close" size={18} />
        </button>
        <button
          type="button"
          className="mc-icon-button mc-house__yes"
          aria-label={`${t("household:requests.approve")} — ${request.title}`}
          disabled={decide.isPending}
          onClick={() => decide.mutate({ id: request.id, approve: true })}
        >
          <Icon name="check" size={18} />
        </button>
      </span>
    </li>
  );
}

/** Each member's week: time watched, read and played, their days as small bars. */
function FamilyWeek({ members, onMore }: { members: HouseholdMember[]; onMore: () => void }) {
  const t = useT();
  const format = useFormat();
  const family = useFamilyActivity(7).data;
  const rows = family?.members ?? [];
  if (!rows.length) return null;
  const max = Math.max(1, ...rows.flatMap((row) => row.series));
  return (
    <Section title={t("household:family.title")} more={t("media:center.today.all")} onMore={onMore}>
      <ul className="mc-house__family">
        {rows.map((row) => {
          const member = members.find((m) => m.id === row.user_id);
          return (
            <li key={row.user_id} style={{ "--house": member?.color } as CSSProperties}>
              <span className="mc-house__family-who">
                <strong>{member?.display_name ?? "—"}</strong>
                <small>
                  {t("media:center.household.minutes", { minutes: row.minutes })}
                  {row.streak ? ` · ${t("media:center.household.streak", { count: row.streak })}` : ""}
                </small>
              </span>
              <span className="mc-house__bars" aria-hidden="true">
                {row.series.map((value, i) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: one bar per day, in order
                    key={i}
                    style={{ blockSize: `${Math.max(6, (value / max) * 100)}%` }}
                  />
                ))}
              </span>
              <span className="mc-sr">{format.number(row.plays)}</span>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** A ring of a share (0..1), the figure in its middle. */
function Ring({ ratio, children, label }: { ratio: number; children: ReactNode; label: string }) {
  const r = 44;
  const length = 2 * Math.PI * r;
  const value = Math.max(0, Math.min(1, ratio));
  return (
    <span className="mc-house__ring" role="img" aria-label={label} data-over={value >= 1 || undefined}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r={r} />
        <circle
          cx="50"
          cy="50"
          r={r}
          className="mc-house__ring-fill"
          strokeDasharray={length}
          strokeDashoffset={length * (1 - value)}
        />
      </svg>
      <span className="mc-house__ring-text" aria-hidden="true">
        {children}
      </span>
    </span>
  );
}
