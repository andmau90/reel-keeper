import type {
  ApiLibraryFolder,
  ApiLibraryLooseFile,
  ApiLibrarySeries,
} from '@reelkeeper/shared';
import { useState } from 'react';
import { EmptyState } from '../../components/EmptyState/EmptyState';
import { LoadingState } from '../../components/LoadingState/LoadingState';
import { PageHeading } from '../../components/PageHeading/PageHeading';
import { MovieCard } from '../../components/library/MovieCard/MovieCard';
import { SeriesCard } from '../../components/library/SeriesCard/SeriesCard';
import { Button } from '../../design-system/Button/Button';
import { TextInput } from '../../design-system/TextInput/TextInput';
import './LibraryPage.css';

interface LibraryPageProps {
  /** Movie folders. */
  folders: ApiLibraryFolder[];
  /** Movie videos placed directly in the library root. */
  looseFiles: ApiLibraryLooseFile[];
  series: ApiLibrarySeries[];
  /** Selects the movies or TV view. */
  category: 'movies' | 'tv';
  isLoading: boolean;
  /** Receives the inbox item ID of the opened entry. */
  onOpen: (id: string) => void;
  onRefresh: () => void;
}

/** Pluralizes a count in Italian, e.g. `1 serie`. */
const count = (total: number, one: string, many: string): string =>
  `${total} ${total === 1 ? one : many}`;

/** Route page showing either the movie or TV library, filtered client-side by a search term. */
export const LibraryPage = ({
  folders,
  looseFiles,
  series,
  category,
  isLoading,
  onOpen,
  onRefresh,
}: LibraryPageProps) => {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const visibleLooseFiles = looseFiles
    .filter((file) =>
      `${file.videoPath} ${file.title ?? ''}`.toLowerCase().includes(needle),
    )
    .slice()
    .sort((left, right) => left.videoPath.localeCompare(right.videoPath));
  const visibleFolders = folders
    .filter((folder) =>
      `${folder.folderPath} ${folder.title ?? ''}`
        .toLowerCase()
        .includes(needle),
    )
    .slice()
    .sort((left, right) => left.folderPath.localeCompare(right.folderPath));
  const visibleSeries = series
    .filter((show) =>
      `${show.title} ${show.key}`.toLowerCase().includes(needle),
    )
    .slice()
    .sort((left, right) => left.title.localeCompare(right.title));

  const countText =
    category === 'movies'
      ? count(visibleFolders.length + visibleLooseFiles.length, 'film', 'film')
      : `${count(visibleSeries.length, 'serie', 'serie')} · ${count(
          visibleSeries.reduce(
            (total, show) =>
              total +
              show.seasons.reduce(
                (seasons, season) => seasons + season.episodes.length,
                0,
              ),
            0,
          ),
          'episodio',
          'episodi',
        )}`;

  return (
    <section>
      <PageHeading
        eyebrow="ARCHIVIO"
        title={category === 'movies' ? 'Film' : 'Serie TV'}
        description={
          category === 'movies'
            ? 'Film organizzati nella libreria.'
            : 'Serie TV raggruppate per stagione ed episodio.'
        }
      >
        <Button onClick={onRefresh}>
          <span aria-hidden="true">↻</span> Aggiorna
        </Button>
      </PageHeading>
      <div className="library-toolbar">
        <TextInput
          aria-label="Cerca nella libreria"
          placeholder="Cerca titolo o percorso"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {!isLoading && (
        <p className="muted-copy library-count" role="status">
          {countText}
        </p>
      )}
      {isLoading ? (
        <LoadingState />
      ) : category === 'movies' ? (
        visibleFolders.length === 0 && visibleLooseFiles.length === 0 ? (
          <EmptyState
            title="Nessun film in libreria"
            description="Le cartelle e i file film appariranno qui."
          />
        ) : (
          <div className="library-grid">
            {visibleLooseFiles.map((file) => (
              <MovieCard key={file.videoPath} movie={file} onOpen={onOpen} />
            ))}
            {visibleFolders.map((folder) => (
              <MovieCard
                key={folder.folderPath}
                movie={folder}
                onOpen={onOpen}
              />
            ))}
          </div>
        )
      ) : visibleSeries.length === 0 ? (
        <EmptyState
          title="Nessuna serie TV in libreria"
          description="Le serie organizzate appariranno qui."
        />
      ) : (
        <section className="series-library" aria-label="Serie TV">
          {visibleSeries.map((show) => (
            <SeriesCard key={show.key} show={show} onOpen={onOpen} />
          ))}
        </section>
      )}
    </section>
  );
};
