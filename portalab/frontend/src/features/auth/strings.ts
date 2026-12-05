import { useStrings } from "../../i18n/hooks/useStrings";

/**
 * Auth screen strings (spec 002 T049). Externalized so the i18n module (spec 026) can replace this English
 * catalog with localized ones without touching the components.
 */
export const authStrings = {
  loginTitle: "Sign in",
  tagline: "Your services, your community, your progress — in one place.",
  loginField: "Login",
  passwordField: "Password",
  signIn: "Sign in",
  signingIn: "Signing in…",
  signOut: "Sign out",
  invalidCredentials: "The login or password is incorrect.",
  throttled: (seconds: number) => `Too many attempts. Try again in ${seconds} seconds.`,
  accountUnavailable: "This account cannot sign in right now.",
  pendingDeletion: (until: string) =>
    `This account is scheduled for deletion. You can still cancel until ${until}.`,
  cancelDeletion: "Cancel the deletion",
  deletionCancelled: "The deletion was cancelled. You can sign in again.",
  unavailable: "Sign-in is temporarily unavailable. Try again later.",
  // 027: the single sign-on (OIDC — Authentik)
  ssoSignIn: (provider: string) => `Sign in with ${provider}`,
  ssoOr: "or with your portal password",
  ssoFailed: "The single sign-on did not succeed. Try again, or sign in with your password.",
  ssoUnavailable: "This account cannot sign in right now.",
  // issue 543: the provider cannot be reached or is not set up at its address
  ssoProvider:
    "The single sign-on is not working right now. Sign in with your password; the administrator will find the reason in the log.",
  ssoRedirecting: (provider: string) => `Signing in with ${provider}…`,
  ssoSignedOut: "You are signed out.",
  // issue 408: the second factor
  mfaTitle: "Two-step verification",
  mfaHint: "Enter the 6-digit code shown by your authenticator app, or one of your recovery codes.",
  mfaField: "Code",
  mfaSubmit: "Verify",
  mfaWrong: "This code is not right. Check your phone's time and try again.",
  mfaExpired: "The sign-in waited too long. Enter your password again.",
  mfaBack: "Back to the password",
  termsLink: "Terms of use", // issue 157: only when the administrators offer them on the sign-in page
  close: "Close",
  verifyTitle: "Activate your account",
  tokenField: "Activation code",
  newPasswordField: "Choose a password",
  newPasswordHint: "At least 12 characters.",
  activate: "Activate",
  activated: "Your account is active. You can sign in now.",
  invalidToken: "This activation code is invalid or has expired. Ask the administrator for a new one.",
  accountTitle: "My account",
  profileTitle: "Profile",
  displayNameField: "Display name",
  bioField: "About me",
  visibilityField: "Who can see “About me”",
  visibility: {
    public: "Everyone",
    community: "Portal members",
    leaderboard: "Leaderboards only",
    private: "Only me",
  },
  save: "Save",
  saved: "Saved.",
  displayNameTaken: "This display name is already in use. Choose another one.",
  avatarTitle: "Avatar",
  avatarField: "Choose an image (PNG, JPEG, WebP or GIF, up to 2 MiB)",
  avatarRemove: "Remove the avatar",
  avatarInvalid: "This image cannot be used.",
  exportTitle: "My data",
  exportRequest: "Request a copy of my data",
  exportStatus: (status: string) => `Export status: ${status}`,
  exportDownload: "Download my data",
  deletionTitle: "Delete my account",
  deletionWarning:
    "Your account will be deleted after a grace period. You can cancel during that period by signing in again.",
  deletionConfirmPassword: "Confirm with your password",
  deletionRequest: "Delete my account",
  deletionRequested: (until: string) => `Deletion scheduled. You can cancel until ${until}.`,
  soleAdmin: "The Admin account cannot be deleted. Transfer the Admin role first.",
  genericError: "Something went wrong. Try again.",
} as const;

/** Issue 201: the sign-in, activation and account texts in the member's language (``account:auth.*``). */
export function useAuthStrings() {
  return useStrings(authStrings, "account:auth", {
    throttled: ["seconds"],
    pendingDeletion: ["until"],
    ssoSignIn: ["provider"],
    ssoRedirecting: ["provider"],
    exportStatus: ["status"],
    deletionRequested: ["until"],
  });
}

export type VisibilityPreference = keyof typeof authStrings.visibility;
