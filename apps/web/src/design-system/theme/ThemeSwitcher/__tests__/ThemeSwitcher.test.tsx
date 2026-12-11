// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeSwitcher } from '../ThemeSwitcher';
import { ThemeProvider } from '../../ThemeProvider/ThemeProvider';
import { createStorage } from '../../../../test-utils/createStorage';

beforeEach(() => {
  vi.stubGlobal('localStorage', createStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
});

it('provides a labelled control for system, light, and dark appearance', () => {
  render(<ThemeSwitcher />, { wrapper: ThemeProvider });
  const control = screen.getByRole('combobox', { name: 'Aspetto' });
  expect(control).toHaveValue('system');
  fireEvent.change(control, { target: { value: 'dark' } });
  expect(document.documentElement.dataset.theme).toBe('dark');
  fireEvent.change(control, { target: { value: 'light' } });
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(window.localStorage.getItem('reelkeeper.theme')).toBe('light');
  fireEvent.change(control, { target: { value: 'system' } });
  expect(control).toHaveValue('system');
});
