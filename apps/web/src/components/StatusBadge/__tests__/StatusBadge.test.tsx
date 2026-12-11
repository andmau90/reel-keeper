// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { InboxStatusSchema } from '@reelkeeper/shared';
import { StatusBadge } from '../StatusBadge';

describe('StatusBadge', () => {
  it.each([
    ['observing', 'In osservazione'],
    ['queued', 'In coda'],
    ['processing', 'Analisi'],
    ['candidates_found', 'Da verificare'],
    ['needs_review', 'Revisione'],
    ['error', 'Errore'],
    ['missing', 'Non trovato'],
    ['organized', 'Già organizzato'],
  ])('preserves the label and CSS class for %s', (status, label) => {
    render(<StatusBadge status={InboxStatusSchema.parse(status)} />);
    expect(screen.getByText(label)).toHaveClass(`status-${status}`);
  });
});
