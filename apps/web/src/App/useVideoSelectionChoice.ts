import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ApiVideoSelectionAction,
  ApiVideoSelectionPreview,
} from '@reelkeeper/shared';

/** User decision on a video selection: an API action, or `cancel`. */
export type VideoSelectionChoice = ApiVideoSelectionAction | 'cancel';

/**
 * Asynchronously collects the user's choice between a folder's two videos.
 * `choose` opens the dialog via `preview` and resolves on `respond`; a second
 * concurrent request, or unmounting, resolves as `cancel`.
 */
export const useVideoSelectionChoice = () => {
  const [preview, setPreview] = useState<ApiVideoSelectionPreview | null>(null);
  const resolveRef = useRef<((choice: VideoSelectionChoice) => void) | null>(
    null,
  );

  useEffect(
    () => () => {
      resolveRef.current?.('cancel');
      resolveRef.current = null;
    },
    [],
  );

  const choose = useCallback(
    (comparison: ApiVideoSelectionPreview): Promise<VideoSelectionChoice> => {
      if (resolveRef.current) return Promise.resolve('cancel');
      return new Promise((resolve) => {
        resolveRef.current = resolve;
        setPreview(comparison);
      });
    },
    [],
  );

  const respond = useCallback((choice: VideoSelectionChoice) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setPreview(null);
    resolve?.(choice);
  }, []);

  return { preview, choose, respond };
};
