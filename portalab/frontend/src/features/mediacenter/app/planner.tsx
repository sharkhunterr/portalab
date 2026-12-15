import { useQueryClient } from "@tanstack/react-query";
import { type CSSProperties, useEffect, useId, useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { useNotify } from "../../../design-system/components/Notification";
import { useT } from "../../../i18n/hooks/useT";
import {
  HOUSEHOLD_KEY,
  type HouseholdMember,
  type RestrictionSettings,
  SCREEN_MINUTES,
  useUpdateProfile,
} from "../../household/api";
import {
  dayLimitsOf,
  overlaps,
  type Plan,
  planOf,
  room,
  type Span,
  same,
  spansOf,
  toHour,
  toMinutes,
  weekday,
} from "../../household/ScreenPlanner";
import { useMeasures } from "../../media/insights/api";
import { Group, Item } from "./kit";
import { BottomSheet } from "./ui";
import "./planner.css";

/**
 * A profile's screen-time week, made for a phone (issue 633): one row a day — a bar from midnight to midnight
 * with its spans, what they are, its maximum —; a tap on a day opens it on the app's sheet: its maximum in
 * chips, its spans one by one (their hours, their time, the other days they are on), one more. The same plan
 * as the portal's calendar (spans, each day's maximum); without ``onChange`` it is only shown.
 */

const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const DAY = 24 * 60;
const STEP = 15;
const BUDGETS = [15, 30, 45, 60, 90, 120, 180, 240] as const;

const short = (minutes: number) =>
  toHour(minutes)
    .replace(/^0(\d)/, "$1")
    .replace(/:00$/, " h");

export function WeekPlanner({
  plan,
  onChange,
  label,
}: {
  plan: Plan;
  onChange?: ((plan: Plan) => void) | undefined;
  label: string;
}) {
  const t = useT();
  const measures = useMeasures();
  const spans = spansOf(plan);
  const limits = dayLimitsOf(plan);
  const editable = Boolean(onChange);
  const [open, setOpen] = useState<number | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const today = weekday(now);
  const clock = now.getHours() * 60 + now.getMinutes();
  const time = (minutes: number) => measures.duration(minutes * 60);
  const write = (next: Span[], nextLimits = limits) => onChange?.(planOf(next, nextLimits));
  const limitText = (value: number | null) =>
    value === null
      ? t("household:planner.noMax")
      : value === 0
        ? t("household:planner.noScreen")
        : t("household:planner.dayMax", { time: time(value) });
  const of = (day: number) =>
    spans.filter((s) => s.day === day).sort((a, b) => a.start.localeCompare(b.start));
  const summary = (day: number) => {
    if (limits[day] === 0) return t("household:planner.noScreen");
    const list = of(day);
    if (!list.length) return t("media:center.household.dayOpen");
    return list.map((s) => `${short(toMinutes(s.start))}–${short(toMinutes(s.end))}`).join(" · ");
  };

  const copyMonday = (days: readonly number[]) => {
    const monday = spans.filter((s) => s.day === 0);
    const kept = spans.filter((s) => !days.includes(s.day) || s.day === 0);
    const copied = days.filter((d) => d !== 0).flatMap((day) => monday.map((s) => ({ ...s, day })));
    write(
      [...kept, ...copied],
      limits.map((m, day) => (days.includes(day) ? (limits[0] ?? null) : m)),
    );
  };

  return (
    <section className="mc-plan" aria-label={label}>
      <ul className="mc-plan__week">
        {DAYS.map((day) => {
          const body = (
            <>
              <span className="mc-plan__day">
                <strong>{t(`household:editor.dayShort.${day}`)}</strong>
                {day === today ? <small>{t("household:schedule.today")}</small> : null}
              </span>
              <span className="mc-plan__main">
                <DayBar spans={of(day)} closed={limits[day] === 0} now={day === today ? clock : null} />
                <span className="mc-plan__text">
                  <span className="mc-plan__spans">{summary(day)}</span>
                  <span className="mc-plan__max" data-set={limits[day] !== null || undefined}>
                    {limitText(limits[day] ?? null)}
                  </span>
                </span>
              </span>
            </>
          );
          return (
            <li key={day} data-today={day === today || undefined}>
              {editable ? (
                <button
                  type="button"
                  className="mc-plan__row"
                  aria-label={`${t(`household:editor.day.${day}`)} — ${summary(day)}, ${limitText(limits[day] ?? null)}`}
                  onClick={() => setOpen(day)}
                >
                  {body}
                  <Icon name="chevron-right" size={16} />
                </button>
              ) : (
                <div className="mc-plan__row">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mc-plan__scale" aria-hidden="true">
        <span>0 h</span>
        <span>6 h</span>
        <span>12 h</span>
        <span>18 h</span>
        <span>24 h</span>
      </p>
      <p className="mc-plan__legend">
        <span data-kind="whole">{t("household:planner.legendWhole")}</span>
        <span data-kind="limited">{t("household:planner.legendLimited")}</span>
        <span data-kind="open">{t("household:planner.legendOpen")}</span>
      </p>
      {editable ? (
        <Group>
          <Item
            icon="copy"
            title={t("media:center.household.copyWeekdays")}
            onClick={() => copyMonday([1, 2, 3, 4])}
          />
          <Item icon="copy" title={t("media:center.household.copyAll")} onClick={() => copyMonday(DAYS)} />
          {spans.length ? (
            <Item
              icon="trash"
              tone="critical"
              title={t("household:planner.clear")}
              onClick={() => write([])}
            />
          ) : null}
        </Group>
      ) : null}
      {open !== null && editable ? (
        <DaySheet
          day={open}
          spans={spans}
          limits={limits}
          write={write}
          limitText={limitText}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </section>
  );
}

/** A day from midnight to midnight: its spans lit (whole or with their own time), outside them dimmed. */
function DayBar({ spans, closed, now }: { spans: Span[]; closed: boolean; now: number | null }) {
  const at = (minute: number) => `${(minute / DAY) * 100}%`;
  return (
    <span
      className="mc-plan__bar"
      data-open={(!spans.length && !closed) || undefined}
      data-closed={closed || undefined}
    >
      {spans.map((s) => {
        const [a, b] = [toMinutes(s.start), toMinutes(s.end)];
        return (
          <span
            key={s.start}
            className="mc-plan__seg"
            data-kind={s.minutes ? "limited" : "whole"}
            style={{ insetInlineStart: at(a), inlineSize: at(b - a) } as CSSProperties}
          />
        );
      })}
      {now !== null ? <span className="mc-plan__now" style={{ insetInlineStart: at(now) }} /> : null}
    </span>
  );
}

/** One day on the app's sheet: its maximum, its spans one by one, one more. */
function DaySheet({
  day,
  spans,
  limits,
  write,
  limitText,
  onClose,
}: {
  day: number;
  spans: Span[];
  limits: (number | null)[];
  write: (spans: Span[], limits?: (number | null)[]) => void;
  limitText: (value: number | null) => string;
  onClose: () => void;
}) {
  const t = useT();
  const measures = useMeasures();
  const [editing, setEditing] = useState<string | null>(null);
  const list = spans.filter((s) => s.day === day).sort((a, b) => a.start.localeCompare(b.start));
  const limit = limits[day] ?? null;
  const setLimit = (value: number | null) =>
    write(
      spans,
      limits.map((m, d) => (d === day ? value : m)),
    );
  /** The first free two hours of the day from 16:00 (else an hour, half an hour, elsewhere). */
  const add = () => {
    for (const from of [16 * 60, 14 * 60, 10 * 60, 18 * 60, 8 * 60, 20 * 60, 0]) {
      for (const length of [120, 60, 30]) {
        const candidate = {
          day,
          start: toHour(from),
          end: toHour(Math.min(DAY, from + length)),
          minutes: null,
        };
        if (!overlaps(spans, candidate)) {
          write([...spans, candidate]);
          setEditing(candidate.start);
          return;
        }
      }
    }
  };
  return (
    <BottomSheet
      label={t(`household:editor.day.${day}`)}
      title={t(`household:editor.day.${day}`)}
      onClose={onClose}
      footer={
        <button type="button" className="mc-button mc-button--primary mc-button--block" onClick={onClose}>
          <Icon name="check" size={16} />
          {t("household:planner.done")}
        </button>
      }
    >
      <div className="mc-plan__sheet">
        <fieldset className="mc-plan__chips">
          <legend>{t("household:planner.maxOf", { day: t(`household:editor.day.${day}`) })}</legend>
          {[null, 0, ...SCREEN_MINUTES].map((value) => (
            <button
              key={String(value)}
              type="button"
              aria-pressed={limit === value}
              onClick={() => setLimit(value)}
            >
              {value === null
                ? t("household:planner.noMax")
                : value === 0
                  ? limitText(0)
                  : measures.duration(value * 60)}
            </button>
          ))}
        </fieldset>
        <section className="mc-plan__list" aria-label={t("media:center.household.spans")}>
          <h3>{t("media:center.household.spans")}</h3>
          {list.length === 0 ? (
            <p className="mc-muted">
              {limit === 0 ? t("household:planner.noScreen") : t("household:planner.legendOpen")}
            </p>
          ) : null}
          {list.map((span) => (
            <SpanEditor
              key={span.start}
              span={span}
              spans={spans}
              open={editing === span.start}
              onOpen={() => setEditing(editing === span.start ? null : span.start)}
              write={write}
              onMoved={setEditing}
            />
          ))}
          <button type="button" className="mc-button mc-button--ghost mc-plan__add" onClick={add}>
            <Icon name="plus" size={16} />
            {t("household:planner.addSpan")}
          </button>
        </section>
      </div>
    </BottomSheet>
  );
}

/** A span: its hours and its time in a line; opened, its hours, its time, the other days it is on. */
function SpanEditor({
  span,
  spans,
  open,
  onOpen,
  write,
  onMoved,
}: {
  span: Span;
  spans: Span[];
  open: boolean;
  onOpen: () => void;
  write: (spans: Span[]) => void;
  onMoved: (start: string) => void;
}) {
  const t = useT();
  const id = useId();
  const measures = useMeasures();
  const [start, end] = [toMinutes(span.start), toMinutes(span.end)];
  const [low, high] = room(spans, span.day, start, span);
  const steps = (from: number, to: number) =>
    Array.from({ length: Math.max(0, Math.floor((to - from) / STEP) + 1) }, (_, i) => from + i * STEP);
  const budgets = [
    ...new Set([...BUDGETS.filter((m) => m < end - start), ...(span.minutes ? [span.minutes] : [])]),
  ].sort((a, b) => a - b);
  const budget = span.minutes ? measures.duration(span.minutes * 60) : t("household:planner.whole");
  /** This span changed — and with it the same span on the other days it is on. */
  const edit = (changes: Partial<Span>) => {
    const next = { ...span, ...changes };
    let list = spans.map((s) => (s === span ? next : s));
    for (const sibling of spans.filter((s) => s.day !== span.day && same(s, span))) {
      const moved = { ...sibling, start: next.start, end: next.end, minutes: next.minutes ?? null };
      if (!overlaps(list, moved, sibling)) list = list.map((s) => (s === sibling ? moved : s));
    }
    write(list);
    onMoved(next.start);
  };
  const toggleDay = (day: number, on: boolean) => {
    if (!on) {
      write(spans.filter((s) => !(s.day === day && same(s, span))));
      return;
    }
    const copy = { ...span, day };
    write([...spans.filter((s) => !(s.day === day && overlaps([s], copy))), copy]);
  };
  return (
    <div
      className="mc-plan__span"
      data-open={open || undefined}
      data-kind={span.minutes ? "limited" : "whole"}
    >
      <button type="button" className="mc-plan__span-head" aria-expanded={open} onClick={onOpen}>
        <strong>
          {span.start} – {span.end}
        </strong>
        <span className="mc-muted">{budget}</span>
        <Icon name={open ? "chevron-up" : "chevron-down"} size={16} />
      </button>
      {open ? (
        <div className="mc-plan__span-body">
          <div className="mc-plan__hours">
            <div className="mc-field">
              <label htmlFor={`${id}-from`}>{t("household:editor.hoursFrom")}</label>
              <select
                id={`${id}-from`}
                value={start}
                onChange={(event) => edit({ start: toHour(Number(event.target.value)) })}
              >
                {steps(low, end - STEP).map((m) => (
                  <option key={m} value={m}>
                    {toHour(m)}
                  </option>
                ))}
              </select>
            </div>
            <div className="mc-field">
              <label htmlFor={`${id}-to`}>{t("household:editor.hoursTo")}</label>
              <select
                id={`${id}-to`}
                value={end}
                onChange={(event) => edit({ end: toHour(Number(event.target.value)) })}
              >
                {steps(start + STEP, high).map((m) => (
                  <option key={m} value={m}>
                    {toHour(m)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <fieldset className="mc-plan__chips">
            <legend>{t("household:planner.budget")}</legend>
            <button type="button" aria-pressed={!span.minutes} onClick={() => edit({ minutes: null })}>
              {t("household:planner.whole")}
            </button>
            {budgets.map((minutes) => (
              <button
                key={minutes}
                type="button"
                aria-pressed={span.minutes === minutes}
                onClick={() => edit({ minutes })}
              >
                {measures.duration(minutes * 60)}
              </button>
            ))}
          </fieldset>
          <fieldset className="mc-plan__chips mc-plan__days">
            <legend>{t("household:planner.alsoOn")}</legend>
            {DAYS.map((day) => {
              const on = day === span.day || spans.some((s) => s.day === day && same(s, span));
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={on}
                  aria-label={t(`household:editor.day.${day}`)}
                  disabled={day === span.day}
                  onClick={() => toggleDay(day, !on)}
                >
                  {t(`household:editor.dayShort.${day}`)}
                </button>
              );
            })}
          </fieldset>
          <button
            type="button"
            className="mc-button mc-button--ghost mc-plan__delete"
            onClick={() => write(spans.filter((s) => s !== span))}
          >
            <Icon name="trash" size={16} />
            {t("household:planner.delete")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** What counts and the week of a profile, changed in place and saved (or undone) in one tap. */
export function ScheduleEditor({ member }: { member: HouseholdMember }) {
  const t = useT();
  const notify = useNotify();
  const client = useQueryClient();
  const update = useUpdateProfile();
  const restrictions = member.restrictions as RestrictionSettings;
  const [draft, setDraft] = useState<Partial<RestrictionSettings> | null>(null);
  const [scoping, setScoping] = useState(false);
  const shown = { ...restrictions, ...draft };
  const scope = shown.screen_scope ?? "media";
  const save = () => {
    if (!draft) return;
    update.mutate(
      { id: member.id, restrictions: { ...restrictions, ...draft } },
      {
        onSuccess: async () => {
          await client.refetchQueries({ queryKey: HOUSEHOLD_KEY });
          setDraft(null);
          notify({
            severity: "success",
            title: t("household:schedule.saved", { name: member.display_name }),
          });
        },
        onError: () => notify({ severity: "critical", title: t("household:error") }),
      },
    );
  };
  return (
    <div className="mc-plan__editor">
      <Group>
        <Item
          icon={scope === "portal" ? "dashboard" : "play"}
          title={t("household:scope.title")}
          subtitle={t(`household:scope.${scope}`)}
          onClick={() => setScoping(true)}
        />
      </Group>
      <WeekPlanner
        plan={shown}
        onChange={(plan) => setDraft((d) => ({ ...d, ...plan }))}
        label={t("household:schedule.calendarOf", { name: member.display_name })}
      />
      {draft ? (
        <div className="mc-plan__save" role="status">
          <span>{t("media:center.household.unsaved")}</span>
          <button type="button" className="mc-button mc-button--ghost" onClick={() => setDraft(null)}>
            {t("media:center.household.undo")}
          </button>
          <button
            type="button"
            className="mc-button mc-button--primary"
            disabled={update.isPending}
            onClick={save}
          >
            <Icon name="check" size={16} />
            {t("household:editor.save")}
          </button>
        </div>
      ) : null}
      {scoping ? (
        <BottomSheet
          label={t("household:scope.title")}
          title={t("household:scope.title")}
          onClose={() => setScoping(false)}
        >
          <div className="mc-plan__scope">
            {(["media", "portal"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={scope === value}
                onClick={() => {
                  setDraft((d) => ({ ...d, screen_scope: value }));
                  setScoping(false);
                }}
              >
                <Icon name={value === "portal" ? "dashboard" : "play"} size={20} />
                <span>
                  <strong>{t(`household:scope.${value}`)}</strong>
                  <small>{t(`household:scope.${value}Hint`)}</small>
                </span>
                {scope === value ? <Icon name="check" size={18} /> : null}
              </button>
            ))}
          </div>
        </BottomSheet>
      ) : null}
    </div>
  );
}
