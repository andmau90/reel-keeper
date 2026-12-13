import type { ApiLibrarySeries } from '@reelkeeper/shared';
import { SeriesSeason } from '../SeriesSeason/SeriesSeason';
import { Surface } from '../../../design-system/Surface/Surface';
import { useNearViewport } from '../useNearViewport';
import './SeriesCard.css';

interface SeriesCardProps {
  show: ApiLibrarySeries;
  onOpen: (id: string) => void;
}

/** Library card for a TV series with its seasons; the poster loads lazily near the viewport. */
export const SeriesCard = ({ show, onOpen }: SeriesCardProps) => {
  const [headingRef, isNearViewport] = useNearViewport<HTMLDivElement>();
  return (
    <Surface as="article" className="series-card">
      <div className="series-heading" ref={headingRef}>
        {show.posterUrl &&
          (isNearViewport ? (
            <img
              className="candidate-poster"
              src={show.posterUrl}
              alt=""
              loading="lazy"
              decoding="async"
            />
          ) : (
            <span className="candidate-poster-placeholder" aria-hidden="true" />
          ))}
        <div>
          <span className="card-kicker">SERIE TV</span>
          <h3>
            {show.title}
            {show.year ? ` (${show.year})` : ''}
          </h3>
          <p className="muted-copy">
            {show.seasons.length}{' '}
            {show.seasons.length === 1 ? 'stagione' : 'stagioni'} ·{' '}
            {show.seasons.reduce(
              (total, season) => total + season.episodes.length,
              0,
            )}{' '}
            episodi
          </p>
        </div>
      </div>
      {show.seasons.map((season) => (
        <SeriesSeason key={season.season} season={season} onOpen={onOpen} />
      ))}
    </Surface>
  );
};
