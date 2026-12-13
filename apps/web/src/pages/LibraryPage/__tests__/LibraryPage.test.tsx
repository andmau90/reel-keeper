// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ApiLibraryFolder, ApiLibrarySeries } from '@reelkeeper/shared';
import { LibraryPage } from '../LibraryPage';

const folder = (name: string): ApiLibraryFolder => ({
  folderPath: name,
  videoPaths: [`${name}/${name}.mkv`],
  companions: [],
  organized: true,
  missingFiles: [],
  inboxItemId: null,
});

const episode = (number: number) => ({
  episode: number,
  videoPath: `Show/S01E0${number}.mkv`,
  companions: [],
  inboxItemId: null,
  accepted: false,
  title: null,
});

const show: ApiLibrarySeries = {
  key: 'show',
  title: 'Show',
  year: 2020,
  posterUrl: null,
  seasons: [{ season: 1, episodes: [episode(1), episode(2)] }],
};

const props = {
  isLoading: false,
  onOpen: () => undefined,
  onRefresh: () => undefined,
};

describe('LibraryPage counters', () => {
  it('counts movies', () => {
    render(
      <LibraryPage
        {...props}
        folders={[folder('A (2000)'), folder('B (2001)')]}
        looseFiles={[]}
        series={[show]}
        category="movies"
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('2 film');
  });

  it('counts series and episodes with correct singular forms', () => {
    render(
      <LibraryPage
        {...props}
        folders={[]}
        looseFiles={[]}
        series={[show]}
        category="tv"
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('1 serie · 2 episodi');
  });
});
