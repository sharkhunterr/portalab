import { api } from "../../api/client";

/** One global setting saved by the games' administration (the wheel, the Advent calendar…). */
export async function saveSetting(key: string, value: unknown, reason: string) {
  await api.PUT("/api/v1/admin/config", {
    body: { changes: [{ key, value, scope: "global", scope_ref: "", unset: false }], reason } as never,
  });
}
