import type { ApiHistoryBatch } from '@reelkeeper/shared';
import { formatDate } from '../../../utils/formatters';
import { Button } from '../../../design-system/Button/Button';
import { Surface } from '../../../design-system/Surface/Surface';
import { Alert } from '../../../design-system/Alert/Alert';
import './HistoryBatchCard.css';

interface HistoryBatchCardProps {
  batch: ApiHistoryBatch;
  /** This batch has an undo in flight. */
  isUndoing: boolean;
  onUndo: (batch: ApiHistoryBatch) => void;
}

/** Italian label for a batch status. */
const historyStatus = (status: ApiHistoryBatch['status']): string => {
  const labels: Record<ApiHistoryBatch['status'], string> = {
    pending: 'In attesa',
    completed: 'Completata',
    failed: 'Errore',
    partial_failure: 'Completata parzialmente',
    undoing: 'Annullamento in corso',
    partial_undo: 'Annullata parzialmente',
    undone: 'Annullata',
  };
  return labels[status];
};

/** Italian label for a file operation type. */
const operationLabel = (
  type: ApiHistoryBatch['operations'][number]['type'],
): string => {
  const labels: Record<typeof type, string> = {
    mkdir: 'Creazione cartella',
    move: 'Spostamento',
    rename: 'Rinomina',
    write_nfo: 'Scrittura NFO',
    write_image: 'Scrittura immagine',
  };
  return labels[type];
};

/** A batch of recorded file operations. Undo is offered only for completed or partially undone batches. */
export const HistoryBatchCard = ({
  batch,
  isUndoing,
  onUndo,
}: HistoryBatchCardProps) => (
  <Surface as="article" className="history-card">
    <div className="history-card-heading">
      <div>
        <span className="page-eyebrow">{historyStatus(batch.status)}</span>
        <h2>{formatDate(batch.createdAt)}</h2>
      </div>
      <Button
        isLoading={isUndoing}
        disabled={
          isUndoing ||
          (batch.status !== 'completed' && batch.status !== 'partial_undo')
        }
        onClick={() => onUndo(batch)}
        type="button"
      >
        {isUndoing ? 'Annullamento…' : 'Annulla'}
      </Button>
    </div>
    <ul>
      {batch.operations.map((operation, index) => (
        <li key={`${operation.type}-${operation.destinationPath}-${index}`}>
          <strong>{operationLabel(operation.type)}</strong>
          <span>
            {operation.sourcePath ? `${operation.sourcePath} → ` : ''}
            {operation.destinationPath}
          </span>
        </li>
      ))}
    </ul>
    {batch.errorMessage && <Alert tone="danger">{batch.errorMessage}</Alert>}
  </Surface>
);
