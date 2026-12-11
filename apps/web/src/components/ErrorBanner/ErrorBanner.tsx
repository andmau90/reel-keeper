import { Alert } from '../../design-system/Alert/Alert';

interface ErrorBannerProps {
  message: string;
  onDismiss?: () => void;
}

export const ErrorBanner = ({ message, onDismiss }: ErrorBannerProps) => (
  <Alert tone="danger" className="error-banner" onDismiss={onDismiss}>
    {message}
  </Alert>
);
