import type { ComponentPropsWithRef } from 'react';
import '../controls.css';

interface TextInputProps extends ComponentPropsWithRef<'input'> {
  invalid?: boolean;
}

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
