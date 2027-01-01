import { useLocaleContext } from "../provider/I18nProvider";

/** « 19.5 TB » — bytes in the largest fitting unit. */
export function useBytes() {
  const { locale } = useLocaleContext();
  return (bytes: number | null | undefined, digits = 1): string => {
    if (bytes === null || bytes === undefined) return "—";
    const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte", "petabyte"];
    let value = bytes;
    let index = 0;
    while (value >= 1000 && index < units.length - 1) {
      value /= 1000;
      index += 1;
    }
    return new Intl.NumberFormat(locale, {
      style: "unit",
      unit: units[index],
      unitDisplay: "short",
      maximumFractionDigits: value >= 100 ? 0 : digits,
    }).format(value);
  };
}
