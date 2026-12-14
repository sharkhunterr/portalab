import { type CSSProperties, type FormEvent, useEffect, useRef, useState } from "react";
import { Avatar } from "../../../design-system/components/Avatar";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { ApiError } from "../../../state/regions";
import {
  CHOOSE_PROFILE_EVENT,
  type HouseholdSession,
  type MemberTile,
  useHouseholdSession,
  useSwitchProfile,
} from "../../household/api";
import { BottomSheet } from "./ui";
import "../mediacenter.css";
import "./app.css";
import "./community.css";

/**
 * Who is watching, in the phone app (issue 620): the household's faces, each ringed in its colour, the one here
 * marked; a tap on another enters it — its code first when it has one — and the app comes back on the same
 * screen as them (never the portal's home). A sheet from « Me » or « My household »; the whole screen right
 * after signing in, when the account must choose.
 */

/** Where the app is now: where it comes back as the chosen profile. */
const here = () => {
  const { pathname, search } = globalThis.location ?? { pathname: "/app", search: "" };
  return pathname.startsWith("/app") ? pathname + search : "/app";
};

function Face({ member, size = "lg" }: { member: MemberTile; size?: "md" | "lg" }) {
  return (
    <span className="mc-house__face" style={{ "--house": member.color } as CSSProperties}>
      <Avatar
        name={member.display_name}
        userId={member.id}
        src={member.has_avatar ? `/api/v1/users/${member.id}/avatar` : null}
        size={size}
        decorative
      />
      {member.has_pin ? (
        <span className="mc-house__pin" aria-hidden="true">
          <Icon name="lock" size={12} />
        </span>
      ) : null}
    </span>
  );
}

