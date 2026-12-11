import type { ApiLibrarySeries } from '@reelkeeper/shared';
import { formatEpisode } from '../../../utils/formatters';
import { Button } from '../../../design-system/Button/Button';
import { Badge } from '../../../design-system/Badge/Badge';
import './SeriesSeason.css';

interface SeriesSeasonProps {
  season: ApiLibrarySeries['seasons'][number];
  onOpen: (id: string) => void;
}

export const SeriesSeason = ({ season, onOpen }: SeriesSeasonProps) => (
  <details className="series-season">
    <summary>
      {season.season === 0 ? 'Speciali' : `Stagione ${season.season}`} ·{' '}
      {season.episodes.length}{' '}
      {season.episodes.length === 1 ? 'episodio' : 'episodi'}
    </summary>
    {season.episodes.map((episode) => {
      const itemId = episode.inboxItemId;
      return (
        <div className="series-episode" key={episode.videoPath}>
          <div>
            <strong>
              {formatEpisode(season.season, episode.episode)}
              {episode.title ? ` · ${episode.title}` : ''}
            </strong>
            <p className="card-file">{episode.videoPath}</p>
          </div>
          <Badge tone={episode.accepted ? 'success' : 'warning'}>
            {episode.accepted ? 'Abbinato' : 'Da verificare'}
          </Badge>
          {itemId !== null && (
            <Button type="button" onClick={() => onOpen(itemId)}>
              Apri episodio {formatEpisode(season.season, episode.episode)}
            </Button>
          )}
        </div>
      );
    })}
  </details>
);
