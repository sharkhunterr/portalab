import { BUNDLED_MESSAGES } from "../../../i18n/bundled";
import type { Translate } from "../../../i18n/hooks/useT";

/**
 * Issue 620: the built-in feedback forms (« Report a bug », its questions…) are kept with English words; they
 * are said in the member's language as long as the administrator has not rewritten them — a form or a question
 * of their own, or one they reworded, keeps the words they wrote.
 */
function said(t: Translate, id: string, stored: string): string {
  return BUNDLED_MESSAGES[id] !== undefined && BUNDLED_MESSAGES[id] === stored ? t(id) : stored;
}

export function formLabel(t: Translate, formKey: string, stored: string): string {
  return said(t, `support:feedback.form.${formKey}.label`, stored);
}

export function fieldLabel(t: Translate, formKey: string, fieldKey: string, stored: string): string {
  return said(t, `support:feedback.form.${formKey}.field.${fieldKey}`, stored);
}

interface Localizable {
  key: string;
  label: string;
  fields: Array<Record<string, unknown>>;
}

/** A form with its name and its questions in the member's language. */
export function localizeForm<T extends Localizable>(t: Translate, form: T): T {
  return {
    ...form,
    label: formLabel(t, form.key, form.label),
    fields: form.fields.map((field) =>
      typeof field.key === "string" && typeof field.label === "string"
        ? { ...field, label: fieldLabel(t, form.key, field.key, field.label) }
        : field,
    ),
  };
}
