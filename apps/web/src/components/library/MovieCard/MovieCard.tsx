import type { ApiLibraryFolder, ApiLibraryLooseFile } from '@reelkeeper/shared';
import { Button } from '../../../design-system/Button/Button';
import { Surface } from '../../../design-system/Surface/Surface';
import './MovieCard.css';

interface MovieCardProps {
  movie: ApiLibraryFolder | ApiLibraryLooseFile;
  onOpen: (id: string) => void;
}

export const MovieCard = ({ movie, onOpen }: MovieCardProps) => {
  const isFolder = 'folderPath' in movie;
  const path = isFolder ? movie.folderPath : movie.videoPath;
  const videoPath = isFolder ? movie.videoPaths[0] : movie.videoPath;
  const itemId = movie.inboxItemId;

  return (
    <Surface
      as="article"
      padding="none"
      className={isFolder ? 'library-card' : 'library-card loose-file-card'}
    >
      <div className="poster-placeholder">
        {movie.posterUrl ? (
          <img className="library-poster" src={movie.posterUrl} alt="" />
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
        <div className="card-footer">
          <span>{movie.companions.length} file associati</span>
          {itemId !== null ? (
            <Button
              size="icon"
              aria-label={`Apri ${path}`}
              onClick={() => onOpen(itemId)}
              type="button"
            >
              ›
            </Button>
          ) : (
            <span className="pending-label">
              {isFolder ? 'In scansione' : 'Non in inbox'}
            </span>
          )}
        </div>
      </div>
    </Surface>
  );
};
