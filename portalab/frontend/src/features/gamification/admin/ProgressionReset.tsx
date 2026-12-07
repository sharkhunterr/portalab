import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { AdminSection, AdminStats } from "../../../design-system/admin/AdminKit";
import { Button } from "../../../design-system/components/Button";
import { TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { Dialog } from "../../../design-system/components/Overlays";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { type Translate, useT } from "../../../i18n/hooks/useT";
import { ApiError } from "../../../state/regions";

type Preview = components["schemas"]["ProgressionResetPreviewOut"];
type Done = components["schemas"]["ProgressionResetOut"];

const PREVIEW_KEY = ["admin", "gamification", "progression-reset"];
const PASSPHRASE_MIN = 12;
// the figures shown first: who, how much XP and Coins, what they own, what they unlocked
const HIGHLIGHTS: Array<[string, string, string]> = [
  ["gamification", "xp", "star"],
  ["gamification", "coins", "coins"],
  ["marketplace", "items", "shop"],
  ["gamification", "achievements", "trophy"],
  ["cards", "cards", "layers"],
];

/** The typed word, compared as the server does: without case nor accents. */
export function plain(word: string): string {
  return word.trim().normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase("en");
}

function countLabel(t: Translate, module: string, key: string): string {
  const id = `gamification:admin.reset.count.${module}.${key}`;
  const label = t(id);
  return label === id.split(":")[1] ? `${module} · ${key}` : label;
}

function problem(t: Translate, error: unknown): string {
  if (!(error instanceof ApiError)) return t("gamification:admin.reset.failed");
  const known: Record<string, string> = {
    "progression_reset.confirm": "gamification:admin.reset.error.word",
    "auth.invalid_credentials": "gamification:admin.reset.error.password",
    "progression_reset.busy": "gamification:admin.reset.error.busy",
    "backup.busy": "gamification:admin.reset.error.busy",
    "progression_reset.backup_failed": "gamification:admin.reset.error.backup",
    "progression_reset.no_backup": "gamification:admin.reset.error.backup",
  };
  const key = error.code ? known[error.code] : undefined;
  return key ? t(key) : error.message || t("gamification:admin.reset.failed");
}

function Figures({ preview }: { preview: Preview }) {
  const t = useT();
  const format = useFormat();
  const value = (module: string, key: string) => preview.counts[module]?.[key] ?? 0;
  return (
    <>
      <AdminStats
        label={t("gamification:admin.reset.erased")}
        stats={[
          {
            key: "members",
            label: t("gamification:admin.reset.count.members"),
            value: format.number(preview.members),
            icon: "users",
            tone: "bad",
          },
          ...HIGHLIGHTS.map(([module, key, icon]) => ({
            key: `${module}.${key}`,
            label: countLabel(t, module, key),
            value: format.number(value(module, key)),
            icon,
          })),
        ]}
      />
      <details className="progression-reset__details">
        <summary>{t("gamification:admin.reset.details")}</summary>
        <ul>
          {Object.entries(preview.counts).flatMap(([module, counts]) =>
            Object.entries(counts).map(([key, count]) => (
              <li key={`${module}.${key}`}>
                <span>{countLabel(t, module, key)}</span> <strong>{format.number(count)}</strong>
              </li>
            )),
          )}
        </ul>
      </details>
    </>
  );
}

/**
 * Issue 557 — every member's progression back to zero, from the economy's administration: what would go
 * (counted by the server), then the word of the interface's language typed, the password again and a
 * passphrase for the backup the server makes first. Nothing goes before all three are given.
 */
export function ResetForm({ onDone }: { onDone?: (done: Done) => void }) {
  const t = useT();
  const client = useQueryClient();
  const word = t("gamification:admin.reset.word");
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const preview = useQuery({
    queryKey: PREVIEW_KEY,
    queryFn: async () =>
      (await api.GET("/api/v1/admin/gamification/progression-reset/preview")).data as Preview,
  });
  const reset = useMutation({
    mutationFn: async () =>
      (
        await api.POST("/api/v1/admin/gamification/progression-reset", {
          body: { confirm: typed, password, passphrase },
        })
      ).data as Done,
    onSuccess: (done) => {
      setPassword("");
      setPassphrase("");
      void client.invalidateQueries(); // balances, levels, leaderboards, the shop: everything changed
      onDone?.(done);
    },
  });
  const ready = plain(typed) === plain(word) && password.length > 0 && passphrase.length >= PASSPHRASE_MIN;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready && !reset.isPending) reset.mutate();
  };
  if (reset.data) {
    return (
      <div className="progression-reset" role="status">
        <p>
          <Icon name="check" size={16} />{" "}
          {t("gamification:admin.reset.done", { members: reset.data.members })}
        </p>
        <p>{t("gamification:admin.reset.doneBackup", { name: reset.data.backup })}</p>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="progression-reset">
      <p>{t("gamification:admin.reset.lead")}</p>
      {preview.isPending ? <FunctionalState state="loading" /> : null}
      {preview.data ? <Figures preview={preview.data} /> : null}
      <ul className="progression-reset__list">
        <li>{t("gamification:admin.reset.wiped")}</li>
        <li>{t("gamification:admin.reset.kept")}</li>
        <li>{t("gamification:admin.reset.backup")}</li>
      </ul>
      <TextField
        label={t("gamification:admin.reset.confirm", { word })}
        autoComplete="off"
        spellCheck={false}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
      />
      <TextField
        label={t("gamification:admin.reset.password")}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <TextField
        label={t("gamification:admin.reset.passphrase")}
        hint={t("gamification:admin.reset.passphraseHint", { min: PASSPHRASE_MIN })}
        type="password"
        autoComplete="new-password"
        value={passphrase}
        onChange={(e) => setPassphrase(e.target.value)}
      />
      {reset.isError ? (
        <p role="alert" className="services-admin__ko">
          {problem(t, reset.error)}
        </p>
      ) : null}
      <Button type="submit" variant="danger" disabled={!ready || reset.isPending}>
        <Icon name="trash" size={16} />
        {reset.isPending ? t("gamification:admin.reset.running") : t("gamification:admin.reset.go")}
      </Button>
    </form>
  );
}

/** Every member's progression back to zero: its card in the data page's danger zone (issue 568), its dialog. */
export function ProgressionReset() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <AdminSection
      span="full"
      icon="alert"
      title={t("gamification:admin.reset.title")}
      description={t("gamification:admin.reset.zoneHint")}
    >
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t("gamification:admin.reset.title")}
        closeLabel={t("gamification:admin.close")}
        size="lg"
        trigger={
          <Button variant="danger">
            <Icon name="alert" size={16} />
            {t("gamification:admin.reset.open")}
          </Button>
        }
      >
        {open ? <ResetForm /> : null}
      </Dialog>
    </AdminSection>
  );
}
