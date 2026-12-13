import {
  ApiServerInstanceSchema,
  ApiSettingsResponseSchema,
} from '@reelkeeper/shared';
import { requestJson } from '../utils/api';

/** Resolves after one second (the polling interval); rejects if `signal` aborts. */
const delay = (signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, 1000);
    signal.addEventListener('abort', onAbort, { once: true });
  });

/**
 * Requests an approved server restart and polls until a new instance is up.
 * Completes only when the instance ID changed and no settings still require a
 * restart. Throws on abort, or after 90 seconds with the last observed status.
 */
export const restartServer = async (signal: AbortSignal): Promise<void> => {
  const { instanceId } = await requestJson(
    '/api/server/restart',
    ApiServerInstanceSchema,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approved: true }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    },
  );
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), 90_000);
  const waiting = AbortSignal.any([signal, deadline.signal]);
  let lastError = 'Il server precedente è ancora attivo.';
  try {
    while (!waiting.aborted) {
      await delay(waiting);
      try {
        const requestSignal = AbortSignal.any([
          waiting,
          AbortSignal.timeout(3000),
        ]);
        const next = await requestJson(
          '/api/server/instance',
          ApiServerInstanceSchema,
          {
            cache: 'no-store',
            signal: requestSignal,
          },
        );
        // Same instance ID means the old process is still serving.
        if (next.instanceId === instanceId) continue;
        const settings = await requestJson(
          '/api/settings',
          ApiSettingsResponseSchema,
          {
            cache: 'no-store',
            signal: requestSignal,
          },
        );
        if (settings.restartRequired) {
          lastError =
            'La nuova istanza non ha applicato tutte le impostazioni salvate.';
          continue;
        }
        return;
      } catch (error) {
        if (signal.aborted) throw error;
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
  } catch (error) {
    if (signal.aborted) throw error;
    if (!deadline.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
  }
  throw new Error(
    `Riavvio non confermato entro 90 secondi. Controlla i log del server e riprova a caricare la pagina. Ultimo stato: ${lastError}`,
  );
};
