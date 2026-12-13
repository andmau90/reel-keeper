import type { ComponentPropsWithRef } from 'react';
import { Spinner } from '../Spinner/Spinner';
import './Button.css';

interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'link';
  size?: 'sm' | 'md' | 'icon';
  /** Shows a spinner and disables the button while an action is pending. */
  isLoading?: boolean;
}

/** Button primitive; defaults to `type="button"` so it never submits forms by accident. */
export const Button = ({
  variant = 'secondary',
  size = 'md',
  isLoading = false,
  disabled,
  type = 'button',
  className = '',
  children,
  ...props
}: ButtonProps) => (
  <button
    {...props}
    type={type}
    disabled={disabled || isLoading}
    aria-busy={isLoading || undefined}
    className={`ds-button ds-button--${variant} ds-button--${size} ${className}`.trim()}
  >
    {isLoading && <Spinner />}
    {children}
  </button>
);
