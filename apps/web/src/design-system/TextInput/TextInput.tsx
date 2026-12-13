import type { ComponentPropsWithRef } from 'react';
import '../controls.css';

interface TextInputProps extends ComponentPropsWithRef<'input'> {
  /** Sets `aria-invalid`. */
  invalid?: boolean;
}

/** Styled native input; `type` defaults to `text`. */
export const TextInput = ({
  invalid,
  className = '',
  type = 'text',
  ...props
}: TextInputProps) => (
  <input
    {...props}
    type={type}
    aria-invalid={invalid || props['aria-invalid']}
    className={`ds-input ${className}`.trim()}
  />
);
