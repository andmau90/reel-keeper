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
  isLoading: boolean;
  onOpen: (id: string) => void;
  onRefresh: () => void;
}

export const LibraryPage = ({
  folders,
  looseFiles,
  series,
  isLoading,
  onOpen,
  onRefresh,
}: LibraryPageProps) => (
  <section>
    <PageHeading
      eyebrow="ARCHIVIO"
      title="Libreria"
      description="Film e serie TV, raggruppate per stagione ed episodio."
    >
      <Button onClick={onRefresh}>
        <span aria-hidden="true">↻</span> Aggiorna
      </Button>
    </PageHeading>
    {isLoading ? (
      <LoadingState />
    ) : folders.length === 0 &&
      looseFiles.length === 0 &&
      series.length === 0 ? (
      <EmptyState
        title="Nessun video in libreria"
        description="Le cartelle con file video appariranno qui."
      />
    ) : (
      <>
        {series.length > 0 && (
          <section className="series-library" aria-label="Serie TV">
            <h2>Serie TV</h2>
            {series.map((show) => (
              <SeriesCard key={show.key} show={show} onOpen={onOpen} />
            ))}
          </section>
        )}
        {(folders.length > 0 || looseFiles.length > 0) && <h2>Film</h2>}
        <div className="library-grid">
          {looseFiles.map((file) => (
            <MovieCard key={file.videoPath} movie={file} onOpen={onOpen} />
          ))}
          {folders.map((folder) => (
            <MovieCard key={folder.folderPath} movie={folder} onOpen={onOpen} />
          ))}
        </div>
      </>
    )}
  </section>
);
