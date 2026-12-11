// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { Checkbox } from '../Checkbox';

it('provides a clickable native label and forwards checked state and refs', () => {
  const ref = createRef<HTMLInputElement>();
  const onChange = vi.fn();
  const { rerender } = render(
    <Checkbox label="Blocca titolo" ref={ref} onChange={onChange} />,
  );
  const control = screen.getByRole('checkbox', { name: 'Blocca titolo' });
  expect(ref.current).toBe(control);
  fireEvent.click(screen.getByText('Blocca titolo'));
  expect(control).toBeChecked();
  expect(onChange).toHaveBeenCalledOnce();
  rerender(<Checkbox label="Blocca titolo" checked disabled readOnly />);
  expect(control).toBeDisabled();
  expect(control).toBeChecked();
});
