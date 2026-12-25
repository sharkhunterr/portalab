import { queryOptions, useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { useMyPermissions } from "../authz/useMyPermissions";

/** What the administrator opened of the apps: the apps themselves, the trailers behind the titles' pages. */
export const mediaAppsQuery = queryOptions({
  queryKey: ["media", "apps"],
  staleTime: 5 * 60_000,
  queryFn: async () => (await api.GET("/api/v1/media/apps")).data ?? { enabled: false, trailers: false },
});

/**
 * Issue 548: whether this member may open the Media Center's apps (the phone app ``/app``, the TV app ``/tv``),
 * in beta — they may watch, and the administrator has opened them (``media.apps.enabled``). ``undefined``
 * while it is asked.
 */
export function useMediaAppsOpen(): boolean | undefined {
  const permissions = useMyPermissions();
  const media = permissions.data?.permissions?.includes("media.read") ?? false;
  const query = useQuery({ ...mediaAppsQuery, enabled: media });
  if (permissions.isPending) return undefined;
  if (!media) return false;
  return query.isPending ? undefined : query.data?.enabled === true;
}
