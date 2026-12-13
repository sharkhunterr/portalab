import { useShellPreference } from "../../../shell/preferences";
import { useProgression } from "../../gamification/api";

/**
 * Issue 620: my level as the app tells it — round my face on « Me » and in the top bar, my coins beside — for a
 * member who plays (none when they chose not to). ``ratio``: how far into the level (0..1).
 */
export function useLevel() {
  const [play] = useShellPreference<string | null>("shell.onboarding.play", null);
  const progression = useProgression();
  const data = progression.data;
  if (play === "none" || typeof data?.level !== "number") return null;
  const span = data.next_level_at ? data.next_level_at - data.level_floor : 0;
  const ratio = span > 0 ? Math.min(1, Math.max(0, (data.xp - data.level_floor) / span)) : 0;
  return { ...data, ratio };
}

const RING = 2 * Math.PI * 47;

/** A ring of how far into my level, round my face (``className`` its place). */
export function LevelRing({ ratio, className }: { ratio: number; className: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={className}>
      <circle cx="50" cy="50" r="47" />
      <circle
        cx="50"
        cy="50"
        r="47"
        className={`${className}-fill`}
        strokeDasharray={RING}
        strokeDashoffset={RING * (1 - ratio)}
      />
    </svg>
  );
}
