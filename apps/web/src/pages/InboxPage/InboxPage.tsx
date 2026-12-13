import type { ApiInboxItem } from '@reelkeeper/shared';
import { useState } from 'react';
import { EmptyState } from '../../components/EmptyState/EmptyState';
import { LoadingState } from '../../components/LoadingState/LoadingState';
import { PageHeading } from '../../components/PageHeading/PageHeading';
import { StatusBadge } from '../../components/StatusBadge/StatusBadge';
import { formatEpisode } from '../../utils/formatters';
import { Button } from '../../design-system/Button/Button';
import { Badge } from '../../design-system/Badge/Badge';
import { Surface } from '../../design-system/Surface/Surface';
import { TextInput } from '../../design-system/TextInput/TextInput';
import './InboxPage.css';

interface InboxPageProps {
  items: ApiInboxItem[];
  isLoading: boolean;
  onOpen: (id: string) => void;
  /** Shows the "Riprova tutti gli errori" button when provided. */
  onRetry?: () => void;
}

/**
 * Route page listing inbox items that still need work (not missing, organized
 * or accepted), newest first, with text and status filtering done client-side.
 */
export const InboxPage = ({
  items,
  isLoading,
  onOpen,
  onRetry,
}: InboxPageProps) => {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | 'error' | 'needs_review'>('all');
  const visibleItems = items
    .filter(
      (item) =>
        item.status !== 'missing' &&
        item.status !== 'organized' &&
        !item.accepted,
    )
    .filter((item) =>
      `${item.parsedTitle ?? ''} ${item.sourcePath}`
        .toLowerCase()
        .includes(query.toLowerCase()),
    )
    .filter((item) => status === 'all' || item.status === status)
    .slice()
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));

  return (
    <section>
      <PageHeading
        eyebrow="CENTRO OPERATIVO"
        title="Inbox"
        description="Sopra il 90% il film viene accettato e organizzato automaticamente. Gli altri risultati richiedono revisione."
      >
        <Badge>{visibleItems.length} ELEMENTI</Badge>
        {onRetry && (
          <Button variant="secondary" onClick={onRetry}>
            Riprova tutti gli errori
          </Button>
        )}
      </PageHeading>
      <div className="inbox-toolbar">
        <TextInput
          aria-label="Cerca nella inbox"
          placeholder="Cerca titolo o file"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {(['all', 'error', 'needs_review'] as const).map((value) => (
          <Button
            key={value}
            variant={status === value ? 'primary' : 'secondary'}
            onClick={() => setStatus(value)}
          >
            {value === 'all'
              ? 'Tutti'
              : value === 'error'
                ? 'Errori'
                : 'Da revisionare'}
          </Button>
        ))}
      </div>
      {isLoading ? (
        <LoadingState />
      ) : visibleItems.length === 0 ? (
        <EmptyState
          title="La tua inbox è vuota"
          description="Film ed episodi non ancora organizzati appariranno qui dopo che il file sarà stabile."
        />
      ) : (
        <Surface padding="none" className="inbox-list">
          {visibleItems.map((item, index) => (
            <Button
              variant="ghost"
              className="inbox-row"
              key={item.id}
              onClick={() => onOpen(item.id)}
              type="button"
            >
              <span className="row-index">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span className="file-mark" aria-hidden="true">
                ▶
              </span>
              <span className="inbox-row-main">
                <span className="row-title">
                  {item.parsedTitle ?? item.sourcePath}
                  {item.mediaType === 'episode' &&
                    ` · ${formatEpisode(item.season, item.episode)}`}
                </span>
                <span className="row-subtitle">{item.sourcePath}</span>
              </span>
              <StatusBadge status={item.status} />
              <span className="row-candidates">
                {item.candidates.length > 0
                  ? `${item.candidates.length} candidati`
                  : '—'}
              </span>
              <span className="row-chevron" aria-hidden="true">
                ›
              </span>
            </Button>
          ))}
        </Surface>
      )}
    </section>
  );
};
