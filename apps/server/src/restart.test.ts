import { createServer } from './index.js';

describe('supervised restart API', () => {
  it('acknowledges the current instance before calling restart and rejects duplicates', async () => {
    const restart = vi.fn(async () => {});
    const server = createServer({ restart });
    try {
      const instance = await server.inject({
        method: 'GET',
        url: '/api/server/instance',
      });
      expect(instance.headers['cache-control']).toBe('no-store');
      const invalid = await server.inject({
        method: 'POST',
        url: '/api/server/restart',
        payload: { approved: false },
      });
      expect(invalid.statusCode).toBe(400);
      expect(restart).not.toHaveBeenCalled();
      const response = await server.inject({
        method: 'POST',
        url: '/api/server/restart',
        payload: { approved: true },
      });
      expect(response.statusCode).toBe(202);
      expect(response.json()).toEqual(instance.json());
      await new Promise((resolve) => setImmediate(resolve));
      expect(restart).toHaveBeenCalledOnce();
      const duplicate = await server.inject({
        method: 'POST',
        url: '/api/server/restart',
        payload: { approved: true },
      });
      expect(duplicate.statusCode).toBe(409);
      expect(restart).toHaveBeenCalledOnce();
    } finally {
      await server.close();
    }
  });

  it('refuses restart without a supervisor and assigns a new ID to each instance', async () => {
    const first = createServer();
    const second = createServer();
    try {
      const response = await first.inject({
        method: 'POST',
        url: '/api/server/restart',
        payload: { approved: true },
      });
      expect(response.statusCode).toBe(503);
      const a = await first.inject({
        method: 'GET',
        url: '/api/server/instance',
      });
      const b = await second.inject({
        method: 'GET',
        url: '/api/server/instance',
      });
      expect(a.json().instanceId).not.toBe(b.json().instanceId);
    } finally {
      await first.close();
      await second.close();
    }
  });

  it('requires approval before resetting the database', async () => {
    const resetDatabase = vi.fn(async () => {});
    const server = createServer({ resetDatabase });
    try {
      const invalid = await server.inject({
        method: 'POST',
        url: '/api/server/database',
        payload: { approved: false },
      });
      expect(invalid.statusCode).toBe(400);
      expect(resetDatabase).not.toHaveBeenCalled();

      const response = await server.inject({
        method: 'POST',
        url: '/api/server/database',
        payload: { approved: true },
      });
      expect(response.statusCode).toBe(202);
      await new Promise((resolve) => setImmediate(resolve));
      expect(resetDatabase).toHaveBeenCalledOnce();
    } finally {
      await server.close();
    }
  });
});
