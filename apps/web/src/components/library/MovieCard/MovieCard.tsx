import type { ApiLibraryFolder, ApiLibraryLooseFile } from '@reelkeeper/shared';
import { Badge } from '../../../design-system/Badge/Badge';
import { Surface } from '../../../design-system/Surface/Surface';
import { useNearViewport } from '../useNearViewport';
import './MovieCard.css';

interface MovieCardProps {
  /** A movie folder, or a video sitting directly in the library root. */
  movie: ApiLibraryFolder | ApiLibraryLooseFile;
  /** Called with the inbox item ID; only reachable when the movie has one. */
  onOpen: (id: string) => void;
}

/**
 * Library card for a movie folder or loose file. It is keyboard-openable only
 * when linked to an inbox item, and its poster loads lazily near the viewport.
 */
export const MovieCard = ({ movie, onOpen }: MovieCardProps) => {
  const isFolder = 'folderPath' in movie;
  const path = isFolder ? movie.folderPath : movie.videoPath;
  const videoPath = isFolder ? movie.videoPaths[0] : movie.videoPath;
  const itemId = movie.inboxItemId;
  const canOpen = itemId !== null;
  const [posterRef, isNearViewport] = useNearViewport<HTMLDivElement>();

  return (
    <Surface
      as="article"
      padding="none"
      className={`${isFolder ? 'library-card' : 'library-card loose-file-card'}${canOpen ? ' library-card--clickable' : ''}`}
      role={canOpen ? 'button' : undefined}
      tabIndex={canOpen ? 0 : undefined}
      aria-label={canOpen ? `Apri ${path}` : undefined}
      onClick={canOpen ? () => onOpen(itemId) : undefined}
      onKeyDown={
        canOpen
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onOpen(itemId);
              }
            }
          : undefined
      }
    >
      <div className="poster-placeholder" ref={posterRef}>
        {movie.posterUrl && isNearViewport ? (
          <img
            className="library-poster"
            src={movie.posterUrl}
            alt=""
            loading="lazy"
            decoding="async"
          />
        ) : (
          <span className="poster-symbol" aria-hidden="true">
            ◈
          </span>
        )}
        <span className="poster-year">
          {isFolder ? `${movie.videoPaths.length} VIDEO` : 'FILE LIBERO'}
        </span>
      </div>
      <div className="library-card-content">
        <span className="card-kicker">
          {isFolder ? 'CARTELLA FILM' : 'VIDEO ALLA RADICE'}
        </span>
        <h2>{movie.title || path}</h2>
        <p className="card-file">{videoPath}</p>
        {movie.plot && <p className="card-plot">{movie.plot}</p>}
        {isFolder && movie.missingFiles.length > 0 && (
          <Badge
            tone="warning"
            className="card-missing-files"
            aria-label={`File mancanti: ${movie.missingFiles.join(', ')}`}
          >
            Mancano: {movie.missingFiles.join(' · ')}
          </Badge>
        )}
        <div className="card-footer">
          <span>
            {isFolder && movie.organized
              ? 'Già organizzato'
              : movie.companions.length > 0
                ? 'Associato'
                : 'Nessun file associato'}
          </span>
          {!canOpen && !(isFolder && movie.organized) && (
            <span className="pending-label">
              {isFolder ? 'In scansione' : 'Non in inbox'}
            </span>
          )}
        </div>
      </div>
    </Surface>
  );
};
