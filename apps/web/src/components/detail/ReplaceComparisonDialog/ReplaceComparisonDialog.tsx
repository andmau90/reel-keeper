import type { ApiReplacementPreview } from '@reelkeeper/shared';
import { Button } from '../../../design-system/Button/Button';
import { Dialog } from '../../../design-system/Dialog/Dialog';
import { ReplaceSideCard } from '../ReplaceSideCard/ReplaceSideCard';
import './ReplaceComparisonDialog.css';

interface ReplaceComparisonDialogProps {
  preview: ApiReplacementPreview;
  /** Season/episode label appended to titles, or null for movies. */
  episodeLabel: string | null;
  onCancel: () => void;
  /** Accepts the left side: keeps the original and trashes the new copy. */
  onAcceptLeft: () => void;
  /** Accepts the right side: trashes the original and keeps the new copy. */
  onAcceptRight: () => void;
}

/**
 * Side-by-side comparison shown when the destination already exists. Nothing is
 * changed until the user picks a side; both outcomes are recoverable from the history.
 */
export const ReplaceComparisonDialog = ({
  preview,
  episodeLabel,
  onCancel,
  onAcceptLeft,
  onAcceptRight,
}: ReplaceComparisonDialogProps) => (
  <Dialog
    size="wide"
    title="Destinazione già occupata"
    onCancel={onCancel}
    actions={
      <>
        <Button onClick={onCancel}>Annulla</Button>
        <Button onClick={onAcceptLeft}>Accetta sinistra</Button>
        <Button variant="primary" onClick={onAcceptRight}>
          Accetta destra
        </Button>
      </>
    }
  >
    <p className="replace-dialog__intro">
      {preview.mediaType === 'episode'
        ? 'Esiste già una copia di questo episodio.'
        : 'Esiste già una copia di questo film.'}{' '}
      A sinistra l’originale in libreria, a destra la nuova copia.
    </p>
    <div className="replace-dialog__columns">
      <ReplaceSideCard
        variant="original"
        side={preview.existing}
        other={preview.incoming}
        episodeLabel={episodeLabel}
      />
      <ReplaceSideCard
        variant="new"
        side={preview.incoming}
        other={preview.existing}
        episodeLabel={episodeLabel}
      />
    </div>
    <ul className="replace-dialog__legend">
      <li>
        <strong>Accetta sinistra</strong>: mantieni l’originale e sposta la
        nuova copia nel cestino recuperabile.
      </li>
      <li>
        <strong>Accetta destra</strong>: sposta l’originale nel cestino
        recuperabile e usa la nuova copia.
      </li>
      <li>Potrai annullare entrambe le operazioni dalla Cronologia.</li>
    </ul>
  </Dialog>
);
