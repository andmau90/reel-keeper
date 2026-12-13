import { useId } from 'react';
import { FormField } from '../../FormField/FormField';
import { Select } from '../../Select/Select';
import { useTheme } from '../hooks/useTheme';
import './ThemeSwitcher.css';

/** Select ("Aspetto") for choosing automatic, light or dark theme. */
export const ThemeSwitcher = () => {
  const id = useId();
  const { preference, setPreference } = useTheme();
  return (
    <FormField label="Aspetto" htmlFor={id} className="theme-switcher">
      <Select
        id={id}
        value={preference}
        onChange={(event) => {
          const value = event.target.value;
          if (value === 'system' || value === 'light' || value === 'dark') {
            setPreference(value);
          }
        }}
      >
        <option value="system">Automatico</option>
        <option value="light">Chiaro</option>
        <option value="dark">Scuro</option>
      </Select>
    </FormField>
  );
};
