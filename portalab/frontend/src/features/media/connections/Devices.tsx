import type { ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { SettingsCard } from "../../account/SettingsKit";
import { type Device, useDeviceAnswer, useMyDevices } from "./api";
import "./connections.css";

const ICONS: Array<[RegExp, string]> = [
  [/ipad|tablet/i, "tablet"],
  [/tv|roku|shield|chromecast|tizen|webos|bravia|playstation|xbox|kodi/i, "tv"],
  [/ios|iphone|android|phone|pixel|galaxy/i, "smartphone"],
  [/chrome|firefox|safari|edge|opera|web/i, "globe"],
];
export const deviceIcon = (device: Device) =>
  ICONS.find(([pattern]) => pattern.test(`${device.platform ?? ""} ${device.name}`))?.[1] ?? "monitor";

const CONVERTED = 0.6;
const ENOUGH = 5;
/** Most of its plays, of a few at least, were converted by the server: worth a word. */
export const oftenConverted = (device: Device) =>
  device.converted !== null && device.converted >= CONVERTED && device.plays >= ENOUGH;

/** Nearly every play went out as the file is: nothing to do better. */
export const atItsBest = (device: Device) =>
  device.converted !== null && device.converted <= 0.1 && device.plays >= ENOUGH;

/** « Android · Lyon · 3 days ago · 42 plays » */
export function useDeviceLine() {
  const t = useT();
  const format = useFormat();
  return (device: Device) =>
    [
      device.platform && device.platform !== device.name ? device.platform : null,
      device.home ? t("media:connections.device.home") : (device.city ?? device.country),
      format.relative((Date.parse(device.last_at) - Date.now()) / 1000),
      device.title,
      t("media:insights.plays", { count: device.plays }),
    ]
      .filter(Boolean)
      .join(" · ");
}

/** Issue 682 — the devices that played with someone's accounts: what, when, from where, and how well. */
export function DeviceList({
  devices,
  children,
}: {
  devices: Device[];
  /** what can be said of each (the member's own list) */
  children?: (device: Device) => ReactNode;
}) {
  const t = useT();
  const format = useFormat();
  const line = useDeviceLine();
  return (
    <ul className="devices">
      {devices.map((device) => (
        <li key={device.key} data-ask={device.ask || undefined}>
          <span className="devices__icon" aria-hidden="true">
            <Icon name={deviceIcon(device)} size={18} />
          </span>
          <span className="devices__text">
            <strong>{device.name}</strong>
            <span>{line(device)}</span>
            {oftenConverted(device) ? (
              <span className="devices__tip">
                <Icon name="lightbulb" size={14} />
                {t("media:connections.device.converted", { share: format.percent(device.converted ?? 0) })}
              </span>
            ) : null}
          </span>
          {children?.(device)}
        </li>
      ))}
    </ul>
  );
}

/** « My devices », among the media accounts: each new one is asked about, the others can be denied too. */
export function MyDevicesCard() {
  const t = useT();
  const query = useMyDevices();
  const answer = useDeviceAnswer();
  const devices = [...(query.data ?? [])].sort((a, b) => Number(b.ask) - Number(a.ask));
  const say = (device: Device, verdict: "mine" | "not_mine") => (
    <Button
      variant={verdict === "mine" && device.ask ? "primary" : "ghost"}
      disabled={answer.isPending}
      onClick={() => answer.mutate({ device: device.key, verdict })}
      aria-label={`${t(`media:connections.device.${verdict}`)} : ${device.name}`}
    >
      {t(`media:connections.device.${verdict}`)}
    </Button>
  );
  if (query.isSuccess && !devices.length) return null;
  return (
    <SettingsCard
      icon="smartphone"
      title={t("media:connections.devices")}
      hint={t(`media:connections.devicesHint${devices.some((d) => d.watched) ? "" : "Alone"}`)}
    >
      {query.isPending ? <FunctionalState state="loading" /> : null}
      {query.isError ? <FunctionalState state="error" onRetry={() => query.refetch()} /> : null}
      {answer.isError ? <FunctionalState state="error" /> : null}
      <DeviceList devices={devices}>
        {(device) => (
          <span className="devices__answer">
            {device.ask ? <span className="devices__ask">{t("media:connections.device.new")}</span> : null}
            {device.verdict === "not_mine" ? (
              <span className="devices__ask">
                <Icon name="alert" size={14} />
                {t("media:connections.device.told")}
              </span>
            ) : null}
            {device.ask || device.verdict === "not_mine" ? say(device, "mine") : null}
            {device.verdict === "not_mine" || !device.watched ? null : say(device, "not_mine")}
          </span>
        )}
      </DeviceList>
      <Link to="/media/insights?tab=playback&period=90d" className="ds-button ds-button--ghost">
        <Icon name="globe" size={16} />
        {t("media:connections.map.title")}
      </Link>
    </SettingsCard>
  );
}
