import { Spinner } from '../../design-system/Spinner/Spinner';
import { Surface } from '../../design-system/Surface/Surface';
import './LoadingState.css';

/** Centered "Caricamento…" status block. */
export const LoadingState = () => (
  <Surface className="loading-state" role="status">
    <Spinner />
    Caricamento…
  </Surface>
);
