import { type CSSProperties, type FormEvent, useId, useState } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { Avatar } from "../../../design-system/components/Avatar";
import { Icon } from "../../../design-system/components/Icon";
import { useNotify } from "../../../design-system/components/Notification";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { ApiError } from "../../../state/regions";
import {
  type AccessRequest,
  type Household,
  type HouseholdMember,
  useAccessRequests,
  useDecideAccess,
  useDeleteProfile,
  useHousehold,
  useProfileActivity,
  useSetPin,
  useUnmakeHousehold,
} from "../../household/api";
import { FamilyDashboard } from "../../household/FamilyDashboard";
import { HouseholdEconomyChoice } from "../../household/HouseholdEconomy";
import { type EditorPart, ProfileEditor } from "../../household/ProfileEditor";
import { QuickTime } from "../../household/QuickTime";
import { Countdown, ScheduleEditor } from "../../household/SchedulePanel";
import { ScreenPlanner } from "../../household/ScreenPlanner";
import { Empty, Ghosts, Group, Item, Pill, Screen, Section, useAgo, useBack } from "./kit";
import { BottomSheet, Chips } from "./ui";
import "../../household/household.css";
import "./settings.css";
import "./household.css";

/**
 * « My household » in the phone app (issue 633), screen by screen as the app goes: the profiles as a list, a
 * profile as its own page (its time now, its settings by subject, its activity), the screen-time calendar of the
 * profile picked in the chips above, the requests to answer — the portal's options, laid out for a phone.
 */

const HOUSEHOLD = "/app/household";
const SUBJECTS: Record<string, { parts: EditorPart[]; title: string }> = {
  identity: { parts: ["identity"], title: "media:center.household.identity" },
  content: { parts: ["content"], title: "media:center.household.content" },
  features: { parts: ["features"], title: "household:editor.features" },
  community: { parts: ["community"], title: "household:editor.community" },
  pin: { parts: ["pin"], title: "media:center.household.pin" },
};

function useData() {
  const household = useHousehold();
  return { household, data: household.data };
}

/** A face ringed in the profile's colour, as on « My household » (its lock when it has a code). */
function Face({ member, size = "md" }: { member: HouseholdMember; size?: "md" | "xl" }) {
  return (
    <span className="mc-house__face" data-size={size} style={{ "--house": member.color } as CSSProperties}>
      <Avatar
        name={member.display_name}
        userId={member.id}
        src={member.has_avatar ? `/api/v1/users/${member.id}/avatar` : null}
        size={size}
        decorative
      />
    </span>
  );
}

function useDescribe() {
  const t = useT();
  return (member: HouseholdMember) =>
    [
      t(`household:kind.${member.kind}`),
      typeof member.age === "number" ? t("household:page.age", { age: member.age }) : null,
      member.progress ? t("household:figures.level", { level: member.progress.level }) : null,
    ]
      .filter(Boolean)
      .join(" · ");
}

// --- the profiles ---------------------------------------------------------------------------------------------

