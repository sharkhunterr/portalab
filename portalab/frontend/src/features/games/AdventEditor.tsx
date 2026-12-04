import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { Button } from "../../design-system/components/Button";
import { CheckboxField, SelectField, TextField } from "../../design-system/components/Field";
import { Icon } from "../../design-system/components/Icon";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { saveSetting } from "./adminConfig";

type Kind = "coins" | "xp" | "product" | "cards";

interface Gift {
  key: string;
  kind: Kind;
  amount: number;
  product?: string | null;
  labels?: Record<string, string>;
  weight?: number;
  fallback?: number;
  genre?: string | null;
}

interface AdventSettings {
  enabled: boolean;
  days: 24 | 25;
  catch_up: boolean;
  campaign: string;
  seed: number | string;
  pool: Gift[];
  fixed: Record<string, Gift>;
  messages_enabled: boolean;
  messages: Array<Record<string, string>>;
}

interface PreviewDoor {
  day: number;
  fixed: boolean;
  kind: Kind;
  amount: number;
  product: string | null;
  label: string | null;
  message: string;
  opened_by: number;
}

const KINDS: Kind[] = ["coins", "xp", "cards", "product"];

function settingsOf(raw: Partial<AdventSettings> | undefined): AdventSettings {
  return {
    enabled: raw?.enabled ?? true,
    days: raw?.days === 25 ? 25 : 24,
    catch_up: raw?.catch_up ?? true,
    campaign: raw?.campaign ?? "christmas",
    seed: raw?.seed ?? 0,
    pool: raw?.pool ?? [],
    fixed: raw?.fixed ?? {},
    messages_enabled: raw?.messages_enabled ?? true,
    messages: raw?.messages ?? [],
  };
}

/** A gift's three cells — its kind, then its amount or its product (and that product's name). */
function GiftCells({ gift, onChange }: { gift: Gift; onChange: (change: Partial<Gift>) => void }) {
  const t = useT();
  return (
    <>
      <select
        aria-label={t("gamification:games.admin.segKind")}
        value={gift.kind}
        onChange={(e) => {
          const kind = e.target.value as Kind;
          onChange(
            kind === "cards" ? { kind, amount: 1, fallback: 60 } : { kind, amount: Math.max(1, gift.amount) },
          );
        }}
      >
        {KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {t(`gamification:advent.admin.kind.${kind}`)}
          </option>
        ))}
      </select>
      {gift.kind === "cards" ? (
        <select
          aria-label={t("gamification:advent.admin.cardsCount")}
          value={Math.min(3, Math.max(1, gift.amount))}
          onChange={(e) => onChange({ amount: Number(e.target.value) })}
        >
          {[1, 2, 3].map((n) => (
            <option key={n} value={n}>
              {t("gamification:advent.admin.cardsN", { count: n })}
            </option>
          ))}
        </select>
      ) : gift.kind === "product" ? (
        <input
          aria-label={t("gamification:advent.admin.product")}
          value={gift.product ?? ""}
          placeholder="booster_christmas"
          onChange={(e) => onChange({ product: e.target.value.trim() })}
        />
      ) : (
        <input
          aria-label={t("gamification:games.admin.segAmount")}
          type="number"
          min={1}
          value={gift.amount}
          onChange={(e) => onChange({ amount: Math.max(1, Number(e.target.value) || 1) })}
        />
      )}
      <input
        aria-label={t("gamification:advent.admin.giftName")}
        value={gift.labels?.fr ?? gift.labels?.en ?? ""}
        disabled={gift.kind === "cards"}
        placeholder={gift.kind === "product" ? t("gamification:advent.admin.giftNameHint") : "—"}
        onChange={(e) => onChange({ labels: { ...(gift.labels ?? {}), fr: e.target.value } })}
      />
    </>
  );
}

/** What a door holds, in a few words (the preview). */
function useDoorWords() {
  const t = useT();
  const format = useFormat();
  return (door: PreviewDoor) =>
    door.kind === "product"
      ? (door.label ?? door.product ?? "")
      : door.kind === "cards"
        ? t("gamification:advent.gift.cards", { count: door.amount })
        : `+${format.number(door.amount)} ${t(`gamification:value.${door.kind}`)}`;
}

