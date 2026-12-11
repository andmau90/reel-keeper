// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { Surface } from '../Surface';

it('supports semantic containers and layout classes without changing content', () => {
  render(
    <Surface
      as="section"
      aria-label="Candidati"
      padding="none"
      className="layout"
    >
      Contenuto
    </Surface>,
  );
  const surface = screen.getByRole('region', { name: 'Candidati' });
  expect(surface.tagName).toBe('SECTION');
  expect(surface).toHaveClass('ds-surface', 'ds-surface--none', 'layout');
  expect(surface).toHaveTextContent('Contenuto');
});
