import type { ReactNode } from 'react';
import './FormField.css';

interface FormFieldProps {
  label: string;
  htmlFor: string;
  description?: string;
  error?: string;
  className?: string;
  children: ReactNode;
}

export const FormField = ({
  label,
  htmlFor,
  description,
  error,
  className = '',
  children,
}: FormFieldProps) => (
  <div className={`ds-field ${className}`.trim()}>
    <label htmlFor={htmlFor}>{label}</label>
    {children}
    {description && (
      <span className="ds-field-description" id={`${htmlFor}-description`}>
        {description}
      </span>
    )}
    {error && (
      <span className="ds-field-error" id={`${htmlFor}-error`} role="alert">
        {error}
      </span>
    )}
  </div>
);
