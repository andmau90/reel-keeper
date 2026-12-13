import { MetadataInput } from '../MetadataInput/MetadataInput';
import type { MetadataFormState } from '../types';
import './MetadataFields.css';

interface MetadataFieldsProps {
  form: MetadataFormState;
  onChange: (field: keyof MetadataFormState, value: string) => void;
}

/** Form inputs in display order; `multiline` fields use a textarea. */
const fields: Array<{
  field: keyof MetadataFormState;
  label: string;
  multiline?: boolean;
}> = [
  { field: 'title', label: 'Titolo' },
  { field: 'originalTitle', label: 'Titolo originale' },
  { field: 'year', label: 'Anno' },
  { field: 'releaseDate', label: 'Data di uscita' },
  { field: 'runtime', label: 'Durata (minuti)' },
  { field: 'tagline', label: 'Tagline' },
  { field: 'plot', label: 'Trama', multiline: true },
  { field: 'genres', label: 'Generi (uno per riga)', multiline: true },
  { field: 'studios', label: 'Studi (uno per riga)', multiline: true },
  { field: 'directors', label: 'Registi (uno per riga)', multiline: true },
  {
    field: 'actors',
    label: 'Cast (Nome | Personaggio, uno per riga)',
    multiline: true,
  },
];

/** Grid of all editable metadata inputs. */
export const MetadataFields = ({ form, onChange }: MetadataFieldsProps) => (
  <div className="metadata-fields">
    {fields.map(({ field, label, multiline }) => (
      <MetadataInput
        key={field}
        field={field}
        label={label}
        value={form[field]}
        multiline={multiline}
        onChange={onChange}
      />
    ))}
  </div>
);
