import { type CSSProperties, useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { RESCUE_SHOP, useKeepTitle, useLeaving, useLeavingWords } from "../../media/detail/Leaving";
import { LeavingWhy, useLeavingWhy } from "../../media/detail/LeavingWhy";
import { useAsk } from "./journey";
import { useGo } from "./kit";

/**
 * « Leaving soon » on a title's page in the app (the portal's notice, #57, drawn for a phone): the same folding
 * row as the journey's — a bin, « Leaving soon · in 3 days », « Save » — which unfolds under it when it goes (or
 * which seasons), its rule's conditions and what takes it off the list (issue 677), with « Save this title » (a rescue; else « Buy a rescue », the shop in the
 * app) and « Ask the assistant ». Once saved, the row says so. Nothing when the cleanup tool is not connected or
 * the title is not on its list.
 */
export function TitleLeaving({ id, title }: { id: string; title: string }) {
  const t = useT();
  const format = useFormat();
  const go = useGo();
  const ask = useAsk();
  const data = useLeaving(id).data;
  const keep = useKeepTitle(id);
  const words = useLeavingWords();
  const [open, setOpen] = useState(false);
  // the rule is read once the notice is unfolded, and stays while it folds back
  const [seen, setSeen] = useState(false);
  const why = useLeavingWhy(id, seen).data;
  if (!data?.configured) return null;
  const { message, saved } = words(data);
  const relative = (iso: string) => format.relative((Date.parse(iso) - Date.now()) / 1000);
  if (saved && !data.leaving.length)
    return (
      <section className="mc-leaving mc-fold" data-state="saved" aria-label={t("media:leaving.title")}>
        <div className="mc-fold__head">
          <span className="mc-leaving__dot" aria-hidden="true">
            <Icon name="shield" size={14} />
          </span>
          <p title={saved}>
            <strong>{t("media:center.leaving.saved")}</strong>
            {data.saved ? <span className="mc-leaving__when"> · {relative(data.saved.at)}</span> : null}
          </p>
        </div>
      </section>
    );
  if (!data.leaving.length) return null;
  const seasons = data.leaving.filter((entry) => entry.kind === "season").length;
  const whole = data.leaving.some((entry) => entry.kind !== "season");
  const label =
    whole || !seasons ? t("media:leaving.title") : t("media:center.leaving.seasons", { count: seasons });
  // a film anyone may keep by watching it: right there
  const watch =
    data.leaving.every((entry) => entry.kind === "movie") &&
    Boolean(why?.length && why.every((reason) => reason.ways.some((way) => way.kind === "watch")));
  const item = (index: number) => ({ "--i": index }) as CSSProperties;
  return (
    <section
      className="mc-leaving mc-fold"
      data-state="leaving"
      data-open={open}
      aria-label={t("media:leaving.title")}
    >
      <div className="mc-fold__head">
        <span className="mc-leaving__dot" aria-hidden="true">
          <Icon name="trash" size={14} />
        </span>
        <p>
          <strong>{label}</strong>
          {data.delete_at ? <span className="mc-leaving__when"> · {relative(data.delete_at)}</span> : null}
        </p>
        <button
          type="button"
          className="mc-fold__toggle"
          aria-expanded={open}
          aria-controls="mc-leaving-body"
          onClick={() => {
            setOpen((was) => !was);
            setSeen(true);
          }}
        >
          <Icon name="shield" size={14} />
          {t("media:center.leaving.act")}
          <Icon name="chevron-down" size={14} />
        </button>
      </div>
      <div className="mc-fold__body" id="mc-leaving-body" inert={!open || undefined}>
        <div className="mc-fold__inner">
          <p className="mc-leaving__message mc-fold__item" style={item(0)}>
            {message}
          </p>
          {open || seen ? (
            <div className="mc-leaving__why mc-fold__item" style={item(1)}>
              <LeavingWhy objectId={id} entries={data.leaving} />
            </div>
          ) : null}
          <p className="mc-leaving__credits mc-fold__item" style={item(2)}>
            <Icon name="shield" size={14} />
            {t("media:leaving.credits", { count: data.credits })}
          </p>
          <div className="mc-leaving__actions mc-fold__item" style={item(3)}>
            {watch ? (
              <button
                type="button"
                className="mc-button mc-button--primary"
                onClick={() => go(`/app/watch/${id}`)}
              >
                <Icon name="play" size={16} />
                {t("media:leaving.keep.play")}
              </button>
            ) : null}
            {data.credits > 0 ? (
              <button
                type="button"
                className={watch ? "mc-button" : "mc-button mc-button--primary"}
                onClick={() => keep.mutate(undefined, { onSuccess: () => setOpen(false) })}
                disabled={keep.isPending}
              >
                <Icon name="shield" size={16} />
                {t("media:leaving.save")}
              </button>
            ) : (
              <button
                type="button"
                className={watch ? "mc-button" : "mc-button mc-button--primary"}
                onClick={() => go(RESCUE_SHOP)}
              >
                <Icon name="shop" size={16} />
                {t("media:leaving.buy")}
              </button>
            )}
            {ask ? (
              <button
                type="button"
                className="mc-button"
                onClick={() => ask(t("media:leaving.ask", { title }))}
              >
                <Icon name="sparkles" size={16} />
                {t("media:journey.askButton")}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
