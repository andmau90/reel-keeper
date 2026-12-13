// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Dialog } from '../Dialog';
import { mockDialog } from '../../../test-utils/mockDialog';

describe('Dialog', () => {
  beforeEach(mockDialog);

  it('labels the modal, focuses the first action and restores focus', () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();
    const onCancel = vi.fn();
    const { unmount } = render(
      <Dialog
        title="Confronto"
        actions={
          <>
            <button type="button">Annulla</button>
            <button type="button">Procedi</button>
          </>
        }
        onCancel={onCancel}
      >
        Dettagli
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Confronto' });
    expect(dialog).toHaveAccessibleDescription('Dettagli');
    expect(screen.getByRole('button', { name: 'Annulla' })).toHaveFocus();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onCancel).toHaveBeenCalledOnce();
    unmount();
    expect(trigger).toHaveFocus();
    trigger.remove();
  });
});
