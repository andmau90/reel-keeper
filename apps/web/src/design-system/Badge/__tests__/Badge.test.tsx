// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { Badge } from '../Badge';

it.each(['neutral', 'info', 'success', 'warning', 'danger'] as const)(
  'renders a textual %s status without relying on color alone',
  (tone) => {
    render(
      <Badge tone={tone} title="Stato">
        Da verificare
      </Badge>,
    );
    expect(screen.getByText('Da verificare')).toHaveClass(`ds-badge--${tone}`);
    expect(screen.getByText('Da verificare')).toHaveAttribute('title', 'Stato');
  },
);
