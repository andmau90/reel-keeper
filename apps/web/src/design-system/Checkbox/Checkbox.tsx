import type { ComponentPropsWithRef, ReactNode } from 'react';
import './Checkbox.css';

interface CheckboxProps extends Omit<
  ComponentPropsWithRef<'input'>,
  'type' | 'children'
> {
  label: ReactNode;
}

/** Checkbox wrapped in its own label, so the `label` text is its accessible name. */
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
