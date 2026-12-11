// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { FormField } from '../FormField';

describe('FormField', () => {
  it('associates labels, descriptions, and error messages with the supplied control', () => {
    render(
      <FormField
        label="Titolo"
        htmlFor="title"
        description="Titolo del film"
        error="Titolo richiesto"
      >
        <input
          id="title"
          aria-invalid="true"
          aria-describedby="title-description title-error"
        />
      </FormField>,
    );
    const control = screen.getByRole('textbox', { name: 'Titolo' });
    expect(control).toHaveAccessibleDescription(
      'Titolo del film Titolo richiesto',
    );
    expect(control).toBeInvalid();
    expect(screen.getByRole('alert')).toHaveTextContent('Titolo richiesto');
  });
});
