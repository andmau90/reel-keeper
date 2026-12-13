import type { ApiActivity } from '@reelkeeper/shared';
import './ActivityHeader.css';

interface ActivityHeaderProps {
  /** Live watcher operations; only the first is named, the rest are counted. */
  activity: ApiActivity;
  /** When false the stream is down and activity is not shown. */
  isConnected: boolean;
}

/** Italian label for a watcher phase. */
const activityLabel = (
  phase: ApiActivity['operations'][number]['phase'],
): string => {
  const labels = {
    analyzing: 'Analisi del video',
    saving: 'Salvataggio metadati e locandine',
    organizing: 'Organizzazione di file e cartelle',
  };
  return labels[phase];
};

/** Top bar showing connection state and the file currently being processed. */
export const ActivityHeader = ({
  activity,
  isConnected,
}: ActivityHeaderProps) => (
  <header className="topbar">
    <span className="breadcrumb">LA TUA COLLEZIONE</span>
    <div className="topbar-status" role="status" aria-live="polite">
      <span
        className={
          !isConnected
            ? 'status-dot'
            : activity.operations.length
              ? 'status-dot busy'
              : 'status-dot online'
        }
      />
      <div className="topbar-activity">
        <span>
          {!isConnected
            ? 'Connessione in attesa'
            : activity.operations[0]
              ? activityLabel(activity.operations[0].phase)
              : 'In attesa di nuovi file'}
          {isConnected &&
            activity.operations.length > 1 &&
            ` · +${activity.operations.length - 1} in corso`}
        </span>
        {isConnected && activity.operations[0] && (
          <span className="activity-file" title={activity.operations[0].path}>
            {activity.operations[0].path}
          </span>
        )}
      </div>
    </div>
  </header>
);
