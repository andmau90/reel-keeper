import { Alert } from '../../design-system/Alert/Alert';

interface ErrorBannerProps {
  message: string;
  /** Shows a dismiss button when provided. */
  onDismiss?: () => void;
}

/** Dismissible danger alert used to surface request failures. */
export const ErrorBanner = ({ message, onDismiss }: ErrorBannerProps) => (
  <Alert tone="danger" className="error-banner" onDismiss={onDismiss}>
    {message}
  </Alert>
);
