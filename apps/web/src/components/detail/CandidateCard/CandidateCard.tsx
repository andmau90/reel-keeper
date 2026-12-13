import { useState } from 'react';
import type { ApiInboxItem } from '@reelkeeper/shared';
import { Button } from '../../../design-system/Button/Button';
import { Badge } from '../../../design-system/Badge/Badge';
import './CandidateCard.css';

interface CandidateCardProps {
  result: ApiInboxItem['candidates'][number];
  /** 1-based position, shown zero-padded. */
  rank: number;
  /** The item already accepted a match. */
  isAccepted: boolean;
  /** An accepted item may still be organized, so the button stays available. */
  canReorganize: boolean;
  canAccept: boolean;
  /** TMDB ID being applied, or null; any non-null value disables all cards. */
  acceptingCandidateId: number | null;
  parsedTitle: string | null;
  parsedYear: number | null;
  onAccept: (tmdbId: number) => void;
}

/** One TMDB match with its confidence score and an accept (or organize) action. */
export const CandidateCard = ({
  result,
  rank,
  isAccepted,
  canReorganize,
  canAccept,
  acceptingCandidateId,
  parsedTitle,
  parsedYear,
  onAccept,
}: CandidateCardProps) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const detailsId = `candidate-details-${result.candidate.id}`;
  const yearLabel =
    result.yearMatch === 'exact'
      ? 'Coincide'
      : result.yearMatch === 'mismatch'
        ? 'Non coincide'
        : 'Non confrontabile';

  return (
    <article className={`candidate-row${isExpanded ? ' is-expanded' : ''}`}>
      <div className="candidate-summary">
        <span className="candidate-rank">{String(rank).padStart(2, '0')}</span>
        {result.candidate.posterPath ? (
          <img
            className="candidate-poster"
            src={`https://image.tmdb.org/t/p/w342${result.candidate.posterPath}`}
            alt=""
          />
        ) : (
          <span className="candidate-poster-placeholder" aria-hidden="true">
            ◈
          </span>
        )}
        <div className="candidate-title">
          <strong>{result.candidate.title}</strong>
          <span>
            {result.candidate.originalTitle &&
            result.candidate.originalTitle !== result.candidate.title
              ? result.candidate.originalTitle
              : 'TMDB'}
            {result.candidate.year ? ` · ${result.candidate.year}` : ''}
          </span>
          <Button
            variant="link"
            className="candidate-details-toggle"
            aria-expanded={isExpanded}
            aria-controls={detailsId}
            onClick={() => setIsExpanded((current) => !current)}
          >
            {isExpanded ? 'Nascondi dettagli' : 'Mostra dettagli'}
            <span aria-hidden="true">{isExpanded ? '▴' : '▾'}</span>
          </Button>
        </div>
        <div className="score-wrap">
          <span className="score-value">{result.score}%</span>
          <span className="score-track">
            <span style={{ width: `${result.score}%` }} />
          </span>
        </div>
        {isAccepted && !canReorganize ? (
          <Badge tone="success">Accettato</Badge>
        ) : (
          <Button
            variant="primary"
            className="candidate-accept"
            isLoading={acceptingCandidateId === result.candidate.id}
            disabled={acceptingCandidateId !== null || !canAccept}
            onClick={() => onAccept(result.candidate.id)}
            type="button"
          >
            {acceptingCandidateId === result.candidate.id
              ? 'Applicazione…'
              : isAccepted
                ? 'Organizza'
                : 'Accetta'}
          </Button>
        )}
      </div>
      {isExpanded && (
        <div className="candidate-details" id={detailsId}>
          <dl className="candidate-facts">
            <div>
              <dt>Titolo rilevato</dt>
              <dd>{parsedTitle ?? 'Non disponibile'}</dd>
            </div>
            <div>
              <dt>Anno rilevato / TMDB</dt>
              <dd>
                {parsedYear ?? 'Non specificato'} /{' '}
                {result.candidate.year ?? 'Non disponibile'}
              </dd>
            </div>
            <div>
              <dt>Similarità titolo</dt>
              <dd>{result.titleScore}%</dd>
            </div>
            <div>
              <dt>Confronto anno</dt>
              <dd>{yearLabel}</dd>
            </div>
            <div>
              <dt>Punteggio finale</dt>
              <dd>{result.score}%</dd>
            </div>
            <div>
              <dt>ID TMDB</dt>
              <dd>{result.candidate.id}</dd>
            </div>
          </dl>
          {result.candidate.alternativeTitles?.length ? (
            <p className="candidate-aliases">
              <strong>Titoli alternativi:</strong>{' '}
              {result.candidate.alternativeTitles.join(' · ')}
            </p>
          ) : null}
          {result.candidate.overview && (
            <p className="candidate-full-overview">
              {result.candidate.overview}
            </p>
          )}
        </div>
      )}
    </article>
  );
};
