import { isAuthorized } from './access-control.js';
import { createServer } from './index.js';

const basic = (credentials: string) =>
  `Basic ${Buffer.from(credentials).toString('base64')}`;

describe('access control', () => {
  it('accepts only the configured password, ignoring the user name', () => {
    expect(isAuthorized(basic('any:secret-password'), 'secret-password')).toBe(
      true,
    );
    expect(isAuthorized(basic('any:other'), 'secret-password')).toBe(false);
    expect(isAuthorized(basic('no-separator'), 'secret-password')).toBe(false);
    expect(isAuthorized('Bearer secret-password', 'secret-password')).toBe(
      false,
    );
    expect(isAuthorized(undefined, 'secret-password')).toBe(false);
  });

  it('protects every endpoint except health when a password is set', async () => {
    const server = createServer({ accessPassword: 'secret-password' });
    try {
      const denied = await server.inject({ url: '/api/settings' });
      expect(denied.statusCode).toBe(401);
      expect(denied.headers['www-authenticate']).toContain('Basic');
      expect(
        (
          await server.inject({
            url: '/api/server/instance',
            headers: { authorization: basic('u:secret-password') },
          })
        ).statusCode,
      ).toBe(200);
      expect((await server.inject({ url: '/api/health' })).statusCode).toBe(
        200,
      );
    } finally {
      await server.close();
    }
  });

  it('leaves the API open when no password is configured', async () => {
    const server = createServer();
    try {
      expect(
        (await server.inject({ url: '/api/server/instance' })).statusCode,
      ).toBe(200);
    } finally {
      await server.close();
    }
  });
});
