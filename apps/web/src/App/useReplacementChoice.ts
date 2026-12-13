import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiReplacementPreview } from '@reelkeeper/shared';

/** User decision on a replacement comparison. */
export type ReplacementChoice = 'keep_original' | 'replace' | 'cancel';

/**
 * Asynchronously collects the user's decision on a replacement comparison.
 * `choose` opens the dialog via `preview` and resolves on `respond`; a second
 * concurrent request, or unmounting, resolves as `cancel`.
 */
export const useReplacementChoice = () => {
  const [preview, setPreview] = useState<ApiReplacementPreview | null>(null);
  const resolveRef = useRef<((choice: ReplacementChoice) => void) | null>(null);

  useEffect(
    () => () => {
      resolveRef.current?.('cancel');
      resolveRef.current = null;
    },
    [],
  );

  const choose = useCallback(
    (comparison: ApiReplacementPreview): Promise<ReplacementChoice> => {
      if (resolveRef.current) return Promise.resolve('cancel');
      return new Promise((resolve) => {
        resolveRef.current = resolve;
        setPreview(comparison);
      });
    },
    [],
  );

  const respond = useCallback((choice: ReplacementChoice) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setPreview(null);
    resolve?.(choice);
  }, []);

  return { preview, choose, respond };
};
