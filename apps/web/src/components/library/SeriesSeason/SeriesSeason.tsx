import type { ApiLibrarySeries } from '@reelkeeper/shared';
import { formatEpisode } from '../../../utils/formatters';
import { Badge } from '../../../design-system/Badge/Badge';
import './SeriesSeason.css';

interface SeriesSeasonProps {
  season: ApiLibrarySeries['seasons'][number];
  onOpen: (id: string) => void;
}

/** Collapsible season listing its episodes; season 0 is shown as "Speciali". Episodes link to the inbox only when they have an item. */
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
        <div
          className={`series-episode${itemId !== null ? ' series-episode--clickable' : ''}`}
          key={episode.videoPath}
          role={itemId !== null ? 'button' : undefined}
          tabIndex={itemId !== null ? 0 : undefined}
          aria-label={
            itemId !== null
              ? `Apri episodio ${formatEpisode(season.season, episode.episode)}`
              : undefined
          }
          onClick={itemId !== null ? () => onOpen(itemId) : undefined}
          onKeyDown={
            itemId !== null
              ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onOpen(itemId);
                  }
                }
              : undefined
          }
        >
          <div>
            <strong>
              {formatEpisode(season.season, episode.episode)}
              {episode.title ? ` · ${episode.title}` : ''}
            </strong>
            <p className="card-file">{episode.videoPath}</p>
          </div>
          <div className="series-episode-actions">
            {episode.companions.length > 0 && <Badge>Associato</Badge>}
            <Badge tone={episode.accepted ? 'success' : 'warning'}>
              {episode.accepted ? 'Abbinato' : 'Da verificare'}
            </Badge>
          </div>
        </div>
      );
    })}
  </details>
);
