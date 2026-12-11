import type { ComponentPropsWithRef, ReactNode } from 'react';
import './Checkbox.css';

interface CheckboxProps extends Omit<
  ComponentPropsWithRef<'input'>,
  'type' | 'children'
> {
  label: ReactNode;
}

export const Checkbox = ({
  label,
  className = '',
  ...props
}: CheckboxProps) => (
  <label className={`ds-checkbox ${className}`.trim()}>
    <input {...props} type="checkbox" />
    <span>{label}</span>
  </label>
);
