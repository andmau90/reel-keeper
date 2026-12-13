import { useContext } from 'react';
import { ThemeContext } from '../context';

/** Returns the theme state; throws when used outside `ThemeProvider`. */
export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme requires ThemeProvider.');
  return context;
};