function Chooser({
  session,
  initial,
  onDone,
}: {
  session: HouseholdSession;
  initial: string | null;
  onDone?: (() => void) | undefined;
}) {
  const t = useT();
  const switcher = useSwitchProfile();
  const preset = session.members.find((m) => m.id === initial && m.needs_pin) ?? null;
  const [asking, setAsking] = useState<MemberTile | null>(preset);
  const owner = session.members.find((m) => m.id === session.owner_id);
  const go = (member: MemberTile, next = here()) => {
    if (member.id === session.active_id && !session.must_choose && next === here()) {
      onDone?.();
      return;
    }
    if (member.needs_pin) setAsking(member);
    else switcher.mutate({ user_id: member.id, next });
  };
  if (asking)
    return (
      <Pin
        member={asking}
        pending={switcher.isPending}
        error={switcher.error}
        onSubmit={(pin) => switcher.mutate({ user_id: asking.id, pin, next: here() })}
        onBack={() => {
          switcher.reset();
          setAsking(null);
        }}
      />
    );
  return (
    <div className="mc-chooser">
      <ul className="mc-chooser__grid" aria-label={t("household:picker.title")}>
        {session.members.map((member) => {
          const active = member.id === session.active_id;
          return (
            <li key={member.id}>
              <button
                type="button"
                className="mc-house__member"
                data-active={active || undefined}
                aria-current={active || undefined}
                disabled={switcher.isPending}
                aria-label={`${member.display_name} — ${
                  active ? t("household:picker.active") : t(`household:kind.${member.kind}`)
                }${member.has_pin ? ` — ${t("household:picker.locked")}` : ""}`}
                onClick={() => go(member)}
              >
                <Face member={member} />
                <strong>{member.display_name}</strong>
                <small>
                  {member.kind === "owner" ? <Icon name="crown" size={11} /> : null}
                  {active ? t("household:picker.active") : t(`household:kind.${member.kind}`)}
                </small>
              </button>
            </li>
          );
        })}
      </ul>
      {switcher.isError ? (
        <p className="mc-error" role="alert">
          {t("household:error")}
        </p>
      ) : null}
      {owner && session.active_id === owner.id && !session.must_choose ? (
        <button
          type="button"
          className="mc-chip mc-chooser__manage"
          onClick={() => go(owner, "/app/household")}
          disabled={switcher.isPending}
        >
          <Icon name="settings" size={14} />
          {t("household:picker.manage")}
        </button>
      ) : null}
    </div>
  );
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
const SLOTS = [0, 1, 2, 3, 4, 5];

/** A profile's code: a real field (keyboard, paste, screen readers) and big keys for the thumb. */
function Pin({
  member,
  pending,
  error,
  onSubmit,
  onBack,
}: {
  member: MemberTile;
  pending: boolean;
  error: unknown;
  onSubmit: (pin: string) => void;
  onBack: () => void;
}) {
  const t = useT();
  const [pin, setPin] = useState("");
  const [shake, setShake] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const problem = error instanceof ApiError ? error : null;
  useEffect(() => {
    if (problem?.code === "household.wrong_pin") {
      setPin("");
      setShake((n) => n + 1);
      field.current?.focus();
    }
  }, [problem]);
  const press = (digit: string) => setPin((value) => (value.length < 6 ? value + digit : value));
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (pin.length >= 4 && !pending) onSubmit(pin);
  };
  const seconds = Number(problem?.extensions.retry_after ?? 0);
  return (
    <form className="mc-pin" onSubmit={submit} key={shake} data-shake={shake > 0 || undefined}>
      <Face member={member} size="md" />
      <h3 className="mc-pin__title">{t("household:pin.title", { name: member.display_name })}</h3>
      <label className="mc-pin__field">
        <span className="visually-hidden">{t("household:pin.field")}</span>
        <input
          ref={field}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          pattern="[0-9]*"
          maxLength={6}
          value={pin}
          // biome-ignore lint/a11y/noAutofocus: the code is what this step asks, at once
          autoFocus
          onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? "mc-pin-problem" : undefined}
        />
      </label>
      <span className="mc-pin__dots" aria-hidden="true">
        {SLOTS.map((slot) => (
          <span
            key={slot}
            data-filled={slot < pin.length || undefined}
            data-optional={slot >= 4 || undefined}
          />
        ))}
      </span>
      <p className="mc-muted mc-pin__hint">{t("household:pin.hint")}</p>
      {problem ? (
        <p id="mc-pin-problem" className="mc-error" role="alert">
          {problem.code === "household.pin_throttled"
            ? t("household:pin.throttled", { seconds })
            : problem.code === "household.wrong_pin"
              ? t("household:pin.wrong")
              : t("household:error")}
        </p>
      ) : null}
      <div className="mc-pin__keys">
        {KEYS.map((digit) => (
          <button
            key={digit}
            type="button"
            onClick={() => press(digit)}
            aria-label={t("household:pin.digit", { digit })}
          >
            {digit}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setPin((v) => v.slice(0, -1))}
          aria-label={t("household:pin.erase")}
        >
          <Icon name="back" size={20} />
        </button>
        <button
          type="button"
          onClick={() => press("0")}
          aria-label={t("household:pin.digit", { digit: "0" })}
        >
          0
        </button>
        <button
          type="submit"
          className="mc-pin__open"
          disabled={pin.length < 4 || pending}
          aria-label={t("household:pin.open")}
        >
          <Icon name={pending ? "spinner" : "check"} size={20} />
        </button>
      </div>
      <button type="button" className="mc-chip" onClick={onBack}>
        <Icon name="chevron-left" size={14} />
        {t("household:picker.back")}
      </button>
    </form>
  );
}

/** The sheet, opened from anywhere in the app (``chooseProfile()``, on one member's code when one is given). */
export function ProfileSheetHost() {
  const t = useT();
  const session = useHouseholdSession();
  const [open, setOpen] = useState<{ member: string | null } | null>(null);
  useEffect(() => {
    const show = (event: Event) =>
      setOpen({
        member: event instanceof CustomEvent && typeof event.detail === "string" ? event.detail : null,
      });
    window.addEventListener(CHOOSE_PROFILE_EVENT, show);
    return () => window.removeEventListener(CHOOSE_PROFILE_EVENT, show);
  }, []);
  const state = session.data;
  if (!open || !state?.enabled || state.members.length < 2) return null;
  const close = () => setOpen(null);
  return (
    <BottomSheet label={t("household:picker.title")} title={t("household:picker.title")} onClose={close}>
      <Chooser session={state} initial={open.member} onDone={close} />
    </BottomSheet>
  );
}

/** Right after signing in, when the account must choose: the whole screen, the app's. */
export function AppProfileGate({ session }: { session: HouseholdSession }) {
  const t = useT();
  return (
    <div className="mc" data-variant="app">
      <main className="mc-chooser-page" aria-labelledby="mc-chooser-title">
        <h1 id="mc-chooser-title" className="mc-chooser__title">
          {t("household:picker.title")}
        </h1>
        <p className="mc-muted">{t("household:picker.subtitle")}</p>
        <Chooser session={session} initial={null} />
      </main>
    </div>
  );
}

export default AppProfileGate;
