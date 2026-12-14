import type { MouseEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { appPath } from "./links";

/**
 * A portal page shown inside the app (issue 548, 620): a link it holds opens the app's own screen when there is
 * one (the member stays in the app), else the portal's page as before.
 */
export function useStayInside(): (event: MouseEvent<HTMLElement>) => void {
  const navigate = useNavigate();
  const location = useLocation();
  return (event) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
    const href = link?.getAttribute("href");
    if (!link || !href || link.target === "_blank" || event.defaultPrevented) return;
    const inside = appPath(href);
    if (!inside || inside === location.pathname + location.search) return;
    event.preventDefault();
    navigate(inside, { viewTransition: true });
  };
}
