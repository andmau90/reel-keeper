import type {
  ApiLibraryFolder,
  ApiLibraryLooseFile,
  ApiLibrarySeries,
} from '@reelkeeper/shared';
import { EmptyState } from '../../components/EmptyState/EmptyState';
import { LoadingState } from '../../components/LoadingState/LoadingState';
import { PageHeading } from '../../components/PageHeading/PageHeading';
import { MovieCard } from '../../components/library/MovieCard/MovieCard';
import { SeriesCard } from '../../components/library/SeriesCard/SeriesCard';
import { Button } from '../../design-system/Button/Button';
import './LibraryPage.css';

interface LibraryPageProps {
  folders: ApiLibraryFolder[];
  looseFiles: ApiLibraryLooseFile[];
  series: ApiLibrarySeries[];
  category: 'movies' | 'tv';
  isLoading: boolean;
  onOpen: (id: string) => void;
  onRefresh: () => void;
}

export const LibraryPage = ({
  folders,
  looseFiles,
  series,
  category,
  isLoading,
  onOpen,
  onRefresh,
}: LibraryPageProps) => (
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
    {isLoading ? (
      <LoadingState />
    ) : category === 'movies'
      ? folders.length === 0 && looseFiles.length === 0
        ? (
      <EmptyState
        title="Nessun film in libreria"
        description="Le cartelle e i file film appariranno qui."
      />
          )
        : (
        <div className="library-grid">
          {looseFiles.map((file) => (
            <MovieCard key={file.videoPath} movie={file} onOpen={onOpen} />
          ))}
          {folders.map((folder) => (
            <MovieCard key={folder.folderPath} movie={folder} onOpen={onOpen} />
          ))}
        </div>
          )
      : series.length === 0
        ? (
      <EmptyState
        title="Nessuna serie TV in libreria"
        description="Le serie organizzate appariranno qui."
      />
          )
        : (
      <section className="series-library" aria-label="Serie TV">
        {series.map((show) => (
          <SeriesCard key={show.key} show={show} onOpen={onOpen} />
        ))}
      </section>
          )}
  </section>
);
