import type { ComponentPropsWithRef } from 'react';
import '../controls.css';
import './Select.css';

interface SelectProps extends ComponentPropsWithRef<'select'> {
  /** Sets `aria-invalid`. */
  invalid?: boolean;
}

/** Styled native select. */
export const Select = ({ invalid, className = '', ...props }: SelectProps) => (
  <select
    {...props}
    aria-invalid={invalid || props['aria-invalid']}
    className={`ds-input ds-select ${className}`.trim()}
  />
);
