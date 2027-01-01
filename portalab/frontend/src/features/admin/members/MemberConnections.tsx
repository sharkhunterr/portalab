import { useState } from "react";
import { AdminEmpty, AdminSection } from "../../../design-system/admin/AdminKit";
import { Icon } from "../../../design-system/components/Icon";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useT } from "../../../i18n/hooks/useT";
import { useMemberConnections } from "../../media/connections/api";
import { DeviceList } from "../../media/connections/Devices";
import { PlacesMap } from "../../media/connections/PlacesMap";
import { type Notice, NoticeContext } from "../board/parts";
import { WatchLine } from "../board/Watch";
import "../board/board.css";
import "../../media/connections/connections.css";

const levelOf = (score: number) => (score >= 80 ? "high" : score >= 50 ? "medium" : "low");

/** Issue 682 — one member's connections, for the administrators: what Tracearr makes of them, what is unusual,
 * their devices and where they watch from. Shown to a media manager only (nothing otherwise). */
export function MemberConnections({ userId }: { userId: string }) {
  const t = useT();
  const query = useMemberConnections(userId);
  const [notice, setNotice] = useState<Notice | null>(null);
  const data = query.data;
  if (query.isPending) return <FunctionalState state="loading" />;
  if (!data) return null;
  return (
    <NoticeContext value={setNotice}>
      {data.trust ? (
        <AdminSection
          title={t("admin:memberCard.trust")}
          icon="shield"
          description={t("admin:memberCard.trustHint")}
        >
          <div className="trust">
            <p className="trust__score">
              <strong>{data.trust.score}</strong>
              <span>/ 100 · {t("admin:memberCard.trustAlerts", { count: data.trust.alerts })}</span>
            </p>
            <div className="trust__bar" data-level={levelOf(data.trust.score)} aria-hidden="true">
              <span style={{ inlineSize: `${data.trust.score}%` }} />
            </div>
          </div>
        </AdminSection>
      ) : null}
      {data.alerts.length ? (
        <AdminSection title={t("admin:board.watch.title")} icon="alert" flush>
          <ul className="watch board__flush">
            {data.alerts.map((item) => (
              <WatchLine key={item.key} item={item} named={false} />
            ))}
          </ul>
        </AdminSection>
      ) : null}
      <p role="status" className="visually-hidden">
        {notice?.text}
      </p>
      <AdminSection title={t("admin:memberCard.devices")} icon="smartphone">
        {data.devices.length ? (
          <DeviceList devices={data.devices}>
            {(device) =>
              device.verdict ? (
                <span className="devices__ask">
                  <Icon name={device.verdict === "mine" ? "check" : "alert"} size={14} />
                  {t(`admin:memberCard.device.${device.verdict}`)}
                </span>
              ) : null
            }
          </DeviceList>
        ) : (
          <AdminEmpty icon="smartphone" title={t("admin:memberCard.devicesNone")} />
        )}
      </AdminSection>
      <AdminSection
        title={t("admin:memberCard.places")}
        icon="globe"
        description={t("media:connections.map.hint")}
      >
        <PlacesMap data={data.map} label={t("admin:memberCard.places")} />
      </AdminSection>
    </NoticeContext>
  );
}
