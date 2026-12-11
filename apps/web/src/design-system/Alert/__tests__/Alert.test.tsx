// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Alert } from '../Alert';

it('announces errors assertively and supports accessible dismissal', () => {
  const onDismiss = vi.fn();
  const { rerender } = render(
    <Alert tone="danger" onDismiss={onDismiss}>
      Errore API
    </Alert>,
  );
  expect(screen.getByRole('alert')).toHaveTextContent('Errore API');
  fireEvent.click(screen.getByRole('button', { name: 'Chiudi avviso' }));
  expect(onDismiss).toHaveBeenCalledOnce();
  rerender(<Alert tone="success">Salvato</Alert>);
  expect(screen.getByRole('status')).toHaveTextContent('Salvato');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
