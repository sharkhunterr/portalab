import { Icon } from "./Icon";
import "./thinking.css";

/** One step of an assistant's work, as it is told (issue 647): « Chargement du modèle », « Recherche… ». */
export interface ThinkingStep {
  id: string;
  label: string;
}

/** The assistant thinking: a small orb of colours turning (still when motion is reduced). */
export function ThinkingOrb({ size = 16 }: { size?: number }) {
  return (
    <span className="ds-thinking-orb" style={{ inlineSize: size, blockSize: size }} aria-hidden="true" />
  );
}

/**
 * Issue 647: where an assistant's answer is — the steps done (ticked), the one under way (the orb, its words
 * shimmering). ``compact`` keeps only the one under way (the answer is already being written below).
 * Read out politely as each step begins.
 */
export function ThinkingSteps({
  steps,
  compact = false,
  className,
}: {
  steps: ThinkingStep[];
  compact?: boolean;
  className?: string;
}) {
  if (!steps.length) return null;
  const current = steps.length - 1;
  const shown = compact ? steps.slice(current) : steps;
  return (
    <ol className={["ds-thinking", className].filter(Boolean).join(" ")} role="status" aria-live="polite">
      {shown.map((step) => {
        const active = step === steps[current];
        return (
          <li key={step.id} className="ds-thinking__step" data-state={active ? "active" : "done"}>
            {active ? <ThinkingOrb /> : <Icon name="check" size={14} />}
            <span className={active ? "ds-thinking__label" : undefined}>{step.label}</span>
          </li>
        );
      })}
    </ol>
  );
}
