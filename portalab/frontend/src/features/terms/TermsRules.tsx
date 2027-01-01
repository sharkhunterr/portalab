import { Button } from "../../design-system/components/Button";
import { TextAreaField, TextField } from "../../design-system/components/Field";
import { Icon } from "../../design-system/components/Icon";
import { useT } from "../../i18n/hooks/useT";
import type { TermsRule } from "./api";

/** Where the rules stand in the text; the server puts them there (at the end without it). */
const MARK = "{{rules}}";

export interface RuleDraft {
  key: string;
  title: string;
  text: string;
  /** As typed: « Device Velocity, Simultaneous ». */
  alerts: string;
}

const keyed = (rule: Omit<RuleDraft, "key">): RuleDraft => ({ key: Math.random().toString(36), ...rule });
export const drafted = (rules: TermsRule[]) =>
  rules.map((rule) => keyed({ title: rule.title, text: rule.text, alerts: rule.alerts.join(", ") }));
export const asRules = (rules: RuleDraft[]): TermsRule[] =>
  rules.map((rule) => ({
    title: rule.title.trim(),
    text: rule.text.trim(),
    alerts: rule.alerts
      .split(",")
      .map((words) => words.trim())
      .filter((words) => words.length > 2) // shorter words would be in any name
      .slice(0, 10),
  }));
/** The text with a place for the rules, when it has none. */
export const withMark = (text: string, heading: string) =>
  text.includes(MARK) ? text : `${text.trimEnd()}\n\n## ${heading}\n\n${MARK}\n`;

/** Issue 684 — the rules of the server, one by one: part of the terms, and what a measure towards a member cites. */
export function TermsRules({
  rules,
  onChange,
  onFirst,
}: {
  rules: RuleDraft[];
  onChange: (rules: RuleDraft[]) => void;
  onFirst: () => void;
}) {
  const t = useT();
  const change = (key: string, over: Partial<RuleDraft>) =>
    onChange(rules.map((rule) => (rule.key === key ? { ...rule, ...over } : rule)));
  const up = (index: number) => {
    const next = [...rules];
    next.splice(index - 1, 0, ...next.splice(index, 1));
    onChange(next);
  };
  return (
    <fieldset className="terms-rules">
      <legend>{t("admin:terms.rules")}</legend>
      <p className="admin-muted">{t("admin:terms.rulesHint", { mark: MARK })}</p>
      {rules.length ? (
        <ol>
          {rules.map((rule, index) => {
            const of = t("admin:terms.ruleNumber", { number: index + 1 });
            return (
              <li key={rule.key}>
                <fieldset>
                  <legend>{of}</legend>
                  <TextField
                    label={t("admin:terms.ruleTitle")}
                    required
                    maxLength={120}
                    value={rule.title}
                    onChange={(event) => change(rule.key, { title: event.target.value })}
                  />
                  <TextAreaField
                    label={t("admin:terms.ruleText")}
                    rows={2}
                    maxLength={500}
                    value={rule.text}
                    onChange={(event) => change(rule.key, { text: event.target.value })}
                  />
                  <TextField
                    label={t("admin:terms.ruleAlerts")}
                    hint={index === 0 ? t("admin:terms.ruleAlertsHint") : undefined}
                    maxLength={400}
                    value={rule.alerts}
                    onChange={(event) => change(rule.key, { alerts: event.target.value })}
                  />
                  <span className="terms-rules__actions">
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={index === 0}
                      aria-label={`${t("admin:terms.ruleUp")} · ${of}`}
                      onClick={() => up(index)}
                    >
                      <Icon name="arrow-up" size={16} />
                      {t("admin:terms.ruleUp")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label={`${t("admin:terms.ruleRemove")} · ${of}`}
                      onClick={() => onChange(rules.filter((each) => each.key !== rule.key))}
                    >
                      <Icon name="trash" size={16} />
                      {t("admin:terms.ruleRemove")}
                    </Button>
                  </span>
                </fieldset>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="admin-muted">{t("admin:terms.rulesNone")}</p>
      )}
      <Button
        type="button"
        variant="secondary"
        disabled={rules.length >= 40}
        onClick={() => {
          if (!rules.length) onFirst();
          onChange([...rules, keyed({ title: "", text: "", alerts: "" })]);
        }}
      >
        <Icon name="plus" size={16} />
        {t("admin:terms.ruleAdd")}
      </Button>
    </fieldset>
  );
}
