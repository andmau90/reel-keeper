import type { ComponentPropsWithRef } from 'react';
import '../controls.css';
import './Select.css';

interface SelectProps extends ComponentPropsWithRef<'select'> {
  invalid?: boolean;
}

export const Select = ({ invalid, className = '', ...props }: SelectProps) => (
  <select
    {...props}
    aria-invalid={invalid || props['aria-invalid']}
    className={`ds-input ds-select ${className}`.trim()}
  />
);
