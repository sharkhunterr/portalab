import { useId, useState } from "react";
import { AdminSection, StatusBadge, type Tone } from "../../../design-system/admin/AdminKit";
import { Button } from "../../../design-system/components/Button";
import { TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { Dialog } from "../../../design-system/components/Overlays";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useHasPermission } from "../../authz/useMyPermissions";
import { useClosed } from "../../measures/MyMeasures";
import { useMemberConnections } from "../../media/connections/api";
import type { Notice } from "../board/parts";
import { useAgo } from "../board/parts";
import { ActOn, isPartly, useRefused } from "./ActOn";
import {
  type Measure,
  type MemberMeasures as State,
  useDeleteBanned,
  useLift,
  useMemberMeasures,
  useNewPassword,
  useRetry,
} from "./api";

const TONES: Record<Measure["kind"], Tone> = { warning: "info", restriction: "warn", ban: "bad" };

/** Issue 684 — one member's measures: what is in force, how far the services followed, what was decided before. */
export function MemberMeasures({ userId }: { userId: string }) {
  const t = useT();
  const alerts = useMemberConnections(userId, useHasPermission("media.manage")).data?.alerts ?? [];
  const query = useMemberMeasures(userId);
  const [notice, setNotice] = useState<Notice | null>(null);
  const data = query.data;
  const name = data?.name ?? "?";
  const banned = data?.measures.find((m) => m.active && m.kind === "ban");
  const active = data?.measures.filter((m) => m.active) ?? [];
  const past = data?.measures.filter((m) => !m.active) ?? [];
  return (
    <AdminSection
      title={t("admin:measures.title")}
      icon="shield"
      description={t("admin:measures.hint")}
      actions={
        data && !data.refusal && !banned?.deleting ? (
          <span className="member-card__actions">
            <ActOn
              userId={userId}
              name={name}
              alerts={alerts.flatMap((alert) => (alert.kind === "rule" && alert.rule ? [alert.rule] : []))}
              onDone={setNotice}
            >
              {(open) => (
                <Button onClick={open}>
                  <Icon name="shield" size={16} />
                  {t("admin:measures.act")}
                </Button>
              )}
            </ActOn>
          </span>
        ) : null
      }
    >
      {query.isPending ? <FunctionalState state="loading" /> : null}
      {!query.isPending && !data ? (
        <FunctionalState state="unavailable" onRetry={() => query.refetch()} />
      ) : null}
      <p role="status" className="measure-notice" data-bad={notice?.bad || undefined}>
        {notice?.text}
      </p>
      {data?.refusal ? <p className="admin-muted">{t(`admin:measures.refusal.${data.refusal}`)}</p> : null}
      {data && !data.refusal ? (
        <>
          {active.length ? (
            <ul className="measures" aria-label={t("admin:measures.current")}>
              {active.map((measure) => (
                <Line key={measure.id} measure={measure} userId={userId} name={name} onDone={setNotice} />
              ))}
            </ul>
          ) : (
            <p className="admin-muted">{t("admin:measures.none")}</p>
          )}
          <Accounts state={data} userId={userId} />
          {banned && !banned.deleting ? <Delete userId={userId} name={name} onDone={setNotice} /> : null}
        </>
      ) : null}
      {past.length ? (
        <details className="measures-past">
          <summary>
            {t("admin:measures.history")} ({past.length})
          </summary>
          <ul className="measures">
            {past.map((measure) => (
              <Line key={measure.id} measure={measure} userId={userId} name={name} onDone={setNotice} />
            ))}
          </ul>
        </details>
      ) : null}
    </AdminSection>
  );
}

function Line({
  measure,
  userId,
  name,
  onDone,
}: {
  measure: Measure;
  userId: string;
  name: string;
  onDone: (notice: Notice) => void;
}) {
  const t = useT();
  const format = useFormat();
  const ago = useAgo();
  const closed = useClosed()(measure);
  const [asking, setAsking] = useState(false);
  const lift = useLift(userId);
  const refused = useRefused();
  const about = [
    format.dateTime(measure.created_at),
    measure.author ? t("admin:measures.by", { name: measure.author }) : "",
    measure.kind === "ban"
      ? ""
      : measure.read_at
        ? t("admin:measures.read", { when: ago(measure.read_at) })
        : t("admin:measures.unread"),
    measure.emailed === null
      ? ""
      : measure.emailed
        ? t("admin:measures.emailed")
        : t("admin:measures.unmailed"),
    measure.lifted_at ? t("admin:measures.ended", { when: ago(measure.lifted_at) }) : "",
  ].filter(Boolean);
  return (
    <li>
      <StatusBadge tone={TONES[measure.kind]}>{t(`admin:measures.kind.${measure.kind}`)}</StatusBadge>
      <div className="measures__text">
        {measure.rules.map((rule) => (
          <strong key={rule.number}>{rule.title}</strong>
        ))}
        {measure.rule ? <strong>{measure.rule}</strong> : null}
        {measure.active ? (
          <span>
            {measure.ends_at
              ? t("admin:measures.until", { date: format.dateTime(measure.ends_at) })
              : t("admin:measures.open")}
          </span>
        ) : null}
        {closed.map((line) => (
          <span key={line}>{line}</span>
        ))}
        {measure.message ? <q>{measure.message}</q> : null}
        <small>{about.join(" · ")}</small>
      </div>
      {measure.active && !measure.deleting ? (
        <>
          <Button
            variant="secondary"
            onClick={() => {
              lift.reset();
              setAsking(true);
            }}
          >
            {t("admin:measures.lift")}
          </Button>
          <Dialog
            trigger={null}
            open={asking}
            onOpenChange={setAsking}
            title={t("admin:measures.liftTitle")}
            description={t("admin:measures.liftHint", { name })}
            closeLabel={t("core:cancel")}
            footer={
              <Button
                disabled={lift.isPending}
                onClick={() =>
                  lift.mutate(measure.id, {
                    onSuccess: (after) => {
                      const partly = isPartly(after);
                      setAsking(false);
                      onDone({
                        text: `${t("admin:measures.lifted")}${partly ? ` ${t("admin:measures.partly")}` : ""}`,
                        bad: partly,
                      });
                    },
                  })
                }
              >
                {t("admin:measures.lift")}
              </Button>
            }
          >
            {lift.isError ? <p role="alert">{refused(lift.error)}</p> : null}
          </Dialog>
        </>
      ) : null}
    </li>
  );
}

