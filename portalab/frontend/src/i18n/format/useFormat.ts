import { useLocaleContext } from "../provider/I18nProvider";

/**
 * ``useFormat()`` (spec 026 T021): dates, times, numbers, percentages, relative times through ``Intl`` for
 * the user's *locale* and time zone, honouring the hour-cycle preference. Representation only.
 */
export function useFormat() {
  const ctx = useLocaleContext();
  const hour12 = ctx.hour_cycle === null ? undefined : ctx.hour_cycle === "h12";
  return {
    date: (value: Date | string, style: "short" | "medium" | "long" = "medium") =>
      new Intl.DateTimeFormat(ctx.locale, { dateStyle: style, timeZone: ctx.time_zone }).format(
        new Date(value),
      ),
    /** issue 666: « 1 janv. » — a date of the coming months, where a year would only take room */
    near: (value: Date | string) =>
      new Intl.DateTimeFormat(ctx.locale, {
        ...(Math.abs(new Date(value).getTime() - Date.now()) < 300 * 86_400_000
          ? { day: "numeric", month: "short" }
          : { dateStyle: "medium" }),
        timeZone: ctx.time_zone,
      }).format(new Date(value)),
    /** 027: a calendar leaf — the day and the short month apart (``{ day: "5", month: "oct." }``). */
    dayMonth: (value: Date | string) => {
      const parts = new Intl.DateTimeFormat(ctx.locale, {
        day: "numeric",
        month: "short",
        timeZone: ctx.time_zone,
      }).formatToParts(new Date(value));
      return {
        day: parts.find((p) => p.type === "day")?.value ?? "",
        month: parts.find((p) => p.type === "month")?.value ?? "",
      };
    },
    /** a day of the week in a letter or a short word (« L », « lun. »), for a strip of days */
    weekday: (value: Date | string, style: "narrow" | "short" = "narrow") =>
      new Intl.DateTimeFormat(ctx.locale, { weekday: style, timeZone: ctx.time_zone }).format(
        new Date(value),
      ),
    /** issue 672: a country by its name (« GB » → « Royaume-Uni »); one told by its name is left as it is */
    country: (code: string) => {
      if (!/^[A-Z]{2}$/.test(code)) return code;
      return new Intl.DisplayNames(ctx.locale, { type: "region" }).of(code) ?? code;
    },
    /** issue 679: a language by its code (« fre » → « français »), in the interface's language */
    language: (code: string) => new Intl.DisplayNames(ctx.language, { type: "language" }).of(code) ?? code,
    time: (value: Date | string) =>
      new Intl.DateTimeFormat(ctx.locale, {
        hour: "numeric",
        minute: "2-digit",
        timeZone: ctx.time_zone,
        ...(hour12 === undefined ? {} : { hour12 }),
      }).format(new Date(value)),
    dateTime: (value: Date | string) =>
      new Intl.DateTimeFormat(ctx.locale, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: ctx.time_zone,
        ...(hour12 === undefined ? {} : { hour12 }),
      }).format(new Date(value)),
    number: (value: number) => new Intl.NumberFormat(ctx.locale).format(value),
    /** a short count of hours, for a chart's axis (« 1,5 h », « 1.5h ») */
    hours: (value: number) =>
      new Intl.NumberFormat(ctx.locale, {
        style: "unit",
        unit: "hour",
        unitDisplay: "narrow",
        maximumFractionDigits: 1,
      }).format(value),
    /** 027: « 956.5K » — a large figure in a small place (dashboard chips) */
    compact: (value: number) =>
      new Intl.NumberFormat(ctx.locale, { notation: "compact", maximumFractionDigits: 1 }).format(value),
    /** « close and reward », « clore et récompenser » — words joined in the interface's language (not the
     * region's: the words around them are in that language) */
    list: (items: string[]) => new Intl.ListFormat(ctx.language, { type: "conjunction" }).format(items),
    percent: (ratio: number) => new Intl.NumberFormat(ctx.locale, { style: "percent" }).format(ratio),
    /** « 2 hours ago » — words too, so in the interface's language (an English page in France never reads
     * « il y a 2 heures », issue 456) */
    relative: (seconds: number) => {
      const rtf = new Intl.RelativeTimeFormat(ctx.language, { numeric: "auto" });
      const abs = Math.abs(seconds);
      if (abs < 60) return rtf.format(Math.round(seconds), "second");
      if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute");
      if (abs < 86400) return rtf.format(Math.round(seconds / 3600), "hour");
      return rtf.format(Math.round(seconds / 86400), "day");
    },
  };
}
