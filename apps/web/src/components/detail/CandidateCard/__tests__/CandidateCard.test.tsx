// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ApiInboxItem } from '@reelkeeper/shared';
import { CandidateCard } from '../CandidateCard';

const result: ApiInboxItem['candidates'][number] = {
  candidate: {
    id: 33,
    title: 'C’era una volta la vita',
    originalTitle: 'Il était une fois… la Vie',
    alternativeTitles: ['Siamo fatti così'],
    year: 1987,
    overview: 'Una serie sul corpo umano.',
  },
  titleScore: 100,
  score: 100,
  yearMatch: 'unknown',
};

describe('CandidateCard', () => {
  it('reveals the full match calculation in an accordion', () => {
    render(
      <CandidateCard
        result={result}
        rank={1}
        isAccepted={false}
        canReorganize={false}
        canAccept
        acceptingCandidateId={null}
        parsedTitle="Siamo fatti così"
        parsedYear={null}
        onAccept={vi.fn()}
      />,
    );

    const toggle = screen.getByRole('button', { name: 'Mostra dettagli' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Similarità titolo')).not.toBeInTheDocument();

    fireEvent.click(toggle);

    expect(
      screen.getByRole('button', { name: 'Nascondi dettagli' }),
    ).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Titolo rilevato')).toBeInTheDocument();
    expect(screen.getByText('Similarità titolo')).toBeInTheDocument();
    expect(
      screen.getByText('Siamo fatti così', { selector: 'dd' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('100%', { selector: 'dd' })).toHaveLength(2);
    expect(screen.getByText(/Titoli alternativi/)).toBeInTheDocument();
  });
});
