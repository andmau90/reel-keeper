import type { ComponentPropsWithRef } from 'react';
import '../controls.css';
import './TextArea.css';

interface TextAreaProps extends ComponentPropsWithRef<'textarea'> {
  invalid?: boolean;
}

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
