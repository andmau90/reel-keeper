import { useEffect, useId, useRef } from 'react';
import { Button } from '../Button/Button';
import './ConfirmDialog.css';

interface ConfirmDialogProps {
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Modal yes/no confirmation (Italian copy) built on a native `<dialog>`.
 * Focus starts on "Annulla" and returns to the previous element on close;
 * Escape counts as cancel. Usually driven by {@link useConfirm}.
 */
export const ConfirmDialog = ({
  message,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) => {
  const titleId = useId();
  const messageId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    dialog.showModal();
    cancelRef.current?.focus();
    return () => {
      dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="ds-confirm-dialog"
      aria-labelledby={titleId}
      aria-describedby={messageId}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 id={titleId}>Conferma operazione</h2>
      <p id={messageId}>{message}</p>
      <div className="ds-confirm-dialog__actions">
        <Button ref={cancelRef} onClick={onCancel}>
          Annulla
        </Button>
        <Button variant="primary" onClick={onConfirm}>
          Conferma
        </Button>
      </div>
    </dialog>
  );
};
