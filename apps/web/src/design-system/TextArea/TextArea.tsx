import type { ComponentPropsWithRef } from 'react';
import '../controls.css';
import './TextArea.css';

interface TextAreaProps extends ComponentPropsWithRef<'textarea'> {
  /** Sets `aria-invalid`. */
  invalid?: boolean;
}

/** Styled native textarea. */
export const TextArea = ({
  invalid,
  className = '',
  ...props
}: TextAreaProps) => (
  <textarea
    {...props}
    aria-invalid={invalid || props['aria-invalid']}
    className={`ds-input ds-textarea ${className}`.trim()}
  />
);
