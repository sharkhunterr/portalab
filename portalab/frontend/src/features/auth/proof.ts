/**
 * Issue 280: the sensitive actions (plugins, backups, services, outbound connections) answer
 * ``auth.confirm_required`` until the session's holder proves who they are again. The API client asks the
 * handler the shell installs (a dialog: the password, a code, or the single sign-on) and, once proven, sends
 * the very same request again — the member's click is not lost.
 */
type Handler = () => Promise<boolean>;

let handler: Handler | null = null;
let pending: Promise<boolean> | null = null;

/** Installed by the shell's dialog; returns the uninstaller. */
export function setProofHandler(next: Handler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

/** Whether the holder proved who they are (several requests at once share one dialog). */
export async function askProof(): Promise<boolean> {
  if (!handler) return false;
  if (!pending) {
    pending = handler().finally(() => {
      pending = null;
    });
  }
  return pending;
}

export const PROOF_REQUIRED = "auth.confirm_required";
