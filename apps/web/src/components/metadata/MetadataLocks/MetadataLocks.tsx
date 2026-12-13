import type { KodiNfoField } from '@reelkeeper/shared';
import { Checkbox } from '../../../design-system/Checkbox/Checkbox';
import './MetadataLocks.css';

interface MetadataLocksProps {
  /** Fields currently protected from being overwritten by future updates. */
  lockedFields: KodiNfoField[];
  onToggle: (field: KodiNfoField, checked: boolean) => void;
}

/** Lockable fields; includes `rating`, which has no editable input. */
const fields: Array<{ field: KodiNfoField; label: string }> = [
  { field: 'title', label: 'Titolo' },
  { field: 'originalTitle', label: 'Titolo originale' },
  { field: 'year', label: 'Anno' },
  { field: 'releaseDate', label: 'Data di uscita' },
  { field: 'plot', label: 'Trama' },
  { field: 'tagline', label: 'Tagline' },
  { field: 'runtime', label: 'Durata' },
  { field: 'genres', label: 'Generi' },
  { field: 'studios', label: 'Studi' },
  { field: 'directors', label: 'Registi' },
  { field: 'actors', label: 'Cast' },
  { field: 'rating', label: 'Valutazione TMDB' },
];

/** Checkbox group for locking metadata fields against later automatic updates. */
export const MetadataLocks = ({
  lockedFields,
  onToggle,
}: MetadataLocksProps) => (
  <fieldset className="lock-fieldset">
    <legend>Blocca campi per i prossimi aggiornamenti</legend>
    <div className="lock-options">
      {fields.map(({ field, label }) => (
        <Checkbox
          key={field}
          label={label}
          checked={lockedFields.includes(field)}
          onChange={(event) => onToggle(field, event.target.checked)}
        />
      ))}
    </div>
  </fieldset>
);
