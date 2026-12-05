import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { AmbientLayer } from "../../design-system/themes/AmbientLayer";
import {
  type ExternalElement,
  installElements,
  preloadFiles,
  uninstallScope,
} from "../../design-system/visuals/registry";

/**
 * Issue 545: the sign-in page's background — the administrator's choice (a wall of the library's posters by
 * default, a neutral background, or an animated background of the visual packs), or the one of the last
 * member who signed in on this browser when they chose their own (the browser remembers only its key).
 */
const REMEMBERED = "portalab.signInBackground";
const COLUMNS = 8;

export function rememberSignInBackground(look: string | null): void {
  try {
    if (look) window.localStorage.setItem(REMEMBERED, look);
    else window.localStorage.removeItem(REMEMBERED);
  } catch {
    // storage unavailable (private window): the administrator's background is shown
  }
}

function remembered(): string | null {
  try {
    const look = window.localStorage.getItem(REMEMBERED);
    return look && /^[a-z0-9][a-z0-9_.-]{0,63}$/.test(look) ? look : null;
  } catch {
    return null;
  }
}

interface Background {
  kind: "posters" | "neutral" | "look";
  look?: string | null;
  posters?: string[];
  element?: Record<string, unknown> | null;
  files?: Record<string, string>;
}

export function useSignInBackground() {
  const look = remembered();
  return useQuery({
    queryKey: ["auth", "sign-in-background", look],
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async (): Promise<Background> => {
      try {
        const { data } = await api.GET("/api/v1/auth/sign-in-background", {
          params: { query: look ? { look } : {} },
        });
        return (data as Background | undefined) ?? { kind: "neutral" };
      } catch {
        return { kind: "neutral" };
      }
    },
  });
}

export function SignInBackdrop() {
  const background = useSignInBackground();
  const data = background.data;
  if (!data) return <NeutralBackdrop />;
  if (data.kind === "posters" && data.posters?.length) return <PosterWall posters={data.posters} />;
  if (data.kind === "look" && data.look)
    return <LookBackdrop look={data.look} element={data.element ?? null} files={data.files ?? {}} />;
  return <NeutralBackdrop />;
}

/** An animated background of the visual packs (an ambience): its stylesheet or shader installed for this page
 * only (Portalab's own drawing needs none), then drawn by the ambient layer over the theme's surface. */
function LookBackdrop({
  look,
  element,
  files,
}: {
  look: string;
  element: Record<string, unknown> | null;
  files: Record<string, string>;
}) {
  const [ready, setReady] = useState(element === null);
  useEffect(() => {
    if (element === null) return;
    let live = true;
    preloadFiles(files);
    void installElements([element as unknown as ExternalElement], "signin").then(() => {
      if (live) setReady(true);
    });
    return () => {
      live = false;
      uninstallScope("signin");
    };
  }, [element, files]);
  return (
    <div className="signin-backdrop signin-backdrop--look" aria-hidden="true">
      {ready ? <AmbientLayer kind={look} /> : null}
    </div>
  );
}

/** The library's posters, in columns drifting up and down behind a veil (still when motion is reduced). */
function PosterWall({ posters }: { posters: string[] }) {
  const columns = Array.from({ length: COLUMNS }, (_, c) => posters.filter((_, i) => i % COLUMNS === c));
  return (
    <div className="signin-backdrop signin-backdrop--posters" aria-hidden="true">
      <div className="signin-wall">
        {columns.map((column, c) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: the columns are fixed, their order never changes
            key={c}
            className="signin-wall__column"
            data-reverse={c % 2 === 1 || undefined}
            style={{ "--duration": `${70 + ((c * 17) % 40)}s` } as React.CSSProperties}
          >
            {/* twice, for a seamless loop */}
            {[...column, ...column].map((src, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: each poster shows twice in its column
              <img key={`${src}-${i}`} src={src} alt="" loading="lazy" decoding="async" />
            ))}
          </div>
        ))}
      </div>
      <div className="signin-backdrop__veil" />
    </div>
  );
}

/** Without a media server (or while loading): soft lights of the theme's colours drifting slowly. */
function NeutralBackdrop() {
  return (
    <div className="signin-backdrop signin-backdrop--neutral" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

export interface SignInChoices {
  unlocked: boolean;
  perk?: { key?: string; price?: number; level?: number | null; rarity?: string } | null;
  portal: string;
  current: string;
  looks: { key: string; locked: boolean }[];
  in_shop?: number;
}

export function useSignInChoices(enabled = true) {
  return useQuery({
    queryKey: ["visuals", "sign-in-backgrounds"],
    enabled,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: async (): Promise<SignInChoices | null> => {
      const { data } = await api.GET("/api/v1/visuals/sign-in-backgrounds");
      return (data as SignInChoices | undefined) ?? null;
    },
  });
}

/** Signed in: this browser remembers the member's own sign-in background (or forgets the previous member's)
 * — the sign-in page shows it next time. */
export function RememberSignInBackground() {
  const choices = useSignInChoices();
  const data = choices.data;
  useEffect(() => {
    if (!choices.isSuccess) return;
    rememberSignInBackground(data?.unlocked && data.current !== data.portal ? data.current : null);
  }, [choices.isSuccess, data]);
  return null;
}
