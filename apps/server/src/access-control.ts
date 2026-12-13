/**
 * HTTP Basic password check used to protect the API when a password is set.
 * Pure helper: reads no state and performs no I/O.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

// Hashing both sides gives equal-length buffers, as timingSafeEqual requires.
const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Checks an HTTP Basic `Authorization` header against a shared password.
 * The user name is ignored; the comparison is constant-time.
 */
export function isAuthorized(
  header: string | undefined,
  password: string,
): boolean {
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header ?? '');
  if (!match?.[1]) return false;
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  const separator = decoded.indexOf(':');
  if (separator < 0) return false;
  return timingSafeEqual(
    digest(decoded.slice(separator + 1)),
    digest(password),
  );
}
