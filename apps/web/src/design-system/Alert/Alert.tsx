import type { HTMLAttributes } from 'react';
import { Button } from '../Button/Button';
import './Alert.css';

interface AlertProps extends HTMLAttributes<HTMLDivElement> {
  tone?: 'danger' | 'success' | 'info' | 'warning';
  /** Shows a dismiss button when provided. */
  onDismiss?: () => void;
  /** Accessible name of the dismiss button. */
  dismissLabel?: string;
}

/**
 * Inline message banner. The default role is `alert` for the `danger` tone and
 * `status` otherwise.
 */
export const Alert = ({
  tone = 'info',
  onDismiss,
  dismissLabel = 'Chiudi avviso',
  className = '',
  children,
  role,
  ...props
}: AlertProps) => (
  <div
    {...props}
    role={role ?? (tone === 'danger' ? 'alert' : 'status')}
    className={`ds-alert ds-alert--${tone} ${className}`.trim()}
  >
    <div className="ds-alert-content">{children}</div>
    {onDismiss && (
      <Button
        variant="ghost"
        size="icon"
        aria-label={dismissLabel}
        onClick={onDismiss}
      >
        <span aria-hidden="true">×</span>
      </Button>
    )}
  </div>
);
