import { useMutation, useQuery } from "@tanstack/react-query";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { api } from "../../api/client";
import { useT } from "../../i18n/hooks/useT";
import { ApiError } from "../../state/regions";
import { FormMessage } from "./FormMessage";
import { passwordRuleMessage } from "./passwordRules";
import { authStrings, useAuthStrings } from "./strings";

/**
 * Issue 588: « Forgot password? » by e-mail — offered only when the administrators turned it on and the portal
 * can send e-mails. The request always gets the same answer (the server never says whether an account
 * matched); the e-mailed link opens {@link ResetPasswordForm} with its token after « # », which the browser
 * never sends to a server — the form takes it out of the address bar at once and posts it in the body.
 */
export const FORGOT_PATH = "/forgot-password";
export const RESET_PATH = "/reset-password";

/** Whether the sign-in page offers « Forgot password? ». */
export function usePasswordResetOffered() {
  return useQuery({
    queryKey: ["auth", "password-reset"],
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      try {
        const data = (await api.GET("/api/v1/auth/password-reset")).data as { enabled?: boolean } | undefined;
        return data?.enabled === true;
      } catch {
        return false;
      }
    },
  });
}

/** The sign-in form's link, only when the feature is on. */
export function ForgotPasswordLink() {
  const t = useAuthStrings();
  const offered = usePasswordResetOffered();
  if (!offered.data) return null;
  return (
    <p className="auth-forgot">
      <a className="auth-terms__link" href={FORGOT_PATH}>
        {t.forgotLink}
      </a>
    </p>
  );
}

function throttledMessage(error: ApiError, t: typeof authStrings): string {
  return t.throttled(Number(error.extensions.retry_after_seconds ?? 60));
}

/** What a refused request says — never anything about the account. */
export function forgotErrorMessage(error: unknown, t = authStrings): string {
  if (error instanceof ApiError) {
    if (error.code === "auth.throttled") return throttledMessage(error, t);
    if (error.code === "auth.password_reset_unavailable") return t.forgotUnavailable;
  }
  return t.genericError;
}

export function ForgotPasswordForm() {
  const t = useAuthStrings();
  const id = useId();
  const [identifier, setIdentifier] = useState("");
  const messageRef = useRef<HTMLParagraphElement>(null);
  const mutation = useMutation({
    mutationFn: async (value: string) => {
      await api.POST("/api/v1/auth/password-reset", { body: { identifier: value } });
    },
  });

  useEffect(() => {
    if (mutation.isError || mutation.isSuccess) messageRef.current?.focus();
  }, [mutation.isError, mutation.isSuccess]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (identifier.trim()) mutation.mutate(identifier.trim());
  }

  return (
    <form onSubmit={submit} aria-labelledby={`${id}-title`} className="auth-form" noValidate>
      <h1 id={`${id}-title`}>{t.forgotTitle}</h1>
      <p id={`${id}-hint`} className="field-hint">
        {t.forgotHint}
      </p>
      {mutation.isError ? (
        <FormMessage ref={messageRef} kind="error">
          {forgotErrorMessage(mutation.error, t)}
        </FormMessage>
      ) : null}
      {mutation.isSuccess ? (
        <FormMessage ref={messageRef} kind="success">
          {t.forgotSent}
        </FormMessage>
      ) : (
        <>
          <label htmlFor={id}>{t.forgotField}</label>
          <input
            id={id}
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={320}
            required
            aria-describedby={`${id}-hint`}
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
          />
          <button
            type="submit"
            disabled={mutation.isPending || !identifier.trim()}
            aria-busy={mutation.isPending}
          >
            {t.forgotSubmit}
          </button>
        </>
      )}
      <p className="field-hint">{t.forgotNotFor}</p>
      <p className="auth-terms">
        <a className="auth-terms__link" href="/">
          {t.backToSignIn}
        </a>
      </p>
    </form>
  );
}

/** The token of the e-mailed link — after « # » only (never in the query: a server would log it). */
export function resetToken(location: { hash?: string } | undefined): string {
  return new URLSearchParams((location?.hash ?? "").slice(1)).get("token") ?? "";
}

export function ResetPasswordForm({ initialToken = "" }: { initialToken?: string }) {
  const t = useAuthStrings();
  const translate = useT();
  const id = useId();
  const [token] = useState(initialToken);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [mismatch, setMismatch] = useState(false);
  const messageRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // held by the form — out of the address bar and the history at once
    if (globalThis.location?.pathname === RESET_PATH && globalThis.location.hash)
      globalThis.history?.replaceState(null, "", RESET_PATH);
  }, []);
  const mutation = useMutation({
    mutationFn: async () => {
      await api.POST("/api/v1/auth/password-reset/confirm", { body: { token, password } });
    },
  });
  const invalid = mutation.error instanceof ApiError && mutation.error.code === "auth.invalid_token";

  useEffect(() => {
    if (mutation.isError || mutation.isSuccess || mismatch) messageRef.current?.focus();
  }, [mutation.isError, mutation.isSuccess, mismatch]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (password !== again) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    mutation.mutate();
  }

  function errorText(): string {
    const error = mutation.error;
    if (invalid) return t.resetInvalid;
    if (error instanceof ApiError && error.code === "auth.throttled") return throttledMessage(error, t);
    return (
      passwordRuleMessage(error, translate) ??
      (error instanceof ApiError && error.status === 422 ? error.message : t.genericError)
    );
  }

  const askAgain = (
    <p className="auth-terms">
      <a className="auth-terms__link" href={FORGOT_PATH}>
        {t.resetAgain}
      </a>
    </p>
  );
  if (!token) {
    return (
      <div className="auth-form">
        <h1>{t.resetTitle}</h1>
        <FormMessage kind="error">{t.resetMissing}</FormMessage>
        {askAgain}
      </div>
    );
  }
  if (mutation.isSuccess) {
    return (
      <div className="auth-form">
        <h1>{t.resetTitle}</h1>
        <FormMessage ref={messageRef} kind="success">
          {t.resetDone}
        </FormMessage>
        <p className="auth-terms">
          <a className="auth-terms__link" href="/">
            {t.backToSignIn}
          </a>
        </p>
      </div>
    );
  }
  return (
    <form onSubmit={submit} aria-labelledby={`${id}-title`} className="auth-form" noValidate>
      <h1 id={`${id}-title`}>{t.resetTitle}</h1>
      {mismatch ? (
        <FormMessage ref={messageRef} kind="error">
          {t.resetMismatch}
        </FormMessage>
      ) : mutation.isError ? (
        <FormMessage ref={messageRef} kind="error">
          {errorText()}
        </FormMessage>
      ) : null}
      <label htmlFor={`${id}-new`}>{t.resetField}</label>
      <input
        id={`${id}-new`}
        name="new-password"
        type="password"
        autoComplete="new-password"
        aria-describedby={`${id}-hint`}
        required
        maxLength={1024}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <p id={`${id}-hint`} className="field-hint">
        {t.newPasswordHint}
      </p>
      <label htmlFor={`${id}-again`}>{t.resetConfirmField}</label>
      <input
        id={`${id}-again`}
        name="confirm-password"
        type="password"
        autoComplete="new-password"
        required
        maxLength={1024}
        value={again}
        onChange={(event) => setAgain(event.target.value)}
      />
      <button
        type="submit"
        disabled={mutation.isPending || invalid || !password || !again}
        aria-busy={mutation.isPending}
      >
        {t.resetSubmit}
      </button>
      {invalid ? askAgain : null}
    </form>
  );
}
