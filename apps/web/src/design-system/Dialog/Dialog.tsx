import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import './Dialog.css';

interface DialogProps {
  title: string;
  /** Visible content; its text is the dialog's accessible description. */
  children: ReactNode;
  /** Action buttons; the first one receives focus when the dialog opens. */
  actions: ReactNode;
  size?: 'md' | 'wide';
  onCancel: () => void;
}

/**
 * Generic modal built on a native `<dialog>`. Escape calls `onCancel`; the
 * dialog never closes itself. Focus is restored to the previous element on unmount.
 */
export const Dialog = ({
  title,
  children,
  actions,
  size = 'md',
  onCancel,
}: DialogProps) => {
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('.ds-dialog__actions button')?.focus();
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
      className={`ds-dialog ds-dialog--${size}`}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 id={titleId} className="ds-dialog__title">
        {title}
      </h2>
      <div id={bodyId} className="ds-dialog__body">
        {children}
      </div>
      <div className="ds-dialog__actions">{actions}</div>
    </dialog>
  );
};
