import type { ApiReplacementSide } from '@reelkeeper/shared';
import { Badge } from '../../../design-system/Badge/Badge';
import { videoFileRows } from '../video-file-rows';
import type { VideoFileRow } from '../video-file-rows';
import './ReplaceSideCard.css';

interface ReplaceSideCardProps {
  variant: 'original' | 'new';
  side: ApiReplacementSide;
  /** The opposite side, used to highlight differing values. */
  other: ApiReplacementSide;
  episodeLabel: string | null;
  /** Overrides the replacement-specific heading, badge and accessible name. */
  labels?: { heading: string; badge: string; accessibleName: string };
}

/** Rows compared between the two sides; `key` identifies the row across sides. */
const sideRows = (side: ApiReplacementSide): VideoFileRow[] => [
  { key: 'fileName', label: 'Nome file', value: side.file.fileName },
  { key: 'path', label: 'Percorso', value: side.videoPath },
  ...videoFileRows(side.file),
  {
    key: 'linked',
    label: 'File collegati',
    value: String(side.linkedFiles.length - 1),
  },
];

/**
 * One column of a video comparison: poster, title and file details.
 * Rows whose value differs from `other` are marked visually and for screen readers.
 */
export const ReplaceSideCard = ({
  variant,
  side,
  other,
  episodeLabel,
  labels,
}: ReplaceSideCardProps) => {
  const isOriginal = variant === 'original';
  const otherValues = new Map(
    sideRows(other).map((row) => [row.key, row.value]),
  );
  const title = [side.title ?? side.file.fileName, episodeLabel]
    .filter(Boolean)
    .join(' · ');
  return (
    <section
      className={`replace-card replace-card--${variant}`}
      aria-label={
        labels?.accessibleName ??
        (isOriginal ? 'Originale (sinistra)' : 'Nuovo (destra)')
      }
    >
      <header className="replace-card__header">
        <span className="replace-card__marker" aria-hidden="true">
          {isOriginal ? '−' : '+'}
        </span>
        <strong>
          {labels?.heading ?? (isOriginal ? 'ORIGINALE' : 'NUOVO')}
        </strong>
        <Badge tone={isOriginal ? 'danger' : 'success'}>
          {labels?.badge ?? (isOriginal ? 'In libreria' : 'Copia in arrivo')}
        </Badge>
      </header>
      <div className="replace-card__summary">
        {side.posterUrl ? (
          <img className="replace-card__poster" src={side.posterUrl} alt="" />
        ) : (
          <span className="replace-card__poster-placeholder" aria-hidden="true">
            ◈
          </span>
        )}
        <div className="replace-card__title">
          <strong>{title}</strong>
          {side.year !== null && <span>{side.year}</span>}
          {side.plot && <p>{side.plot}</p>}
        </div>
      </div>
      <dl className="replace-card__rows">
        {sideRows(side).map((row) => {
          const changed = otherValues.get(row.key) !== row.value;
          return (
            <div
              key={row.key}
              className={`replace-card__row${changed ? ' replace-card__row--changed' : ''}`}
            >
              <span className="replace-card__gutter" aria-hidden="true">
                {changed ? (isOriginal ? '−' : '+') : ''}
              </span>
              <dt>{row.label}</dt>
              <dd>
                {row.value}
                {changed && (
                  <span className="replace-card__sr"> (diverso)</span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
};
