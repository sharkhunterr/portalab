import { useState } from "react";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useDeviceAnswer, useMyDevices } from "../../media/connections/api";
import { atItsBest, deviceIcon, oftenConverted, useDeviceLine } from "../../media/connections/Devices";
import { Group, Item, Pill, Section, useGo } from "./kit";
import { BottomSheet } from "./ui";

/** Issue 682 — « My devices » in the app, among the linked accounts: what played with them, the new ones
 * first; a tap opens one on a sheet, to say whether it was me. */
export function MyDevices() {
  const t = useT();
  const format = useFormat();
  const line = useDeviceLine();
  const answer = useDeviceAnswer();
  const go = useGo();
  const [shown, setShown] = useState<string | null>(null);
  const devices = [...(useMyDevices().data ?? [])].sort((a, b) => Number(b.ask) - Number(a.ask));
  const open = devices.find((d) => d.key === shown);
  const close = () => {
    answer.reset();
    setShown(null);
  };
  const say = (verdict: "mine" | "not_mine") =>
    open ? answer.mutate({ device: open.key, verdict }, { onSuccess: close }) : undefined;
  if (!devices.length) return null;
  return (
    <Section title={t("media:connections.devices")}>
      <p className="mc-acc__lead">
        {t(`media:connections.devicesHint${devices.some((d) => d.watched) ? "" : "Alone"}`)}
      </p>
      <Group>
        {devices.map((device) => (
          <Item
            key={device.key}
            icon={deviceIcon(device)}
            title={device.name}
            subtitle={line(device)}
            meta={
              device.ask ? (
                <Pill tone="warning">{t("media:connections.device.new_short")}</Pill>
              ) : device.verdict === "not_mine" ? (
                <Pill tone="critical">{t("media:connections.device.told_short")}</Pill>
              ) : oftenConverted(device) ? (
                <Pill tone="warning">{t("media:connections.device.degraded")}</Pill>
              ) : atItsBest(device) ? (
                <Pill tone="success">{t("media:connections.device.best")}</Pill>
              ) : undefined
            }
            onClick={() => setShown(device.key)}
          />
        ))}
        <Item
          icon="globe"
          title={t("media:connections.map.title")}
          onClick={() => go("/app/me/stats?tab=playback&period=90d")}
        />
      </Group>
      {open ? (
        <BottomSheet label={open.name} title={open.name} onClose={close}>
          <p className="mc-muted">{line(open)}</p>
          {oftenConverted(open) ? (
            <p className="mc-muted">
              {t("media:connections.device.converted", { share: format.percent(open.converted ?? 0) })}
            </p>
          ) : null}
          {open.watched ? (
            <>
              {answer.isError ? <p role="alert">{t("media:connections.device.failed")}</p> : null}
              <button
                type="button"
                className="mc-button mc-button--primary mc-button--block"
                disabled={answer.isPending}
                onClick={() => say("mine")}
              >
                {t("media:connections.device.mine")}
              </button>
              <button
                type="button"
                className="mc-button mc-button--block"
                disabled={answer.isPending || open.verdict === "not_mine"}
                onClick={() => say("not_mine")}
              >
                {t("media:connections.device.not_mine")}
              </button>
            </>
          ) : null}
        </BottomSheet>
      ) : null}
    </Section>
  );
}
