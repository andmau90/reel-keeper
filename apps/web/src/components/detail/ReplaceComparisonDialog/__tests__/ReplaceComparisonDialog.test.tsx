// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ApiReplacementPreview } from '@reelkeeper/shared';
import { ReplaceComparisonDialog } from '../ReplaceComparisonDialog';
import { mockDialog } from '../../../../test-utils/mockDialog';

const file = (name: string, bitrateKbps: number) => ({
  path: name,
  fileName: name,
  sizeBytes: 1000,
  modifiedAt: '2025-01-01T10:00:00.000Z',
  container: 'Matroska',
  analysis: 'complete' as const,
  durationSeconds: 60,
  bitrateKbps,
  video: { codec: 'H.264', width: 1920, height: 1080, frameRate: 24 },
  audioTracks: [],
  subtitleTracks: [],
});

const preview: ApiReplacementPreview = {
  mediaType: 'episode',
  existing: {
    videoPath: 'Show/Season 01/Show - S01E01.mkv',
    title: 'Show',
    year: 2020,
    plot: null,
    posterUrl: '/api/library/artwork?folderPath=Show&name=poster.jpg',
    linkedFiles: [
      'Show/Season 01/Show - S01E01.mkv',
      'Show/Season 01/Show - S01E01.nfo',
    ],
    file: file('Show - S01E01.mkv', 4000),
  },
  incoming: {
    videoPath: 'Show.S01E01.mkv',
    title: 'Show',
    year: 2020,
    plot: null,
    posterUrl: null,
    linkedFiles: ['Show.S01E01.mkv'],
    file: file('Show.S01E01.mkv', 9000),
  },
};

describe('ReplaceComparisonDialog', () => {
  beforeEach(mockDialog);

  it('labels original and new sides and highlights only differing rows', () => {
    render(
      <ReplaceComparisonDialog
        preview={preview}
        episodeLabel="S01E01"
        onCancel={vi.fn()}
        onAcceptLeft={vi.fn()}
        onAcceptRight={vi.fn()}
      />,
    );
    const left = screen.getByRole('region', { name: 'Originale (sinistra)' });
    const right = screen.getByRole('region', { name: 'Nuovo (destra)' });
    expect(left).toHaveTextContent('ORIGINALE');
    expect(right).toHaveTextContent('NUOVO');
    expect(left).toHaveTextContent('Show · S01E01');
    const changed = (card: HTMLElement) =>
      [...card.querySelectorAll('.replace-card__row--changed dt')].map(
        (node) => node.textContent,
      );
    expect(changed(left)).toEqual(
      expect.arrayContaining(['Nome file', 'Bitrate', 'File collegati']),
    );
    expect(changed(left)).not.toContain('Risoluzione');
    expect(within(right).getByText('9.0 Mb/s')).toBeInTheDocument();
  });

  it('reports the chosen action', () => {
    const onCancel = vi.fn();
    const onAcceptLeft = vi.fn();
    const onAcceptRight = vi.fn();
    render(
      <ReplaceComparisonDialog
        preview={preview}
        episodeLabel={null}
        onCancel={onCancel}
        onAcceptLeft={onAcceptLeft}
        onAcceptRight={onAcceptRight}
      />,
    );
    expect(screen.getByRole('button', { name: 'Annulla' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Accetta sinistra' }));
    fireEvent.click(screen.getByRole('button', { name: 'Accetta destra' }));
    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    expect(onAcceptLeft).toHaveBeenCalledOnce();
    expect(onAcceptRight).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
