import { useState } from "react";
import { Button } from "../../design-system/components/Button";
import { Dialog } from "../../design-system/components/Overlays";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { SettingsCard } from "../account/SettingsKit";
import { type OwnMeasure, useMyMeasures, useReadMeasure } from "./api";
import "./measures.css";

type Closed = Pick<OwnMeasure, "features" | "services" | "quota">;

/** What a measure closes, in the member's own words — the same as in their e-mail. */
export function useClosed() {
  const t = useT();
  return ({ features, services, quota }: Closed): string[] => [
    ...features.map((feature) => t(`media:measure.feature.${feature}`)),
    ...services.map((name) => t("media:measure.service", { name })),
    ...(["movie", "tv"] as const).flatMap((kind) => {
      const limit = quota?.[kind];
      return limit ? [t(`media:measure.quota.${kind}`, { limit: limit.limit, days: limit.days })] : [];
    }),
  ];
}

function Told({ measure }: { measure: OwnMeasure }) {
  const t = useT();
  const format = useFormat();
  const closed = useClosed()(measure);
  return (
    <div className="measure-told">
      {measure.rules.length ? (
        <div>
          <p>{t("media:measure.rules", { count: measure.rules.length })}</p>
          <ul>
            {measure.rules.map((rule) => (
              <li key={rule.number}>
                <strong>{rule.title}</strong>
                {rule.text ? ` — ${rule.text}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {measure.rule ? <p>{t("media:measure.rule", { rule: measure.rule })}</p> : null}
      {closed.length ? (
        <ul>
          {closed.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      {measure.message ? (
        <figure>
          <figcaption>{t("media:measure.said")}</figcaption>
          <blockquote>{measure.message}</blockquote>
        </figure>
      ) : null}
      {measure.kind === "restriction" ? (
        <p className="measure-told__end">
          {measure.ends_at
            ? t("media:measure.until", { date: format.date(measure.ends_at, "long") })
            : t("media:measure.open")}
        </p>
      ) : null}
    </div>
  );
}

/** Shown over the portal and the app until the member says they read it, one at a time. « Later » leaves the
 * page to them: it comes back the next time they open the portal. */
export function MeasureNotice() {
  const [later, setLater] = useState(false);
  const t = useT();
  const mine = useMyMeasures();
  const read = useReadMeasure();
  const next = mine.data?.filter((m) => m.kind !== "ban" && !m.read_at).at(-1); // the oldest first
  if (!next || later) return null;
  return (
    <Dialog
      key={next.id}
      trigger={null}
      open
      title={t(`media:measure.subject.${next.kind}`)}
      description={t(`media:measure.mail.${next.kind}`)}
      closeLabel={t("media:measure.later")}
      onOpenChange={() => setLater(true)}
      footer={
        <Button disabled={read.isPending} onClick={() => read.mutate(next.id)}>
          {t("media:measure.understood")}
        </Button>
      }
    >
      <Told measure={next} />
      {read.isError ? <p role="alert">{t("media:measure.failed")}</p> : null}
    </Dialog>
  );
}

/** The restrictions in force, on my account page and on « Me » in the app. Nothing when there is none. */
export function MyRestrictions() {
  const t = useT();
  const rows = (useMyMeasures().data ?? []).filter((m) => m.kind === "restriction");
  if (!rows.length) return null;
  return (
    <SettingsCard icon="lock" title={t("media:measure.mine")} hint={t("media:measure.mineHint")} level={2}>
      {rows.map((measure) => (
        <Told key={measure.id} measure={measure} />
      ))}
    </SettingsCard>
  );
}
