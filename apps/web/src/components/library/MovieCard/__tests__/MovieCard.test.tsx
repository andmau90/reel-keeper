// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ApiLibraryFolder, ApiLibraryLooseFile } from '@reelkeeper/shared';
import { MovieCard } from '../MovieCard';

const folder: ApiLibraryFolder = {
  folderPath: 'Amber Coast (2004)',
  videoPaths: ['Amber Coast (2004)/video.mkv'],
  companions: ['Amber Coast (2004)/video.nfo', 'Amber Coast (2004)/poster.jpg'],
  organized: false,
  missingFiles: ['Fanart'],
  inboxItemId: '54e6accf-93f0-4775-ac6d-2a840c79aa31',
  title: 'Amber Coast',
  posterUrl: '/api/posters/amber.jpg',
  plot: 'A story.',
};

const looseFile: ApiLibraryLooseFile = {
  videoPath: 'Loose Video.mkv',
  companions: [],
  inboxItemId: null,
  title: null,
  posterUrl: null,
  plot: null,
};

describe('MovieCard', () => {
  it('renders folder metadata and opens the linked inbox item', () => {
    const onOpen = vi.fn();
    render(<MovieCard movie={folder} onOpen={onOpen} />);

    expect(
      screen.getByRole('heading', { name: 'Amber Coast' }),
    ).toBeInTheDocument();
    expect(screen.getByText('1 VIDEO')).toBeInTheDocument();
    expect(screen.getByText('Associato')).toBeInTheDocument();
    expect(screen.getByText('Mancano: Fanart')).toBeInTheDocument();
    expect(screen.getByAltText('')).toHaveAttribute('src', folder.posterUrl);
    expect(screen.getByText('A story.')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Apri Amber Coast (2004)' }),
    );
    expect(onOpen).toHaveBeenCalledWith(folder.inboxItemId);
  });

  it('preserves the loose-file fallback and pending state', () => {
    render(<MovieCard movie={looseFile} onOpen={vi.fn()} />);

    expect(
      screen.getByRole('heading', { name: looseFile.videoPath }),
    ).toBeInTheDocument();
    expect(screen.getByText('FILE LIBERO')).toBeInTheDocument();
    expect(screen.getByText('VIDEO ALLA RADICE')).toBeInTheDocument();
    expect(screen.getByText('Non in inbox')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('opens loose files and keeps unlinked folders in scanning state', () => {
    const onOpen = vi.fn();
    const { rerender } = render(
      <MovieCard
        movie={{ ...looseFile, inboxItemId: folder.inboxItemId }}
        onOpen={onOpen}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Apri Loose Video.mkv' }),
    );
    expect(onOpen).toHaveBeenCalledWith(folder.inboxItemId);

    rerender(
      <MovieCard movie={{ ...folder, inboxItemId: null }} onOpen={onOpen} />,
    );
    expect(screen.getByText('In scansione')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('labels organized folders separately from accepted inbox items', () => {
    render(
      <MovieCard
        movie={{
          ...folder,
          organized: true,
          inboxItemId: null,
          missingFiles: ['Fanart'],
        }}
        onOpen={vi.fn()}
      />,
    );

    expect(screen.getByText('Già organizzato')).toBeInTheDocument();
    expect(screen.getByText('Mancano: Fanart')).toBeInTheDocument();
    expect(screen.queryByText('In scansione')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
