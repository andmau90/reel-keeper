import { useState } from 'react';
import type { ApiInboxItem } from '@reelkeeper/shared';
import { EmptyState } from '../../components/EmptyState/EmptyState';
import { LoadingState } from '../../components/LoadingState/LoadingState';
import { StatusBadge } from '../../components/StatusBadge/StatusBadge';
import { MetadataEditor } from '../../components/metadata/MetadataEditor/MetadataEditor';
import { CandidateCard } from '../../components/detail/CandidateCard/CandidateCard';
import { SourceInfo } from '../../components/detail/SourceInfo/SourceInfo';
import { formatEpisode } from '../../utils/formatters';
import { Button } from '../../design-system/Button/Button';
import { Badge } from '../../design-system/Badge/Badge';
import { Surface } from '../../design-system/Surface/Surface';
import { ConfirmDialog } from '../../design-system/ConfirmDialog/ConfirmDialog';
import { useConfirm } from '../../design-system/ConfirmDialog/useConfirm';
import './DetailPage.css';

interface DetailPageProps {
  item: ApiInboxItem | undefined;
  isLoading: boolean;
  isRematching: boolean;
  acceptingCandidateId: number | null;
  onBack: () => void;
  onRematch: () => void;
  onAccept: (tmdbId: number) => void;
}

const reviewReasonLabel = (reason: string): string => {
  const labels: Record<string, string> = {
    ambiguous_year: "L'anno nel nome del file è ambiguo.",
    missing_year: "L'anno non è presente nel nome del file.",
    multiple_videos: 'La cartella contiene più video e richiede una selezione.',
    no_candidates: 'TMDB non ha restituito risultati.',
    unparseable_filename: 'Il nome del file non è stato riconosciuto.',
    multiple_episodes:
      'Il file contiene più episodi: separalo in file singoli prima di organizzarlo.',
    ambiguous_series:
      'Più serie hanno lo stesso punteggio. Seleziona quella corretta.',
    invalid_episode:
      'Il numero di episodio non è valido: usa S01E01; per gli speciali usa S00E01.',
  };
  return labels[reason] ?? 'Questo elemento richiede una verifica manuale.';
};

export const DetailPage = ({
  item,
  isLoading,
  isRematching,
  acceptingCandidateId,
  onBack,
  onRematch,
  onAccept,
}: DetailPageProps) => {
  const confirmation = useConfirm();
  const [isEditing, setIsEditing] = useState(false);
  if (isLoading) return <LoadingState />;
  if (!item) {
    return (
      <EmptyState
        title="Elemento non trovato"
        description="L'elemento potrebbe essere stato rimosso dalla libreria."
      />
    );
  }

  const canRematch =
    item.videoPath !== null &&
    (item.accepted ||
      ['candidates_found', 'needs_review', 'error'].includes(item.status));

  return (
    <section>
      <Button variant="link" className="back-link" onClick={onBack}>
        <span aria-hidden="true">←</span> Torna alla lista
      </Button>
      <div className="detail-heading">
        <div>
          <span className="page-eyebrow">
            {item.mediaType === 'episode'
              ? 'DETTAGLIO EPISODIO'
              : 'DETTAGLIO FILM'}
          </span>
          <h1>{item.parsedTitle ?? item.sourcePath}</h1>
          {item.mediaType === 'episode' && (
            <p className="muted-copy">
              Serie TV · {formatEpisode(item.season, item.episode)}
            </p>
          )}
          <p className="detail-file">{item.videoPath ?? item.sourcePath}</p>
        </div>
        <div className="detail-actions">
          {!item.accepted && <StatusBadge status={item.status} />}
          <Button
            disabled={!item.videoPath}
            onClick={async () => {
              if (
                isEditing &&
                !(await confirmation.confirm(
                  'Chiudere senza salvare le modifiche ai metadati?',
                ))
              )
                return;
              setIsEditing((current) => !current);
            }}
            type="button"
          >
            {isEditing ? 'Chiudi editor' : 'Modifica metadati'}
          </Button>
          <Button
            variant="primary"
            isLoading={isRematching}
            disabled={!canRematch || isRematching}
            onClick={onRematch}
            type="button"
          >
            {isRematching ? 'Ricerca in corso…' : '↻  Riesegui abbinamento'}
          </Button>
        </div>
      </div>

      <div className="detail-grid">
        <Surface as="section">
          <div className="section-title">
            <div>
              <span className="page-eyebrow">RISULTATI TMDB</span>
              <h2>Candidati</h2>
            </div>
            <Badge>{item.candidates.length} RISULTATI</Badge>
          </div>
          {item.candidates.length === 0 ? (
            <p className="muted-copy">
              {item.reviewReason
                ? reviewReasonLabel(item.reviewReason)
                : 'Nessun candidato disponibile. Prova a rieseguire la ricerca.'}
            </p>
          ) : (
            <div className="candidate-list">
              {item.candidates.map((result, index) => (
                <CandidateCard
                  key={result.candidate.id}
                  result={result}
                  rank={index + 1}
                  isAccepted={item.acceptedTmdbId === result.candidate.id}
                  canAccept={Boolean(item.videoPath)}
                  acceptingCandidateId={acceptingCandidateId}
                  onAccept={onAccept}
                />
              ))}
            </div>
          )}
        </Surface>

        <SourceInfo item={item} />
      </div>
      {isEditing && item.videoPath && (
        <MetadataEditor item={item} onCancel={() => setIsEditing(false)} />
      )}
      {confirmation.message !== null && (
        <ConfirmDialog
          message={confirmation.message}
          onCancel={() => confirmation.respond(false)}
          onConfirm={() => confirmation.respond(true)}
        />
      )}
    </section>
  );
};
