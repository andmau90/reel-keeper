// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  ApiHistoryBatchSchema,
  type ApiHistoryBatch,
} from '@reelkeeper/shared';
import { HistoryBatchCard } from '../HistoryBatchCard';

const batch: ApiHistoryBatch = {
  id: '4b104e2c-8e42-4bc2-8d62-45b1aa12d0c8',
  status: 'completed',
  createdAt: '2025-01-01T10:00:00.000Z',
  completedAt: '2025-01-01T10:00:01.000Z',
  undoneAt: null,
  errorMessage: null,
  operations: [],
};

describe('HistoryBatchCard', () => {
  it.each([
    ['pending', 'In attesa', false],
    ['completed', 'Completata', true],
    ['failed', 'Errore', false],
    ['partial_failure', 'Completata parzialmente', false],
    ['undoing', 'Annullamento in corso', false],
    ['partial_undo', 'Annullata parzialmente', true],
    ['undone', 'Annullata', false],
  ])(
    'preserves the %s label and undo availability',
    (status, label, canUndo) => {
      render(
        <HistoryBatchCard
          batch={ApiHistoryBatchSchema.parse({ ...batch, status })}
          isUndoing={false}
          onUndo={vi.fn()}
        />,
      );
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Annulla' })).toHaveProperty(
        'disabled',
        !canUndo,
      );
    },
  );

  it('renders every operation label and forwards undo to its owner', () => {
    const operations: ApiHistoryBatch['operations'] = [
      {
        type: 'mkdir',
        sourcePath: null,
        destinationPath: 'movie',
        status: 'completed',
      },
      {
        type: 'move',
        sourcePath: 'video.mkv',
        destinationPath: 'movie/video.mkv',
        status: 'completed',
      },
      {
        type: 'rename',
        sourcePath: 'movie/old.nfo',
        destinationPath: 'movie/video.nfo',
        status: 'completed',
      },
      {
        type: 'write_nfo',
        sourcePath: null,
        destinationPath: 'movie/video.nfo',
        status: 'completed',
      },
      {
        type: 'write_image',
        sourcePath: null,
        destinationPath: 'movie/poster.jpg',
        status: 'completed',
      },
    ];
    const current = { ...batch, operations };
    const onUndo = vi.fn();
    const { rerender } = render(
      <HistoryBatchCard batch={current} isUndoing={false} onUndo={onUndo} />,
    );
    for (const label of [
      'Creazione cartella',
      'Spostamento',
      'Rinomina',
      'Scrittura NFO',
      'Scrittura immagine',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByText('video.mkv → movie/video.mkv')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    expect(onUndo).toHaveBeenCalledWith(current);

    rerender(<HistoryBatchCard batch={current} isUndoing onUndo={onUndo} />);
    expect(
      screen.getByRole('button', { name: 'Annullamento…' }),
    ).toBeDisabled();
  });
});
