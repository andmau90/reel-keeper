import type { ApiInboxItem } from '@reelkeeper/shared';
import { EmptyState } from '../../components/EmptyState/EmptyState';
import { LoadingState } from '../../components/LoadingState/LoadingState';
import { PageHeading } from '../../components/PageHeading/PageHeading';
import { StatusBadge } from '../../components/StatusBadge/StatusBadge';
import { formatEpisode } from '../../utils/formatters';
import { Button } from '../../design-system/Button/Button';
import { Badge } from '../../design-system/Badge/Badge';
import { Surface } from '../../design-system/Surface/Surface';
import './InboxPage.css';

interface InboxPageProps {
  items: ApiInboxItem[];
  isLoading: boolean;
  onOpen: (id: string) => void;
}

export const InboxPage = ({ items, isLoading, onOpen }: InboxPageProps) => {
  const visibleItems = items
    .filter(
      (item) =>
        item.status !== 'missing' &&
        item.status !== 'organized' &&
        !item.accepted,
    )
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
      </PageHeading>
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
