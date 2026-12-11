// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { Select } from '../Select';

it('preserves native selection, refs, disabled state, and invalid state', () => {
  const ref = createRef<HTMLSelectElement>();
  const onChange = vi.fn();
  const { rerender } = render(
    <Select ref={ref} aria-label="Tema" invalid onChange={onChange}>
      <option value="light">Chiaro</option>
      <option value="dark">Scuro</option>
    </Select>,
  );
  const input = screen.getByRole('combobox', { name: 'Tema' });
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(ref.current).toBe(input);
  fireEvent.change(input, { target: { value: 'dark' } });
  expect(onChange).toHaveBeenCalledOnce();
  expect(input).toHaveValue('dark');
  rerender(<Select aria-label="Tema" disabled />);
  expect(input).toBeDisabled();
});
