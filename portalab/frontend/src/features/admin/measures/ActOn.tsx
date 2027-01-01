import { type ReactNode, useId, useState } from "react";
import { Button } from "../../../design-system/components/Button";
import {
  CheckboxField,
  SelectField,
  TextAreaField,
  TextField,
} from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { Dialog } from "../../../design-system/components/Overlays";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useT } from "../../../i18n/hooks/useT";
import { ApiError } from "../../../state/regions";
import type { Notice } from "../board/parts";
import {
  type Draft,
  FEATURES,
  type Feature,
  type Kind,
  type MemberMeasures,
  useMemberMeasures,
  usePreview,
  useTake,
} from "./api";
import "./measures.css";

const KINDS: Kind[] = ["warning", "restriction", "ban"];
const ICONS: Record<Kind, string> = { warning: "warning", restriction: "lock", ban: "close" };
const DAY = 86_400_000;
const KNOWN = new Set(
  [
    "banned",
    "self",
    "administrator",
    "profile",
    "not_linked",
    "state",
    "empty",
    "name",
    "not_banned",
    "deleting",
    "rules",
  ].map((code) => `media.measure_${code}`),
);

/** Why the server refused, in the administrator's language. */
export function useRefused() {
  const t = useT();
  return (error: unknown) =>
    error instanceof ApiError && error.code && KNOWN.has(error.code)
      ? t(`admin:measures.error.${error.code}`)
      : t("admin:measures.failed");
}

/** Whether a service did not do what was asked of it. */
export const isPartly = (state: MemberMeasures) =>
  Boolean(state.quota_error) || state.accounts.some((account) => account.error);

/**
 * Issue 684 — « Act »: what to do towards a member, in two steps — choose, then read what they will read and
 * confirm. Nothing leaves before the second one.
 */