const MAX_WORDS = 60;

/** The doors' little words, written here (French and English) — on or off; Portalab's own to start again. */
function AnecdotesEditor({
  enabled,
  messages,
  onChange,
}: {
  enabled: boolean;
  messages: Array<Record<string, string>>;
  onChange: (change: Partial<AdventSettings>) => void;
}) {
  const t = useT();
  const defaults = useMutation({
    mutationFn: async () =>
      ((await api.GET("/api/v1/admin/gamification/advent/anecdotes")).data ?? []) as Array<
        Record<string, string>
      >,
    onSuccess: (words) => onChange({ messages: words }),
  });
  const edit = (at: number, lang: "fr" | "en", text: string) =>
    onChange({ messages: messages.map((m, i) => (i === at ? { ...m, [lang]: text } : m)) });
  return (
    <section className="advent-admin__words" aria-labelledby="advent-words">
      <h3 id="advent-words">{t("gamification:advent.admin.messages")}</h3>
      <CheckboxField
        label={t("gamification:advent.admin.messagesOn")}
        hint={t("gamification:advent.admin.messagesHint")}
        checked={enabled}
        onChange={(e) => onChange({ messages_enabled: e.target.checked })}
      />
      {enabled ? (
        <>
          <ol className="advent-admin__word-list">
            {messages.map((message, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the words in order
              <li key={at}>
                <span className="advent-admin__word-n" aria-hidden="true">
                  {at + 1}
                </span>
                <textarea
                  aria-label={t("gamification:advent.admin.wordFr", { n: at + 1 })}
                  rows={2}
                  maxLength={400}
                  value={message.fr ?? ""}
                  placeholder="Français"
                  onChange={(e) => edit(at, "fr", e.target.value)}
                />
                <textarea
                  aria-label={t("gamification:advent.admin.wordEn", { n: at + 1 })}
                  rows={2}
                  maxLength={400}
                  value={message.en ?? ""}
                  placeholder="English"
                  onChange={(e) => edit(at, "en", e.target.value)}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("gamification:advent.admin.wordRemove", { n: at + 1 })}
                  onClick={() => onChange({ messages: messages.filter((_, i) => i !== at) })}
                >
                  <Icon name="trash" size={16} />
                </Button>
              </li>
            ))}
          </ol>
          {messages.length === 0 ? (
            <p className="games-muted">{t("gamification:advent.admin.noWords")}</p>
          ) : null}
          <div className="games-actions">
            <Button
              variant="ghost"
              disabled={messages.length >= MAX_WORDS}
              onClick={() => onChange({ messages: [...messages, { fr: "", en: "" }] })}
            >
              <Icon name="plus" size={16} />
              {t("gamification:advent.admin.addWord")}
            </Button>
            <Button variant="ghost" disabled={defaults.isPending} onClick={() => defaults.mutate()}>
              <Icon name="sync" size={16} />
              {t("gamification:advent.admin.defaultWords")}
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );
}

/**
 * Issue 524: the Advent calendar, for the administrators — on or off, 24 or 25 doors, catching up missed
 * doors, the campaign whose page shows it; the pool its gifts are drawn from (again each year, the same for
 * everyone), the days set by hand (the 24th's big gift), the day's words; and a preview of a year's doors
 * with the settings being edited, before they are saved, with how many members opened each one.
 */
export function AdventEditor() {
  const t = useT();
  const words = useDoorWords();
  const client = useQueryClient();
  const settings = useQuery({
    queryKey: ["admin", "config"],
    queryFn: async () =>
      (
        (await api.GET("/api/v1/admin/config")).data as unknown as {
          settings: { key: string; value: unknown }[];
        }
      ).settings,
  });
  const current = settings.data?.find((s) => s.key === "economy.advent")?.value as
    | Partial<AdventSettings>
    | undefined;
  const [advent, setAdvent] = useState<AdventSettings | null>(null);
  const [year, setYear] = useState(() => new Date().getFullYear());
  useEffect(() => {
    if (current && !advent) setAdvent(settingsOf(current));
  }, [current, advent]);
  const save = useMutation({
    mutationFn: async () => saveSetting("economy.advent", advent, "games: the Advent calendar"),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["admin", "config"] });
      void client.invalidateQueries({ queryKey: ["gamification", "advent"] });
    },
  });
  const preview = useQuery({
    queryKey: ["admin", "advent", "preview", year, advent],
    enabled: Boolean(advent),
    placeholderData: (previous) => previous,
    queryFn: async () => {
      const { data } = await api.POST("/api/v1/admin/gamification/advent/preview", {
        body: { year, settings: advent } as never,
      });
      return (data as unknown as { doors: PreviewDoor[] }).doors;
    },
  });
  if (!advent) return null;
  const set = (change: Partial<AdventSettings>) => setAdvent({ ...advent, ...change });
  const editPool = (at: number, change: Partial<Gift>) =>
    set({ pool: advent.pool.map((g, i) => (i === at ? { ...g, ...change } : g)) });
  const fixedDays = Object.keys(advent.fixed)
    .map(Number)
    .sort((a, b) => a - b);
  const editFixed = (day: number, change: Partial<Gift>) => {
    const gift = advent.fixed[String(day)];
    if (gift) set({ fixed: { ...advent.fixed, [String(day)]: { ...gift, ...change } } });
  };
  const moveFixed = (from: number, to: number) => {
    const { [String(from)]: gift, ...rest } = advent.fixed;
    if (gift && !advent.fixed[String(to)]) set({ fixed: { ...rest, [String(to)]: gift } });
  };
  const freeDay = Array.from({ length: advent.days }, (_, i) => i + 1).find((d) => !advent.fixed[String(d)]);
  return (
    <section className="games-panel advent-admin">
      <h2>
        <Icon name="tree-pine" size={18} />
        {t("gamification:advent.title")}
      </h2>
      <p className="games-muted">{t("gamification:advent.admin.pitch")}</p>
      <CheckboxField
        label={t("gamification:advent.admin.on")}
        checked={advent.enabled}
        onChange={(e) => set({ enabled: e.target.checked })}
      />
      <div className="games-panel__row">
        <SelectField
          label={t("gamification:advent.admin.days")}
          value={String(advent.days)}
          onChange={(e) => set({ days: e.target.value === "25" ? 25 : 24 })}
        >
          <option value="24">{t("gamification:advent.admin.until24")}</option>
          <option value="25">{t("gamification:advent.admin.until25")}</option>
        </SelectField>
        <TextField
          label={t("gamification:advent.admin.campaign")}
          hint={t("gamification:advent.admin.campaignHint")}
          value={advent.campaign}
          onChange={(e) => set({ campaign: e.target.value.trim() })}
        />
      </div>
      <CheckboxField
        label={t("gamification:advent.admin.catchUp")}
        hint={t("gamification:advent.admin.catchUpHint")}
        checked={advent.catch_up}
        onChange={(e) => set({ catch_up: e.target.checked })}
      />

      <h3>{t("gamification:advent.admin.pool")}</h3>
      <p className="games-muted">{t("gamification:advent.admin.poolHint")}</p>
      <div className="games-admin__table advent-admin__table">
        <div className="games-admin__head" aria-hidden="true">
          <span>{t("gamification:games.admin.segKind")}</span>
          <span>{t("gamification:advent.admin.amountOrProduct")}</span>
          <span>{t("gamification:advent.admin.giftName")}</span>
          <span>{t("gamification:games.admin.segWeight")}</span>
          <span />
        </div>
        {advent.pool.map((gift, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the pool's gifts in order
          <div key={at}>
            <GiftCells gift={gift} onChange={(change) => editPool(at, change)} />
            <input
              aria-label={t("gamification:games.admin.segWeight")}
              type="number"
              min={1}
              value={gift.weight ?? 1}
              onChange={(e) => editPool(at, { weight: Math.max(1, Number(e.target.value) || 1) })}
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("gamification:games.admin.segRemove")}
              onClick={() => set({ pool: advent.pool.filter((_, i) => i !== at) })}
            >
              <Icon name="trash" size={16} />
            </Button>
          </div>
        ))}
      </div>
      <div className="games-actions">
        <Button
          variant="ghost"
          disabled={advent.pool.length >= 24}
          onClick={() =>
            set({
              pool: [
                ...advent.pool,
                { key: `gift-${advent.pool.length + 1}`, kind: "coins", amount: 10, weight: 1 },
              ],
            })
          }
        >
          <Icon name="plus" size={16} />
          {t("gamification:advent.admin.addGift")}
        </Button>
      </div>

      <h3>{t("gamification:advent.admin.fixed")}</h3>
      <p className="games-muted">{t("gamification:advent.admin.fixedHint")}</p>
      <div className="games-admin__table advent-admin__table" data-fixed>
        <div className="games-admin__head" aria-hidden="true">
          <span>{t("gamification:advent.admin.day")}</span>
          <span>{t("gamification:games.admin.segKind")}</span>
          <span>{t("gamification:advent.admin.amountOrProduct")}</span>
          <span>{t("gamification:advent.admin.giftName")}</span>
          <span />
        </div>
        {fixedDays.map((day) => {
          const gift = advent.fixed[String(day)];
          if (!gift) return null;
          return (
            <div key={day}>
              <select
                aria-label={t("gamification:advent.admin.day")}
                value={day}
                onChange={(e) => moveFixed(day, Number(e.target.value))}
              >
                {Array.from({ length: advent.days }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d} disabled={d !== day && Boolean(advent.fixed[String(d)])}>
                    {d}
                  </option>
                ))}
              </select>
              <GiftCells gift={gift} onChange={(change) => editFixed(day, change)} />
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("gamification:advent.admin.unfix")}
                onClick={() => {
                  const { [String(day)]: _, ...rest } = advent.fixed;
                  set({ fixed: rest });
                }}
              >
                <Icon name="trash" size={16} />
              </Button>
            </div>
          );
        })}
      </div>
      <div className="games-actions">
        <Button
          variant="ghost"
          disabled={freeDay === undefined}
          onClick={() =>
            freeDay !== undefined &&
            set({
              fixed: {
                ...advent.fixed,
                [String(freeDay)]: { key: `day-${freeDay}`, kind: "coins", amount: 50 },
              },
            })
          }
        >
          <Icon name="plus" size={16} />
          {t("gamification:advent.admin.addFixed")}
        </Button>
      </div>

      <AnecdotesEditor
        enabled={advent.messages_enabled}
        messages={advent.messages}
        onChange={(change) => set(change)}
      />

      <h3>{t("gamification:advent.admin.preview")}</h3>
      <div className="games-actions advent-admin__preview-head">
        <SelectField
          label={t("gamification:advent.admin.year")}
          value={String(year)}
          onChange={(e) => setYear(Number(e.target.value))}
        >
          {[0, 1, 2].map((ahead) => {
            const y = new Date().getFullYear() + ahead;
            return (
              <option key={y} value={y}>
                {y}
              </option>
            );
          })}
        </SelectField>
        <Button variant="ghost" onClick={() => set({ seed: Math.floor(Math.random() * 1_000_000) })}>
          <Icon name="dices" size={16} />
          {t("gamification:advent.admin.redraw")}
        </Button>
      </div>
      <p className="games-muted">{t("gamification:advent.admin.previewHint")}</p>
      <ol className="advent-admin__preview" aria-busy={preview.isFetching || undefined}>
        {(preview.data ?? []).map((door) => (
          <li key={door.day} data-fixed={door.fixed || undefined} title={door.message}>
            <strong>{door.day}</strong>
            <span>{words(door)}</span>
            {door.fixed ? <small>{t("gamification:advent.admin.fixedTag")}</small> : null}
            {door.opened_by ? (
              <small>{t("gamification:advent.admin.openedBy", { count: door.opened_by })}</small>
            ) : null}
          </li>
        ))}
      </ol>

      <div className="games-actions">
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          {t("gamification:games.admin.save")}
        </Button>
      </div>
      {save.error ? <p className="games-error">{save.error.message}</p> : null}
      {save.isSuccess ? <p className="games-muted">{t("gamification:games.admin.saved")}</p> : null}
    </section>
  );
}
