// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { TextInput } from '../TextInput';

describe('TextInput', () => {
  it('forwards native validation, events, and refs', () => {
    const ref = createRef<HTMLInputElement>();
    const onChange = vi.fn();
    const { rerender } = render(
      <TextInput
        aria-label="Anno"
        ref={ref}
        required
        invalid
        onChange={onChange}
      />,
    );
    const input = screen.getByRole('textbox', { name: 'Anno' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toBeRequired();
    expect(ref.current).toBe(input);
    fireEvent.change(input, { target: { value: '2026' } });
    expect(onChange).toHaveBeenCalledOnce();
    rerender(<TextInput aria-label="Anno" disabled />);
    expect(input).toBeDisabled();
  });
});
