import { restartServer } from '../restart-server';

const original = '00000000-0000-4000-8000-000000000001';
const replacement = '00000000-0000-4000-8000-000000000002';
const values = {
  libraryRoot: '/media/movies',
  pollIntervalSeconds: 5,
  stabilitySeconds: 15,
  tmdbTokenConfigured: true,
};
const settings = {
  active: values,
  saved: values,
  restartRequired: false,
  tokenChangePending: false,
  canChangeLibrary: false,
  dataDirectory: '/app/data',
  listenHost: '127.0.0.1',
  listenPort: 3000,
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe('restartServer', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('waits through the old instance, connection failures and unapplied settings before accepting a new instance', async () => {
    vi.useFakeTimers();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ instanceId: original }, 202))
      .mockResolvedValueOnce(json({ instanceId: original }))
      .mockRejectedValueOnce(new TypeError('Connection refused'))
      .mockResolvedValueOnce(json({ instanceId: replacement }))
      .mockResolvedValueOnce(json({ ...settings, restartRequired: true }))
      .mockResolvedValueOnce(json({ instanceId: replacement }))
      .mockResolvedValueOnce(json(settings));
    vi.stubGlobal('fetch', fetch);
    const done = vi.fn();
    const task = restartServer(new AbortController().signal).then(done);
    await vi.advanceTimersByTimeAsync(3000);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    await task;
    expect(done).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      '/api/server/restart',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ approved: true }),
      }),
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports an explicit timeout instead of treating the old instance as a successful restart', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => json({ instanceId: original })),
    );
    const task = restartServer(new AbortController().signal);
    const assertion = expect(task).rejects.toThrow(
      'Riavvio non confermato entro 90 secondi',
    );
    await vi.advanceTimersByTimeAsync(90_000);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not retry a rejected restart request', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(json({ error: 'Riavvio non disponibile.' }, 503));
    vi.stubGlobal('fetch', fetch);
    await expect(restartServer(new AbortController().signal)).rejects.toThrow(
      'Riavvio non disponibile.',
    );
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('cancels waiting and clears timers when the owning component unmounts', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => json({ instanceId: original })),
    );
    const controller = new AbortController();
    const task = restartServer(controller.signal);
    const assertion = expect(task).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(1000);
    controller.abort();
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });
});
