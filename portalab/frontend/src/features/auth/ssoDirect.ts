/**
 * Issue 541: the direct single sign-on — the sign-in page goes straight to the provider (behind a
 * forward-auth proxy, already signed in there: back at once, signed in here). Not after signing out in this
 * tab (it would sign in again at once), not back from a failed sign-on (it would loop), not at
 * ``?local=1`` (the local password, e.g. when the provider is down).
 */
const SIGNED_OUT = "portalab.signedOut";

export function markSignedOut(): void {
  try {
    globalThis.sessionStorage?.setItem(SIGNED_OUT, "1");
  } catch {
    // no storage (private window, blocked): the next sign-in page may go to the provider again
  }
}

export function clearSignedOut(): void {
  try {
    globalThis.sessionStorage?.removeItem(SIGNED_OUT);
  } catch {
    // nothing kept
  }
}

export function signedOutHere(): boolean {
  try {
    return globalThis.sessionStorage?.getItem(SIGNED_OUT) === "1";
  } catch {
    return false;
  }
}

/** Whether this sign-in page goes straight to the provider. */
export function goesDirect(search: string): boolean {
  const params = new URLSearchParams(search);
  return !params.has("local") && !params.has("sso") && !signedOutHere();
}
