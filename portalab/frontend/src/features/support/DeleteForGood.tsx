import { useState } from "react";
import { Button } from "../../design-system/components/Button";
import { Icon } from "../../design-system/components/Icon";
import { Dialog, DialogActions } from "../../design-system/components/Overlays";
import { useT } from "../../i18n/hooks/useT";

/**
 * A ticket or a feedback deleted for good (administrators): one button, a dialog that says what goes with
 * it, the deletion once confirmed. ``what``: the item's name for screen readers.
 */
export function DeleteForGood({
  title,
  description,
  what,
  run,
  onDone,
  compact = false,
}: {
  title: string;
  description: string;
  what: string;
  run: () => Promise<unknown>;
  onDone: () => void;
  compact?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const confirm = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await run();
      setOpen(false);
      onDone();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setFailed(false);
      }}
      title={title}
      description={description}
      closeLabel={t("support:admin.close")}
      trigger={
        compact ? (
          <button type="button" className="feedback-chip" data-tone="danger">
            <Icon name="trash" size={14} />
            {t("support:delete.action")}
            <span className="visually-hidden">: {what}</span>
          </button>
        ) : (
          <Button variant="ghost">
            <Icon name="trash" size={16} />
            {t("support:delete.action")}
            <span className="visually-hidden">: {what}</span>
          </Button>
        )
      }
    >
      {failed ? (
        <p role="alert" className="ds-field__error">
          {t("support:delete.failed")}
        </p>
      ) : null}
      <DialogActions>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          {t("support:reward.cancel")}
        </Button>
        <Button variant="danger" disabled={busy} onClick={confirm}>
          {t("support:delete.confirm")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
