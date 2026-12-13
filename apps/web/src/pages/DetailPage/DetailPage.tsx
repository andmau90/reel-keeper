import { useState } from 'react';
import type { ApiInboxItem } from '@reelkeeper/shared';
import { EmptyState } from '../../components/EmptyState/EmptyState';
import { LoadingState } from '../../components/LoadingState/LoadingState';
import { StatusBadge } from '../../components/StatusBadge/StatusBadge';
import { MetadataEditor } from '../../components/metadata/MetadataEditor/MetadataEditor';
import { CandidateCard } from '../../components/detail/CandidateCard/CandidateCard';
import { SourceInfo } from '../../components/detail/SourceInfo/SourceInfo';
import { VideoFileInfoBox } from '../../components/detail/VideoFileInfoBox/VideoFileInfoBox';
import { formatEpisode } from '../../utils/formatters';
import { fileKindLabel, findPosterPath, isImagePath, mediaUrl } from './media';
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
  associatedFiles: string[];
  fallbackPosterUrl?: string | null;
  isDeletingFiles: boolean;
  acceptingCandidateId: number | null;
  isDeletingMovie: boolean;
  movieDeletionEnabled: boolean;
  isResolvingVideos: boolean;
  onBack: () => void;
  onRematch: () => void;
  onSelectVideos: () => void;
  onDeleteFiles: (paths: string[]) => void;
  onDeleteMovie: () => void;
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
    ambiguous_match:
      'Più film hanno lo stesso punteggio. Seleziona quello corretto.',
    unsupported_episode_numbering:
      'Numerazione non supportata (data o episodio assoluto): rinomina il file come S01E01 e riesegui l’abbinamento.',
    invalid_episode:
      'Il numero di episodio non è valido: usa S01E01; per gli speciali usa S00E01.',
  };
  return labels[reason] ?? 'Questo elemento richiede una verifica manuale.';
};

export const DetailPage = ({
  item,
  isLoading,
  isRematching,
  associatedFiles,
  fallbackPosterUrl = null,
  isDeletingFiles,
  acceptingCandidateId,
  isDeletingMovie,
  movieDeletionEnabled,
  isResolvingVideos,
  onBack,
  onRematch,
  onSelectVideos,
  onDeleteFiles,
  onDeleteMovie,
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

  const posterPath = findPosterPath(associatedFiles);
  const posterUrl = posterPath ? mediaUrl(posterPath) : fallbackPosterUrl;
  const canRematch =
    item.videoPath !== null &&
    (item.accepted ||
      ['organized', 'candidates_found', 'needs_review', 'error'].includes(
        item.status,
      ));

  return (
    <section>
      <Button variant="link" className="back-link" onClick={onBack}>
        <span aria-hidden="true">←</span> Torna alla lista
      </Button>
      <div className="detail-heading">
        <div className="detail-identity">
          {posterUrl && (
            <img className="detail-poster" src={posterUrl} alt="Locandina" />
          )}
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
          {movieDeletionEnabled &&
            item.mediaType === 'movie' &&
            item.videoPath && (
              <Button
                variant="danger"
                isLoading={isDeletingMovie}
                disabled={isDeletingMovie}
                onClick={onDeleteMovie}
                type="button"
              >
                {isDeletingMovie ? 'Spostamento…' : 'Elimina'}
              </Button>
            )}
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
            <>
              <p className="muted-copy">
                {item.reviewReason
                  ? reviewReasonLabel(item.reviewReason)
                  : item.status === 'organized'
                    ? 'Film già organizzato: non è stato cercato su TMDB. Usa «Riesegui abbinamento» per cercare i candidati.'
                    : 'Nessun candidato disponibile. Prova a rieseguire la ricerca.'}
              </p>
              {item.reviewReason === 'multiple_videos' && !item.videoPath && (
                <Button
                  variant="primary"
                  isLoading={isResolvingVideos}
                  disabled={isResolvingVideos}
                  onClick={onSelectVideos}
                  type="button"
                >
                  Seleziona video
                </Button>
              )}
            </>
          ) : (
            <div className="candidate-list">
              {item.candidates.map((result, index) => (
                <CandidateCard
                  key={result.candidate.id}
                  result={result}
                  rank={index + 1}
                  isAccepted={item.acceptedTmdbId === result.candidate.id}
                  canReorganize={Boolean(
                    item.videoPath && !item.videoPath.includes('/'),
                  )}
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
      {item.videoPath && <VideoFileInfoBox videoPath={item.videoPath} />}
      <Surface as="section" className="associated-files">
        <div className="section-title">
          <div>
            <span className="page-eyebrow">LIBRERIA</span>
            <h2>File associati</h2>
          </div>
        </div>
        {associatedFiles.length === 0 ? (
          <p className="muted-copy">Nessun file associato a questo video.</p>
        ) : (
          <ul className="associated-file-list">
            {associatedFiles.map((path) => (
              <li key={path}>
                <span className="associated-preview" aria-hidden="true">
                  {isImagePath(path) ? (
                    <img
                      src={mediaUrl(path)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <span className="associated-kind">
                      {fileKindLabel(path)}
                    </span>
                  )}
                </span>
                <span className="associated-path">{path}</span>
                <Button
                  variant="danger"
                  size="icon"
                  disabled={isDeletingFiles}
                  onClick={() => onDeleteFiles([path])}
                  aria-label={`Elimina ${path === item.videoPath ? (item.mediaType === 'episode' ? 'episodio' : 'film') : 'file'} ${path}`}
                  title="Elimina"
                  type="button"
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6" />
                  </svg>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Surface>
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
