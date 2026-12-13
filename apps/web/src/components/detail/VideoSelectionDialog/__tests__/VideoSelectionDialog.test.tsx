// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ApiVideoSelectionPreview } from '@reelkeeper/shared';
import { VideoSelectionDialog } from '../VideoSelectionDialog';
import { mockDialog } from '../../../../test-utils/mockDialog';

const side = (name: string) => ({
  videoPath: `Movie/${name}`,
  title: null,
  year: null,
  plot: null,
  posterUrl: null,
  linkedFiles: [`Movie/${name}`],
  file: {
    path: `Movie/${name}`,
    fileName: name,
    sizeBytes: 1000,
    modifiedAt: '2025-01-01T10:00:00.000Z',
    container: 'Matroska',
    analysis: 'complete' as const,
    durationSeconds: 60,
    bitrateKbps: 4000,
    video: { codec: 'H.264', width: 1920, height: 1080, frameRate: 24 },
    audioTracks: [],
    subtitleTracks: [],
  },
});

const preview: ApiVideoSelectionPreview = {
  folderPath: 'Movie',
  left: side('left.mkv'),
  right: side('right.mkv'),
};

describe('VideoSelectionDialog', () => {
  beforeEach(mockDialog);

  it('labels both videos', () => {
    render(
      <VideoSelectionDialog
        preview={preview}
        onCancel={vi.fn()}
        onKeepLeft={vi.fn()}
        onKeepRight={vi.fn()}
        onSplit={vi.fn()}
      />,
    );
    expect(
      screen.getByRole('region', { name: 'Video sinistro' }),
    ).toHaveTextContent('left.mkv');
    expect(
      screen.getByRole('region', { name: 'Video destro' }),
    ).toHaveTextContent('right.mkv');
  });

  it('reports the chosen action', () => {
    const handlers = {
      onCancel: vi.fn(),
      onKeepLeft: vi.fn(),
      onKeepRight: vi.fn(),
      onSplit: vi.fn(),
    };
    render(<VideoSelectionDialog preview={preview} {...handlers} />);
    expect(screen.getByRole('button', { name: 'Annulla' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Mantieni sinistra' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mantieni destra' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Dividi in due cartelle' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    for (const handler of Object.values(handlers)) {
      expect(handler).toHaveBeenCalledOnce();
    }
  });
});
