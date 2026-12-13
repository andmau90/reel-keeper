import { useEffect, useState } from 'react';
import {
  ApiHistoryResponseSchema,
  ApiHistoryUndoResponseSchema,
  type ApiHistoryBatch,
} from '@reelkeeper/shared';
import { EmptyState } from '../../components/EmptyState/EmptyState';
import { ErrorBanner } from '../../components/ErrorBanner/ErrorBanner';
import { LoadingState } from '../../components/LoadingState/LoadingState';
import { PageHeading } from '../../components/PageHeading/PageHeading';
import { HistoryBatchCard } from '../../components/history/HistoryBatchCard/HistoryBatchCard';
import { errorMessage, requestJson } from '../../utils/api';
import { Button } from '../../design-system/Button/Button';
import { ConfirmDialog } from '../../design-system/ConfirmDialog/ConfirmDialog';
import { useConfirm } from '../../design-system/ConfirmDialog/useConfirm';

/**
 * Route page listing recorded file-operation batches. Undo asks for
 * confirmation and is sent with `approved: true`; the server refuses to
 * overwrite files changed afterwards. The list is fetched once and on demand.
 */
export const HistoryPage = () => {
  const confirmation = useConfirm();
  const [batches, setBatches] = useState<ApiHistoryBatch[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    try {
      const history = await requestJson(
        '/api/history',
        ApiHistoryResponseSchema,
      );
      setBatches(history.batches);
      setError(null);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const undo = async (batch: ApiHistoryBatch) => {
    if (
      !(await confirmation.confirm(
        "Annullare questa operazione? I file modificati dopo l'operazione non verranno sovrascritti.",
      ))
    ) {
      return;
    }
    setUndoingId(batch.id);
    try {
      await requestJson(
        `/api/history/${encodeURIComponent(batch.id)}/undo`,
        ApiHistoryUndoResponseSchema,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ approved: true }),
        },
      );
      await refresh();
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setUndoingId(null);
    }
  };

  return (
    <section>
      <PageHeading
        eyebrow="ATTIVITÀ"
        title="Cronologia"
        description="Modifiche ai file registrate da ReelKeeper, con annullamento protetto."
      >
        <Button onClick={() => void refresh()} type="button">
          Aggiorna
        </Button>
      </PageHeading>
      {error && <ErrorBanner message={error} />}
      {isLoading ? (
        <LoadingState />
      ) : batches.length === 0 ? (
        <EmptyState
          title="Nessuna operazione registrata"
          description="Le modifiche approvate ai file appariranno qui."
        />
      ) : (
        <div className="history-list">
          {batches.map((batch) => (
            <HistoryBatchCard
              key={batch.id}
              batch={batch}
              isUndoing={undoingId === batch.id}
              onUndo={(selectedBatch) => void undo(selectedBatch)}
            />
          ))}
        </div>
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
