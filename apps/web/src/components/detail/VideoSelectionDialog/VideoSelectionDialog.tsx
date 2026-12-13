import type { ApiVideoSelectionPreview } from '@reelkeeper/shared';
import { Button } from '../../../design-system/Button/Button';
import { Dialog } from '../../../design-system/Dialog/Dialog';
import { ReplaceSideCard } from '../ReplaceSideCard/ReplaceSideCard';
import './VideoSelectionDialog.css';

interface VideoSelectionDialogProps {
  preview: ApiVideoSelectionPreview;
  onCancel: () => void;
  /** Keeps the left video and trashes the right one. */
  onKeepLeft: () => void;
  /** Keeps the right video and trashes the left one. */
  onKeepRight: () => void;
  /** Moves the right video into a new folder and keeps both. */
  onSplit: () => void;
}

/**
 * Dialog shown when a folder holds two videos. Each choice moves a video (and
 * its linked files) to the recoverable trash, or splits them into two folders.
 */
export const VideoSelectionDialog = ({
  preview,
  onCancel,
  onKeepLeft,
  onKeepRight,
  onSplit,
}: VideoSelectionDialogProps) => (
  <Dialog
    size="wide"
    title="La cartella contiene più video"
    onCancel={onCancel}
    actions={
      <>
        <Button onClick={onCancel}>Annulla</Button>
        <Button onClick={onKeepLeft}>Mantieni sinistra</Button>
        <Button onClick={onKeepRight}>Mantieni destra</Button>
        <Button variant="primary" onClick={onSplit}>
          Dividi in due cartelle
        </Button>
      </>
    }
  >
    <p className="video-selection-dialog__intro">
      Nella cartella «{preview.folderPath}» ci sono due video. Confrontali e
      scegli come procedere.
    </p>
    <div className="video-selection-dialog__columns">
      <ReplaceSideCard
        variant="original"
        side={preview.left}
        other={preview.right}
        episodeLabel={null}
        labels={{
          heading: 'SINISTRA',
          badge: 'Primo video',
          accessibleName: 'Video sinistro',
        }}
      />
      <ReplaceSideCard
        variant="new"
        side={preview.right}
        other={preview.left}
        episodeLabel={null}
        labels={{
          heading: 'DESTRA',
          badge: 'Secondo video',
          accessibleName: 'Video destro',
        }}
      />
    </div>
    <ul className="video-selection-dialog__legend">
      <li>
        <strong>Mantieni sinistra</strong>: sposta il video di destra e i suoi
        file collegati nel cestino recuperabile.
      </li>
      <li>
        <strong>Mantieni destra</strong>: sposta il video di sinistra e i suoi
        file collegati nel cestino recuperabile.
      </li>
      <li>
        <strong>Dividi in due cartelle</strong>: sposta il video di destra e i
        suoi file collegati in una nuova cartella; ogni film verrà abbinato e
        rinominato separatamente.
      </li>
      <li>Potrai annullare l’operazione dalla Cronologia.</li>
    </ul>
  </Dialog>
);
