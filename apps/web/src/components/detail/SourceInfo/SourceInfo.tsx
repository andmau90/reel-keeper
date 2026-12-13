import type { ApiInboxItem } from '@reelkeeper/shared';
import { formatDate } from '../../../utils/formatters';
import { Surface } from '../../../design-system/Surface/Surface';
import { Alert } from '../../../design-system/Alert/Alert';
import './SourceInfo.css';

interface SourceInfoProps {
  item: ApiInboxItem;
}

/** Sidebar summarising the detected source file and the 90% auto-organize rule. */
export const SourceInfo = ({ item }: SourceInfoProps) => (
  <Surface as="aside" className="file-info">
    <span className="page-eyebrow">SORGENTE</span>
    <h2>File rilevato</h2>
    <div className="info-row">
      <span>Percorso</span>
      <strong>{item.sourcePath}</strong>
    </div>
    <div className="info-row">
      <span>Anno rilevato</span>
      <strong>{item.parsedYear ?? 'Non specificato'}</strong>
    </div>
    <div className="info-row">
      <span>Ultimo aggiornamento</span>
      <strong>{formatDate(item.updatedAt)}</strong>
    </div>
    {item.errorMessage && <Alert tone="danger">{item.errorMessage}</Alert>}
    <Alert className="safety-note">
      Sopra il 90% il video viene organizzato automaticamente con NFO e
      locandine. Le operazioni sono registrate nella Cronologia.
    </Alert>
  </Surface>
);
