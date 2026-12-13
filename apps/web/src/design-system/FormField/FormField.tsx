import type { ReactNode } from 'react';
import './FormField.css';

interface FormFieldProps {
  label: string;
  /** ID of the wrapped control; also prefixes the description and error IDs. */
  htmlFor: string;
  /** Rendered with ID `${htmlFor}-description`; wire it via `aria-describedby`. */
  description?: string;
  /** Rendered as an alert with ID `${htmlFor}-error`; wire it via `aria-describedby`. */
  error?: string;
  className?: string;
  children: ReactNode;
}

/** Label, control, description and error layout. The control must reference the generated IDs itself. */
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
