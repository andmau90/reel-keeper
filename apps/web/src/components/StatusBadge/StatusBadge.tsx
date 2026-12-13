import type { ApiInboxItem } from '@reelkeeper/shared';
import { Badge } from '../../design-system/Badge/Badge';

interface StatusBadgeProps {
  status: ApiInboxItem['status'];
}

/** Italian label for an inbox status. */
const statusLabel = (status: ApiInboxItem['status']): string => {
  const labels: Record<ApiInboxItem['status'], string> = {
    observing: 'In osservazione',
    queued: 'In coda',
    processing: 'Analisi',
    candidates_found: 'Da verificare',
    needs_review: 'Revisione',
    error: 'Errore',
    missing: 'Non trovato',
    organized: 'Già organizzato',
  };
  return labels[status];
};

/** Badge for an inbox item status; the tone reflects how much attention it needs. */
export const StatusBadge = ({ status }: StatusBadgeProps) => (
  <Badge
    tone={
      status === 'error'
        ? 'danger'
        : status === 'organized'
          ? 'success'
          : status === 'needs_review' || status === 'candidates_found'
            ? 'warning'
            : status === 'processing' || status === 'queued'
              ? 'info'
              : 'neutral'
    }
    className={`status-badge status-${status}`}
  >
    <span className="status-dot" />
    {statusLabel(status)}
  </Badge>
);
