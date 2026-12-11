// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { TextArea } from '../TextArea';

it('preserves textarea semantics, refs, and validation attributes', () => {
  const ref = createRef<HTMLTextAreaElement>();
  const onChange = vi.fn();
  render(
    <TextArea
      ref={ref}
      aria-label="Trama"
      rows={4}
      invalid
      onChange={onChange}
    />,
  );
  const input = screen.getByRole('textbox', { name: 'Trama' });
  expect(input.tagName).toBe('TEXTAREA');
  expect(input).toHaveAttribute('rows', '4');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(ref.current).toBe(input);
  fireEvent.change(input, { target: { value: 'A story.' } });
  expect(onChange).toHaveBeenCalledOnce();
});
