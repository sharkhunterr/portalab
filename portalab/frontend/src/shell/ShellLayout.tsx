import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { AssistantFab } from "../features/ai/panel/AssistantFab";
import { useAiAssistant } from "../features/ai/panel/useAiAssistant";
import { ProofDialog } from "../features/auth/ProofDialog";
import { useLogout, useMe } from "../features/auth/useAuth";
import { ScreenGuard } from "../features/household/ScreenGuard";
import { NotificationPanel } from "../features/notifications/bell/NotificationPanel";
import { useNotificationSummary } from "../features/notifications/bell/NotificationSlot";
import { ToastRegion } from "../features/notifications/toasts/ToastRegion";
import { Tour } from "../features/onboarding/Tour";
import { WelcomeFlow } from "../features/onboarding/WelcomeFlow";
import { TermsViewer } from "../features/terms/TermsViewer";
import { useHelpSlot } from "../features/wiki/useHelpSlot";
import { AppShell } from "./AppShell";
import { ShellSlotsProvider } from "./slots/providers";

// the assistant's window loads when first opened (its answers' Markdown, sources and steps are not what a
// first visit needs: issue 404's budget), then stays mounted so a conversation outlives closing it
const AiPanel = lazy(() => import("../features/ai/panel/AiPanel").then((m) => ({ default: m.AiPanel })));

/** The shell as the router's root element, fed by the signed-in account and the slot providers. */
export function ShellLayout() {
  const me = useMe();
  const logout = useLogout();
  // 032: a household member chosen in another tab — this tab (an administration page, say) becomes its,
  // from the home page: nothing of the previous member's page stays
  const account = useRef<string | null>(null);
  const current = me.data?.id ?? null;
  useEffect(() => {
    if (!current) return;
    if (account.current && account.current !== current) globalThis.location?.assign("/");
    account.current = current;
  }, [current]);
  const bell = useNotificationSummary(); // 010 bell — 027: opens the panel
  const notifications = bell.summary;
  const help = useHelpSlot(); // 011 contextual help
  const assistant = useAiAssistant(); // 018 assistant
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (assistant.panel.open) setOpened(true);
  }, [assistant.panel.open]);
  const slots = useMemo(
    () => ({ notifications, help, ai: assistant.slot }),
    [notifications, help, assistant.slot],
  );
  return (
    <ShellSlotsProvider value={slots}>
      <AppShell userName={me.data?.display_name ?? me.data?.login ?? ""} onSignOut={() => logout.mutate()} />
      <ToastRegion />
      <NotificationPanel open={bell.open} onOpenChange={bell.setOpen} />
      {opened || assistant.panel.open ? (
        <Suspense fallback={null}>
          <AiPanel {...assistant.panel} />
        </Suspense>
      ) : null}
      <AssistantFab hidden={assistant.panel.open} />
      <TermsViewer />
      <ProofDialog />
      <WelcomeFlow />
      <Tour />
      <ScreenGuard profile={Boolean(me.data?.profile_of)} />
    </ShellSlotsProvider>
  );
}
