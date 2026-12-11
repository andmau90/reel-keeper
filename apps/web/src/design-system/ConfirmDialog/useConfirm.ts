import { useCallback, useEffect, useRef, useState } from 'react';

export const useConfirm = () => {
  const [message, setMessage] = useState<string | null>(null);
  const resolveRef = useRef<((confirmed: boolean) => void) | null>(null);

  useEffect(
    () => () => {
      resolveRef.current?.(false);
      resolveRef.current = null;
    },
    [],
  );

  const confirm = useCallback((question: string): Promise<boolean> => {
    if (resolveRef.current) return Promise.resolve(false);
    return new Promise((resolve) => {
      resolveRef.current = resolve;
      setMessage(question);
    });
  }, []);

  const respond = useCallback((confirmed: boolean) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setMessage(null);
    resolve?.(confirmed);
  }, []);

  return { message, confirm, respond };
};