export function ActOn({
  userId,
  name,
  rule = "",
  alerts = [],
  onDone,
  children,
}: {
  userId: string;
  name: string;
  /** The rule of the alert it starts from. */
  rule?: string;
  /** The names of their alerts, when it starts from their card. */
  alerts?: string[];
  onDone: (notice: Notice) => void;
  children: (open: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [run, setRun] = useState(0); // a new form each time it opens
  return (
    <>
      {children(() => {
        setRun(run + 1);
        setOpen(true);
      })}
      {open ? (
        <ActDialog
          key={run}
          userId={userId}
          name={name}
          rule={rule}
          alerts={alerts}
          onClose={() => setOpen(false)}
          onDone={(notice) => {
            setOpen(false);
            onDone(notice);
          }}
        />
      ) : null}
    </>
  );
}

const toggled = <T,>(list: T[], item: T, on: boolean) =>
  on ? [...list, item] : list.filter((other) => other !== item);

type Choice = MemberMeasures["rules"][number];
/** Whether a rule of the server answers one of these alerts: its words are in the alert's name. */
const answers = (rule: Choice, names: string[]) =>
  rule.alerts.some((words) => names.some((name) => name.toLowerCase().includes(words.toLowerCase())));

function ActDialog({
  userId,
  name,
  rule: from,
  alerts,
  onClose,
  onDone,
}: {
  userId: string;
  name: string;
  rule: string;
  alerts: string[];
  onClose: () => void;
  onDone: (notice: Notice) => void;
}) {
  const t = useT();
  const say = (key: string, values?: Record<string, string | number>) => t(`admin:measures.${key}`, values);
  const form = useId();
  const state = useMemberMeasures(userId);
  const preview = usePreview(userId);
  const take = useTake(userId);
  const refused = useRefused();
  const [kind, setKind] = useState<Kind>("warning");
  const [picked, setPicked] = useState<number[] | null>(null); // none chosen yet: those of the alerts
  const [typed, setTyped] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [features, setFeatures] = useState<Feature[]>([]);
  const [services, setServices] = useState<string[]>([]);
  const [fewer, setFewer] = useState(false);
  const [limits, setLimits] = useState({ movie: 1, tv: 1, days: 7 });
  const [days, setDays] = useState(7); // 0: no end
  const [portal, setPortal] = useState(true);
  const [email, setEmail] = useState(true);
  const [ready, setReady] = useState<Draft | null>(null);
  const data = state.data;
  const names = [from, ...alerts].filter(Boolean);
  const caught = (data?.rules ?? []).filter((each) => answers(each, names)).map((each) => each.number);
  const rules = picked ?? caught;
  // an alert no rule of the server answers is told by its own name
  const rule = typed ?? (data?.rules.some((each) => answers(each, [from])) ? "" : from);

  const draft = (): Draft => {
    const closing = kind === "restriction";
    const limit = (count: number) => ({ limit: count, days: limits.days });
    return {
      kind,
      rule: rule.trim(),
      rules,
      terms: rules.length ? (data?.terms ?? null) : null,
      message: message.trim(),
      features: closing ? features : [],
      services: closing ? services : [],
      quota: closing && fewer ? { movie: limit(limits.movie), tv: limit(limits.tv) } : null,
      channels: [
        ...(portal && kind !== "ban" ? (["portal"] as const) : []),
        ...(email && data?.email ? (["email"] as const) : []),
      ],
      ends_at: kind === "warning" || !days ? null : new Date(Date.now() + days * DAY).toISOString(),
    };
  };
  const complete =
    kind === "warning"
      ? Boolean(rules.length || rule.trim() || message.trim())
      : kind === "ban" || features.length > 0 || services.length > 0 || fewer;

  const confirm = () => {
    if (!ready) return;
    take.mutate(ready, {
      onSuccess: (after) => {
        const unmailed = ready.channels?.includes("email") && after.measures[0]?.emailed === false;
        const partly = ready.kind !== "warning" && isPartly(after);
        onDone({
          text: [
            say(`done.${ready.kind}`, { name }),
            partly ? say("partly") : "",
            unmailed ? say("unmailed") : "",
          ]
            .filter(Boolean)
            .join(" "),
          bad: partly || Boolean(unmailed),
        });
      },
    });
  };

  const body = () => {
    if (state.isPending) return <FunctionalState state="loading" />;
    if (!data) return <FunctionalState state="unavailable" onRetry={() => state.refetch()} />;
    if (data.refusal) return <p role="status">{say(`refusal.${data.refusal}`)}</p>;
    if (ready && preview.data)
      return (
        <div className="measure-preview">
          <article>
            <h3>{preview.data.subject}</h3>
            <p className="measure-preview__body">{preview.data.body}</p>
            {preview.data.blocks.map((block) => (
              <section key={block.title}>
                <h4>{block.title}</h4>
                <ul>
                  {block.lines.map((line) => (
                    <li key={line.text}>
                      {line.text}
                      {line.why ? <small>{line.why}</small> : null}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {preview.data.said ? (
              <section>
                <h4>{preview.data.said_title}</h4>
                <blockquote>{preview.data.said}</blockquote>
              </section>
            ) : null}
          </article>
          {ready.kind === "ban" ? <Closing state={data} /> : null}
          <p className="admin-muted">{say(ready.kind === "ban" ? "untold" : "seen")}</p>
          {take.isError ? <p role="alert">{refused(take.error)}</p> : null}
        </div>
      );
    const linked = data.services.filter((service) => service.linked);
    return (
      <form
        id={form}
        className="ds-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (!complete) return;
          const asked = draft();
          preview.mutate(asked, { onSuccess: () => setReady(asked) });
        }}
      >
        <fieldset className="measure-kinds">
          <legend>{say("what")}</legend>
          {KINDS.map((each) => (
            <label key={each} data-kind={each}>
              <input
                type="radio"
                name={`${form}-kind`}
                checked={kind === each}
                onChange={() => {
                  setKind(each);
                  setDays(each === "ban" ? 0 : 7); // a ban has no end unless one is chosen
                }}
              />
              <Icon name={ICONS[each]} size={18} />
              <span>
                <strong>{say(`kind.${each}`)}</strong>
                <small>{say(`kind.${each}.hint`)}</small>
              </span>
            </label>
          ))}
        </fieldset>
        {kind === "restriction" ? (
          <>
            <fieldset className="measure-list">
              <legend>{say("close")}</legend>
              {FEATURES.map((feature) => (
                <CheckboxField
                  key={feature}
                  label={say(`feature.${feature}`)}
                  checked={features.includes(feature)}
                  onChange={(event) => setFeatures(toggled(features, feature, event.target.checked))}
                />
              ))}
            </fieldset>
            {linked.length ? (
              <fieldset className="measure-list">
                <legend>{say("services")}</legend>
                {linked.map((service) => (
                  <CheckboxField
                    key={service.id}
                    label={service.name}
                    hint={service.account ?? undefined}
                    checked={services.includes(service.id)}
                    onChange={(event) => setServices(toggled(services, service.id, event.target.checked))}
                  />
                ))}
              </fieldset>
            ) : null}
            {data.quota ? (
              <div className="ds-stack">
                <CheckboxField
                  label={say("fewer")}
                  checked={fewer}
                  onChange={(event) => setFewer(event.target.checked)}
                />
                {fewer ? (
                  <div className="measure-limits">
                    {(["movie", "tv"] as const).map((each) => (
                      <TextField
                        key={each}
                        type="number"
                        min={1}
                        max={100}
                        required
                        label={say(each === "movie" ? "movies" : "series")}
                        value={limits[each] || ""}
                        onChange={(event) => setLimits({ ...limits, [each]: Number(event.target.value) })}
                      />
                    ))}
                    <SelectField
                      label={say("per")}
                      value={limits.days}
                      onChange={(event) => setLimits({ ...limits, days: Number(event.target.value) })}
                    >
                      {[1, 7, 30].map((count) => (
                        <option key={count} value={count}>
                          {say("days", { days: count })}
                        </option>
                      ))}
                    </SelectField>
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
        {kind === "ban" ? <Closing state={data} /> : null}
        {kind !== "warning" ? (
          <SelectField
            label={say("length")}
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
          >
            {[7, 30].map((count) => (
              <option key={count} value={count}>
                {say("days", { days: count })}
              </option>
            ))}
            <option value={0}>{say("length.open")}</option>
          </SelectField>
        ) : null}
        {data.rules.length ? (
          <fieldset className="measure-list measure-rules">
            <legend>{say("rules")}</legend>
            {data.rules.map((each) => (
              <CheckboxField
                key={each.number}
                label={`${each.number}. ${each.title}`}
                hint={
                  [caught.includes(each.number) ? say("caught") : "", each.text]
                    .filter(Boolean)
                    .join(" · ") || undefined
                }
                checked={rules.includes(each.number)}
                onChange={(event) => setPicked(toggled(rules, each.number, event.target.checked))}
              />
            ))}
          </fieldset>
        ) : null}
        <TextField
          label={say(data.rules.length ? "otherRule" : "rule")}
          hint={say(data.rules.length ? "otherRuleHint" : "noRules")}
          value={rule}
          maxLength={200}
          onChange={(event) => setTyped(event.target.value)}
        />
        <TextAreaField
          label={say("message")}
          hint={say("messageHint")}
          value={message}
          maxLength={2000}
          rows={4}
          onChange={(event) => setMessage(event.target.value)}
        />
        <fieldset className="measure-list">
          <legend>{say("tell")}</legend>
          {kind === "ban" ? null : (
            <CheckboxField
              label={say("portal")}
              checked={portal}
              onChange={(event) => setPortal(event.target.checked)}
            />
          )}
          <CheckboxField
            label={say("email")}
            hint={data.email ? undefined : say("noEmail")}
            checked={email && data.email}
            disabled={!data.email}
            onChange={(event) => setEmail(event.target.checked)}
          />
        </fieldset>
        {complete ? null : <p className="admin-muted">{say("choose")}</p>}
        {preview.isError ? <p role="alert">{refused(preview.error)}</p> : null}
      </form>
    );
  };

  const usable = data && !data.refusal;
  return (
    <Dialog
      trigger={null}
      open
      size="lg"
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={ready ? say("previewTitle", { name }) : say("actOn", { name })}
      closeLabel={t("core:cancel")}
      footer={
        !usable ? null : ready ? (
          <>
            <Button
              variant="ghost"
              disabled={take.isPending}
              onClick={() => {
                take.reset();
                setReady(null);
              }}
            >
              {say("change")}
            </Button>
            <Button
              variant={ready.kind === "ban" ? "danger" : "primary"}
              disabled={take.isPending}
              onClick={confirm}
            >
              <Icon name={take.isPending ? "spinner" : ICONS[ready.kind]} size={16} />
              {say(`kind.${ready.kind}`)}
            </Button>
          </>
        ) : (
          <Button type="submit" form={form} disabled={!complete || preview.isPending}>
            {say("preview")}
          </Button>
        )
      }
    >
      {body()}
    </Dialog>
  );
}

/** What a ban cuts, service by service — and where it cannot. */
function Closing({ state }: { state: MemberMeasures }) {
  const t = useT();
  return (
    <section className="measure-closing">
      <h3>{t("admin:measures.closes")}</h3>
      <ul>
        <li>{t("admin:measures.closesPortal")}</li>
        {state.services.map((service) => (
          <li key={service.id} data-unlinked={service.linked ? undefined : ""}>
            <strong>{service.name}</strong>{" "}
            {service.linked ? (service.account ?? "") : t("admin:measures.unlinked")}
          </li>
        ))}
      </ul>
    </section>
  );
}
