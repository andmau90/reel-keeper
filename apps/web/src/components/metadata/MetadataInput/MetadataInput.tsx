import type { MetadataFormState } from '../types';
import { useId } from 'react';
import { FormField } from '../../../design-system/FormField/FormField';
import { TextInput } from '../../../design-system/TextInput/TextInput';
import { TextArea } from '../../../design-system/TextArea/TextArea';

interface MetadataInputProps {
  label: string;
  /** Form key this input edits; reported back through `onChange`. */
  field: keyof MetadataFormState;
  value: string;
  onChange: (field: keyof MetadataFormState, value: string) => void;
  /** Renders a textarea (full width) instead of a single-line input. */
  multiline?: boolean;
}

/** Labelled text input or textarea bound to one metadata form field. */
export const MetadataInput = ({
  label,
  field,
  value,
  onChange,
  multiline = false,
}: MetadataInputProps) => {
  const id = useId();
  return (
    <FormField
      label={label}
      htmlFor={id}
      className={multiline ? 'full-width' : ''}
    >
      {multiline ? (
        <TextArea
          id={id}
          onChange={(event) => onChange(field, event.target.value)}
          rows={field === 'plot' ? 4 : 3}
          value={value}
        />
      ) : (
        <TextInput
          id={id}
          onChange={(event) => onChange(field, event.target.value)}
          type="text"
          value={value}
        />
      )}
    </FormField>
  );
};
