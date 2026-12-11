// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ApiInboxItem } from '@reelkeeper/shared';
import { InboxPage } from '../InboxPage';

const organizedItem: ApiInboxItem = {
  id: '54e6accf-93f0-4775-ac6d-2a840c79aa31',
  sourcePath: 'Amber Coast (2004)/Amber.Coast.2004.mkv',
  videoPath: 'Amber Coast (2004)/Amber.Coast.2004.mkv',
  status: 'organized',
  accepted: false,
  acceptedTmdbId: null,
  mediaType: 'movie',
  season: null,
  episode: null,
  parsedTitle: null,
  parsedYear: null,
  candidates: [],
  reviewReason: null,
  errorMessage: null,
  createdAt: '2026-12-11T00:00:00.000Z',
  updatedAt: '2026-12-11T00:00:00.000Z',
  lastSeenAt: '2026-12-11T00:00:00.000Z',
};

describe('InboxPage', () => {
  it('does not show already organized movies in the inbox', () => {
    render(
      <InboxPage items={[organizedItem]} isLoading={false} onOpen={vi.fn()} />,
    );

    expect(screen.getByText('La tua inbox è vuota')).toBeInTheDocument();
    expect(
      screen.queryByText(organizedItem.sourcePath),
    ).not.toBeInTheDocument();
  });
});