export function ProfilesScreen({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const notify = useNotify();
  const describe = useDescribe();
  const unmake = useUnmakeHousehold();
  const { household, data } = useData();
  const [economy, setEconomy] = useState(false);
  if (data && !data.can_manage) return <Navigate to={HOUSEHOLD} replace />;
  const profiles = data?.members.filter((m) => m.kind !== "owner") ?? [];
  const room = data ? profiles.length < data.max_profiles : false;
  return (
    <Screen
      title={t("household:page.profilesTitle")}
      scrolled={scrolled}
      back={HOUSEHOLD}
      className="mc-house"
    >
      {household.isPending || !data ? (
        <Ghosts count={4} />
      ) : (
        <>
          <Group>
            {data.members.map((member) => (
              <Item
                key={member.id}
                lead={<Face member={member} />}
                title={
                  member.id === data.me
                    ? `${member.display_name} · ${t("household:page.you")}`
                    : member.display_name
                }
                subtitle={describe(member)}
                meta={member.has_pin ? <Icon name="lock" size={14} /> : undefined}
                onClick={() => navigate(`${HOUSEHOLD}/profile/${member.id}`)}
              />
            ))}
            {room ? (
              <Item
                icon="plus"
                title={t("household:page.add")}
                onClick={() => navigate(`${HOUSEHOLD}/profile/new`)}
              />
            ) : null}
          </Group>
          <p className="mc-house__seen mc-muted">
            {t("household:page.count", { count: profiles.length, max: data.max_profiles })}
          </p>
          <Group>
            <Item
              icon={data.economy === "dispatch" ? "users" : "coins"}
              title={t("household:economy.title")}
              subtitle={t(`household:economy.${data.economy === "dispatch" ? "dispatch" : "pot"}`)}
              onClick={() => setEconomy(true)}
            />
          </Group>
          {profiles.length === 0 ? (
            <Group>
              <Item
                icon="trash"
                tone="critical"
                title={t("household:made.undo")}
                onClick={() =>
                  unmake.mutate(undefined, {
                    onSuccess: () => {
                      notify({ severity: "success", title: t("household:made.undone") });
                      navigate("/app", { replace: true });
                    },
                    onError: () => notify({ severity: "critical", title: t("household:error") }),
                  })
                }
              />
            </Group>
          ) : null}
          {economy ? (
            <BottomSheet
              label={t("household:economy.title")}
              title={t("household:economy.title")}
              onClose={() => setEconomy(false)}
            >
              <div className="mc-portal__page mc-house-form">
                <HouseholdEconomyChoice household={data} />
              </div>
            </BottomSheet>
          ) : null}
        </>
      )}
    </Screen>
  );
}

// --- one profile ----------------------------------------------------------------------------------------------

export function ProfileScreen({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const navigate = useNavigate();
  const describe = useDescribe();
  const id = useParams()["id"] ?? "";
  const { household, data } = useData();
  const [pin, setPin] = useState(false);
  const [removing, setRemoving] = useState(false);
  const member = data?.members.find((m) => m.id === id);
  if (data && !member) return <Navigate to={data.can_manage ? `${HOUSEHOLD}/profiles` : HOUSEHOLD} replace />;
  const manage = Boolean(data?.can_manage && member && member.kind !== "owner");
  const mine = member?.id === data?.me;
  const r = member?.restrictions;
  const go = (subject: string) => navigate(`${HOUSEHOLD}/profile/${id}/edit/${subject}`);
  return (
    <Screen
      title={member?.display_name ?? t("household:page.profilesTitle")}
      scrolled={scrolled}
      back={data?.can_manage ? `${HOUSEHOLD}/profiles` : HOUSEHOLD}
      className="mc-house"
    >
      {household.isPending || !data || !member ? (
        <Ghosts count={4} />
      ) : (
        <>
          <header className="mc-house__hero" style={{ "--house": member.color } as CSSProperties}>
            <Face member={member} size="xl" />
            <div>
              <p className="mc-house__hero-kind">{describe(member)}</p>
              <dl className="mc-house__stats">
                <div>
                  <dt>{t("household:figures.xp")}</dt>
                  <dd>{format.number(member.progress?.xp ?? 0)}</dd>
                </div>
                <div>
                  <dt>{t("household:figures.coins")}</dt>
                  <dd>{format.number(member.progress?.coins ?? 0)}</dd>
                </div>
                <div>
                  <dt>{t("household:figures.contribution")}</dt>
                  <dd>{format.number(member.progress?.contribution ?? 0)}</dd>
                </div>
              </dl>
            </div>
          </header>

          {manage && r ? (
            <div className="mc-house__time">
              <div className="mc-portal__page mc-house-form mc-house-time">
                <Countdown member={member} profile={member.id} />
                <QuickTime member={member} />
              </div>
              <Group>
                <Item
                  icon="calendar-week"
                  title={t("media:center.household.timeOf", { name: member.display_name })}
                  onClick={() => navigate(`${HOUSEHOLD}/schedule?profile=${member.id}`)}
                />
              </Group>
            </div>
          ) : null}

          {manage ? (
            <Group title={t("media:center.household.settings")}>
              <Item
                icon="user"
                title={t("media:center.household.identity")}
                subtitle={t(`household:kind.${member.kind}`)}
                onClick={() => go("identity")}
              />
              <Item
                icon="shield"
                title={t("media:center.household.content")}
                subtitle={
                  typeof member.effective_age === "number"
                    ? t("household:page.restricted", { age: member.effective_age })
                    : t("media:center.household.free")
                }
                onClick={() => go("content")}
              />
              <Item
                icon="grid"
                title={t("household:editor.features")}
                subtitle={t("media:center.household.blocked", { count: (r?.blocked ?? []).length })}
                onClick={() => go("features")}
              />
              {data.economy === "dispatch" ? (
                <Item
                  icon="users"
                  title={t("household:editor.community")}
                  subtitle={t(
                    member.community_visible
                      ? "household:editor.communityPublic"
                      : "household:page.anonymous",
                  )}
                  onClick={() => go("community")}
                />
              ) : null}
              <Item
                icon="key"
                title={t("media:center.household.pin")}
                subtitle={t(
                  member.has_pin ? "media:center.household.pinOn" : "media:center.household.pinOff",
                )}
                onClick={() => go("pin")}
              />
            </Group>
          ) : mine ? (
            <Group>
              <Item
                icon="key"
                title={t("household:page.myPin")}
                subtitle={t(
                  member.has_pin ? "media:center.household.pinOn" : "media:center.household.pinOff",
                )}
                onClick={() => setPin(true)}
              />
            </Group>
          ) : null}

          {manage ? (
            <Group>
              <Item
                icon="activity"
                title={t("household:page.activity", { name: member.display_name })}
                onClick={() => navigate(`${HOUSEHOLD}/profile/${member.id}/activity`)}
              />
            </Group>
          ) : null}

          {manage ? (
            <Group>
              <Item
                icon="trash"
                tone="critical"
                title={t("household:editor.delete")}
                onClick={() => setRemoving(true)}
              />
            </Group>
          ) : null}

          {pin ? <PinSheet member={member} asMaster={data.can_manage} onClose={() => setPin(false)} /> : null}
          {removing ? <RemoveSheet member={member} onClose={() => setRemoving(false)} /> : null}
        </>
      )}
    </Screen>
  );
}

function RemoveSheet({ member, onClose }: { member: HouseholdMember; onClose: () => void }) {
  const t = useT();
  const notify = useNotify();
  const navigate = useNavigate();
  const remove = useDeleteProfile();
  return (
    <BottomSheet
      label={t("household:editor.delete")}
      title={t("household:editor.delete")}
      onClose={onClose}
      footer={
        <div className="mc-house__sheet-actions">
          <button type="button" className="mc-button mc-button--ghost" onClick={onClose}>
            {t("household:editor.cancel")}
          </button>
          <button
            type="button"
            className="mc-button mc-button--danger"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(member.id, {
                onSuccess: () => {
                  notify({ severity: "success", title: t("household:editor.deleted") });
                  navigate(`${HOUSEHOLD}/profiles`, { replace: true });
                },
                onError: () => notify({ severity: "critical", title: t("household:error") }),
              })
            }
          >
            <Icon name="trash" size={16} />
            {t("household:editor.delete")}
          </button>
        </div>
      }
    >
      <p className="mc-house__sheet-text">
        {t("household:editor.deleteConfirm", { name: member.display_name })}
      </p>
    </BottomSheet>
  );
}

/** My code — or, for the holder of the account, a profile's — on the app's sheet. */
export function PinSheet({
  member,
  asMaster,
  onClose,
}: {
  member: HouseholdMember;
  asMaster: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const notify = useNotify();
  const setPin = useSetPin();
  const [current, setCurrent] = useState("");
  const [pin, setPinValue] = useState("");
  const asksCurrent = member.has_pin && !asMaster;
  const invalid = pin !== "" && !/^\d{4,6}$/.test(pin);
  const problem = setPin.error instanceof ApiError ? setPin.error : null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (invalid) return;
    setPin.mutate(
      { id: member.id, pin: pin || null, ...(asksCurrent ? { current } : {}) },
      {
        onSuccess: () => {
          notify({ severity: "success", title: t("household:myPin.saved") });
          onClose();
        },
        onError: () => notify({ severity: "critical", title: t("household:myPin.refused") }),
      },
    );
  };
  return (
    <BottomSheet label={t("household:page.myPin")} title={t("household:page.myPin")} onClose={onClose}>
      <form className="mc-form mc-house__pin-form" onSubmit={submit}>
        {asksCurrent ? (
          <label className="mc-field" htmlFor={`${id}-current`}>
            <span>{t("household:myPin.current")}</span>
            <input
              id={`${id}-current`}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={current}
              onChange={(event) => setCurrent(event.target.value.replace(/\D/g, ""))}
            />
          </label>
        ) : null}
        <label className="mc-field" htmlFor={`${id}-new`}>
          <span>{t("household:myPin.new")}</span>
          <input
            id={`${id}-new`}
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={6}
            value={pin}
            aria-invalid={invalid || undefined}
            aria-describedby={`${id}-hint`}
            onChange={(event) => setPinValue(event.target.value.replace(/\D/g, ""))}
          />
          <small id={`${id}-hint`} className="mc-muted">
            {invalid ? t("household:pin.hint") : t("household:myPin.hint")}
          </small>
        </label>
        {problem ? (
          <p role="alert" className="mc-house__error">
            {problem.code === "household.wrong_pin" ? t("household:pin.wrong") : t("household:error")}
          </p>
        ) : null}
        <button type="submit" className="mc-button" disabled={setPin.isPending || invalid}>
          <Icon name="check" size={16} />
          {t("household:editor.save")}
        </button>
      </form>
    </BottomSheet>
  );
}

/** One subject of a profile's settings (or a new profile), on a screen of its own. */
export function ProfileEditScreen({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const params = useParams();
  const id = params["id"] ?? "new";
  const subject = params["subject"] ?? "identity";
  const { data } = useData();
  const creating = id === "new";
  const back = creating ? `${HOUSEHOLD}/profiles` : `${HOUSEHOLD}/profile/${id}`;
  const done = useBack(back);
  const found = SUBJECTS[subject];
  const member = data?.members.find((m) => m.id === id) ?? null;
  if (data && (!data.can_manage || !found || (!creating && (!member || member.kind === "owner"))))
    return <Navigate to={back} replace />;
  const profiles = data?.members.filter((m) => m.kind !== "owner") ?? [];
  return (
    <Screen
      title={creating ? t("household:editor.new") : t(found?.title ?? "household:page.profilesTitle")}
      scrolled={scrolled}
      back={back}
      className="mc-house"
    >
      {!data || !found ? (
        <Ghosts count={4} />
      ) : (
        <div className="mc-portal__page mc-house-form">
          <ProfileEditor
            layout="page"
            parts={creating ? ["identity", "pin"] : found.parts}
            member={member}
            position={profiles.length + 1}
            palette={data.palette}
            economy={data.economy ?? "pot"}
            onClose={done}
          />
        </div>
      )}
    </Screen>
  );
}

// --- a profile's activity -------------------------------------------------------------------------------------

export function ProfileActivityScreen({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const id = useParams()["id"] ?? "";
  const { data } = useData();
  const member = data?.members.find((m) => m.id === id);
  const activity = useProfileActivity(member ? id : null);
  const lines = activity.data?.economy ?? [];
  const requests = activity.data?.requests ?? [];
  return (
    <Screen
      title={
        member
          ? t("household:page.activity", { name: member.display_name })
          : t("household:page.profilesTitle")
      }
      scrolled={scrolled}
      back={`${HOUSEHOLD}/profile/${id}`}
      className="mc-house"
    >
      {activity.isPending ? (
        <Ghosts count={5} />
      ) : (
        <>
          <p className="mc-house__seen mc-muted">
            {activity.data?.last_seen_at
              ? t("household:activity.seen", { date: format.dateTime(activity.data.last_seen_at) })
              : t("household:activity.never")}
          </p>
          <Section title={t("household:activity.economy")}>
            {lines.length ? (
              <Group>
                {lines.map((line) => (
                  <Item
                    key={`${line.at}-${line.value}-${line.delta}-${line.source}`}
                    icon={line.value === "xp" ? "star" : line.value === "coins" ? "coins" : "heart"}
                    title={line.rule ?? line.reason ?? line.source}
                    subtitle={format.dateTime(line.at)}
                    meta={
                      <span className="mc-house__delta" data-gain={line.delta > 0 || undefined}>
                        {line.delta > 0 ? "+" : ""}
                        {t("household:activity.line", {
                          delta: line.delta,
                          value: t(
                            `household:figures.${line.value === "coins" ? "coins" : line.value === "xp" ? "xp" : "contribution"}`,
                          ),
                        })}
                      </span>
                    }
                  />
                ))}
              </Group>
            ) : (
              <Empty icon="coins" title={t("household:activity.empty")} />
            )}
          </Section>
          <Section title={t("household:activity.requests")}>
            {requests.length ? (
              <Group>
                {requests.map((request) => (
                  <AnsweredRow key={request.id} request={request} />
                ))}
              </Group>
            ) : (
              <Empty icon="key" title={t("household:requests.empty")} />
            )}
          </Section>
        </>
      )}
    </Screen>
  );
}

// --- the screen-time schedule ---------------------------------------------------------------------------------

export function ScheduleScreen({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { household, data } = useData();
  const manage = Boolean(data?.can_manage);
  const profiles = data?.members.filter((m) => m.kind !== "owner" && m.restrictions) ?? [];
  const chosen = profiles.find((p) => p.id === params.get("profile")) ?? profiles[0];
  const me = data?.members.find((m) => m.id === data.me);
  const title = t(manage || !data ? "household:page.scheduleTitle" : "household:page.scheduleMineTitle");
  return (
    <Screen
      title={title}
      scrolled={scrolled}
      back={HOUSEHOLD}
      className="mc-house"
      top={
        manage && profiles.length > 1 && chosen ? (
          <Chips
            label={t("household:schedule.choose")}
            options={profiles.map((p) => ({ value: p.id, label: p.display_name }))}
            value={chosen.id}
            onChange={(profile) => setParams({ profile }, { replace: true })}
          />
        ) : undefined
      }
    >
      {household.isPending || !data ? (
        <Ghosts count={4} />
      ) : manage ? (
        chosen ? (
          <div className="mc-portal__page mc-house-form mc-house-time" key={chosen.id}>
            <Countdown member={chosen} profile={chosen.id} />
            <QuickTime member={chosen} />
            <section className="mc-house__block" aria-label={t("media:center.household.calendar")}>
              <h2 className="mc-row__title">{t("media:center.household.calendar")}</h2>
              <ScheduleEditor member={chosen} />
            </section>
          </div>
        ) : (
          <Empty
            page
            icon="calendar-week"
            title={t("household:page.scheduleTitle")}
            hint={t("household:schedule.noProfiles")}
            action={
              <button
                type="button"
                className="mc-button"
                onClick={() => navigate(`${HOUSEHOLD}/profile/new`)}
              >
                <Icon name="plus" size={16} />
                {t("household:page.add")}
              </button>
            }
          />
        )
      ) : me?.restrictions ? (
        <div className="mc-portal__page mc-house-form mc-house-time">
          <Countdown member={me} profile={null} />
          <p className="mc-house__seen mc-muted">
            <Icon name={me.restrictions.screen_scope === "portal" ? "dashboard" : "play"} size={14} />{" "}
            {t(`household:scope.mine_${me.restrictions.screen_scope ?? "media"}`)}
          </p>
          <section className="mc-house__block" aria-label={t("media:center.household.calendar")}>
            <h2 className="mc-row__title">{t("media:center.household.calendar")}</h2>
            <ScreenPlanner plan={me.restrictions} label={t("household:page.scheduleMineTitle")} />
          </section>
        </div>
      ) : (
        <Empty page icon="calendar-week" title={t("household:schedule.none")} />
      )}
    </Screen>
  );
}

// --- the access requests --------------------------------------------------------------------------------------

export function RequestsScreen({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const { data } = useData();
  const manage = Boolean(data?.can_manage);
  const requests = useAccessRequests(manage);
  const items = requests.data ?? [];
  const pending = items.filter((r) => r.status === "pending");
  const answered = items.filter((r) => r.status !== "pending");
  if (data && !manage) return <Navigate to={HOUSEHOLD} replace />;
  return (
    <Screen
      title={t("household:page.requestsTitle")}
      scrolled={scrolled}
      back={HOUSEHOLD}
      className="mc-house"
    >
      {requests.isPending ? (
        <Ghosts count={4} />
      ) : items.length === 0 ? (
        <Empty
          page
          icon="key"
          title={t("household:requests.empty")}
          hint={t("household:page.requestsSubtitle")}
        />
      ) : (
        <>
          {pending.length ? (
            <Section title={t("household:requests.pending")}>
              <ul className="mc-house__asks">
                {pending.map((request) => (
                  <AskCard key={request.id} request={request} />
                ))}
              </ul>
            </Section>
          ) : null}
          {answered.length ? (
            <Group title={t("media:center.household.history")}>
              {answered.map((request) => (
                <AnsweredRow key={request.id} request={request} />
              ))}
            </Group>
          ) : null}
        </>
      )}
    </Screen>
  );
}

/** A request waiting: who asks what, then three answers — allow, allow for a day, refuse. */
function AskCard({ request }: { request: AccessRequest }) {
  const t = useT();
  const ago = useAgo();
  const decide = useDecideAccess();
  return (
    <li className="mc-house__ask">
      <p className="mc-house__ask-text">
        <strong>{t("household:requests.asks", { name: request.profile_name, title: request.title })}</strong>
        <span className="mc-muted">
          {[
            request.rating ? t("household:requests.rating", { rating: request.rating }) : null,
            ago(request.created_at),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {request.note ? <q>{request.note}</q> : null}
      </p>
      <div className="mc-house__ask-actions">
        <button
          type="button"
          className="mc-button mc-button--primary"
          disabled={decide.isPending}
          onClick={() => decide.mutate({ id: request.id, approve: true })}
        >
          <Icon name="check" size={16} />
          {t("household:requests.approve")}
        </button>
        <button
          type="button"
          className="mc-button mc-button--ghost"
          disabled={decide.isPending}
          onClick={() => decide.mutate({ id: request.id, approve: true, days: 1 })}
        >
          <Icon name="clock" size={16} />
          {t("household:requests.approveFor", { days: 1 })}
        </button>
        <button
          type="button"
          className="mc-button mc-button--ghost"
          disabled={decide.isPending}
          onClick={() => decide.mutate({ id: request.id, approve: false })}
        >
          {t("household:requests.deny")}
        </button>
      </div>
    </li>
  );
}

const TONES: Record<string, string> = { approved: "success", denied: "critical", pending: "warning" };

function AnsweredRow({ request }: { request: AccessRequest }) {
  const t = useT();
  const format = useFormat();
  return (
    <Item
      icon="key"
      title={t("household:requests.asks", { name: request.profile_name, title: request.title })}
      subtitle={[
        format.dateTime(request.created_at),
        request.status === "approved" && request.expires_at
          ? t("household:requests.until", { date: format.date(request.expires_at, "medium") })
          : null,
      ]
        .filter(Boolean)
        .join(" · ")}
      meta={<Pill tone={TONES[request.status]}>{t(`household:requests.${request.status}`)}</Pill>}
    />
  );
}

// --- the family's dashboard -----------------------------------------------------------------------------------

export function FamilyScreen({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const { data } = useData();
  return (
    <Screen title={t("household:family.title")} scrolled={scrolled} back={HOUSEHOLD} className="mc-house">
      {!data ? (
        <Ghosts count={4} />
      ) : (
        <div className="mc-portal__page mc-house-form mc-house-family">
          <FamilyDashboard household={data as Household} />
        </div>
      )}
    </Screen>
  );
}
