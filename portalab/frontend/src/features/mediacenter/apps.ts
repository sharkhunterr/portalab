import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { useMyPermissions } from "../authz/useMyPermissions";

/**
 * Issue 548: whether this member may open the Media Center's apps (the phone app ``/app``, the TV app ``/tv``),
 * in beta — they may watch, and the administrator has opened them (``media.apps.enabled``). ``undefined``
 * while it is asked.
 */
export function useMediaAppsOpen(): boolean | undefined {
  const permissions = useMyPermissions();
  const media = permissions.data?.permissions?.includes("media.read") ?? false;
  const query = useQuery({
    queryKey: ["media", "apps"],
    staleTime: 5 * 60_000,
    enabled: media,
    queryFn: async () => (await api.GET("/api/v1/media/apps")).data?.enabled === true,
  });
  if (permissions.isPending) return undefined;
  if (!media) return false;
  return query.isPending ? undefined : query.data === true;
}