/** How far each service followed, and the password a ban replaced. */
function Accounts({ state, userId }: { state: State; userId: string }) {
  const t = useT();
  const retry = useRetry(userId);
  const password = useNewPassword(userId);
  const refused = useRefused();
  const [given, setGiven] = useState<{ name: string; value: string } | null>(null);
  const waiting = state.quota_error || state.accounts.some((a) => a.error && a.error !== "protected");
  if (!state.accounts.length && !state.quota_error) return null;
  return (
    <section className="measure-accounts">
      <h3>{t("admin:measures.accounts")}</h3>
      <ul>
        {state.accounts.map((account) => (
          <li key={account.service_id}>
            <strong>{account.name}</strong>
            <StatusBadge tone={account.error ? "warn" : account.state === "restored" ? "ok" : "neutral"}>
              {t(`admin:measures.state.${account.state}`)}
            </StatusBadge>
            {account.error ? (
              <span className="admin-muted">
                {t(`admin:measures.problem.${account.error === "protected" ? "protected" : "other"}`)}
              </span>
            ) : null}
            {account.needs_password ? (
              <Button
                variant="secondary"
                disabled={password.isPending}
                onClick={() =>
                  password.mutate(account.service_id, {
                    onSuccess: (value) => setGiven({ name: account.name, value }),
                  })
                }
              >
                <Icon name="key" size={16} />
                {t("admin:measures.password")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {state.quota_error ? <p>{t("admin:measures.quotaError")}</p> : null}
      {waiting ? (
        <Button variant="secondary" disabled={retry.isPending} onClick={() => retry.mutate(undefined)}>
          <Icon name={retry.isPending ? "spinner" : "retry"} size={16} />
          {t("admin:measures.retry")}
        </Button>
      ) : null}
      {retry.isError || password.isError ? (
        <p role="alert">{refused(retry.error ?? password.error)}</p>
      ) : null}
      <Dialog
        trigger={null}
        open={given !== null}
        onOpenChange={() => {
          setGiven(null);
          password.reset();
        }}
        title={`${t("admin:measures.password")} · ${given?.name ?? ""}`}
        description={t("admin:measures.passwordHint")}
        closeLabel={t("core:close")}
      >
        <p>
          <code className="measure-password">{given?.value}</code>
        </p>
        <p className="admin-muted">{t("admin:measures.passwordOnce")}</p>
      </Dialog>
    </section>
  );
}

/** The last step, apart from the others: only for a banned member, their name typed. */
function Delete({
  userId,
  name,
  onDone,
}: {
  userId: string;
  name: string;
  onDone: (notice: Notice) => void;
}) {
  const t = useT();
  const form = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const remove = useDeleteBanned(userId);
  const refused = useRefused();
  const same = typed.trim().toLowerCase() === name.trim().toLowerCase();
  return (
    <p className="measure-delete">
      <Button
        variant="danger"
        onClick={() => {
          setTyped("");
          remove.reset();
          setOpen(true);
        }}
      >
        <Icon name="trash" size={16} />
        {t("admin:measures.delete")}
      </Button>
      <Dialog
        trigger={null}
        open={open}
        onOpenChange={setOpen}
        title={t("admin:measures.deleteTitle", { name })}
        description={t("admin:measures.deleteHint")}
        closeLabel={t("core:cancel")}
        footer={
          <Button type="submit" form={form} variant="danger" disabled={!same || remove.isPending}>
            {t("admin:measures.delete")}
          </Button>
        }
      >
        <form
          id={form}
          onSubmit={(event) => {
            event.preventDefault();
            if (!same) return;
            remove.mutate(typed.trim(), {
              onSuccess: () => {
                setOpen(false);
                onDone({ text: t("admin:measures.deleted") });
              },
            });
          }}
        >
          <TextField
            label={t("admin:measures.deleteName", { name })}
            value={typed}
            autoComplete="off"
            onChange={(event) => setTyped(event.target.value)}
          />
          {remove.isError ? <p role="alert">{refused(remove.error)}</p> : null}
        </form>
      </Dialog>
    </p>
  );
}
