import './EmptyState.css';

interface EmptyStateProps {
  title: string;
  description: string;
}

export const EmptyState = ({ title, description }: EmptyStateProps) => (
  <div className="empty-state">
    <div className="empty-mark" aria-hidden="true">
      ◈
    </div>
    <h2>{title}</h2>
    <p>{description}</p>
  </div>
);
