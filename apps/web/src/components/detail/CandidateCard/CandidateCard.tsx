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
  onAccept,
}: CandidateCardProps) => (
  <article className="candidate-row">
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
      {result.candidate.overview && (
        <p className="candidate-overview">{result.candidate.overview}</p>
      )}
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
  </article>
);
