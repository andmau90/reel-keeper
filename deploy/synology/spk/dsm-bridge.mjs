/**
 * CGI behind the native DSM panel (/webman/3rdparty/ReelKeeper). Request flow:
 * DSM -> this CGI -> launcher admin API on 127.0.0.1:3001.
 *
 * Security model: the DSM session is verified with authenticate.cgi and the
 * user must belong to the administrators group before anything is forwarded.
 * Only the four whitelisted actions below are reachable, with their fixed
 * methods; POSTs must be JSON and at most 16 KiB. The bridge adds a matching
 * Origin header for the launcher's CSRF check and, when a password is
 * configured, Basic credentials read from reelkeeper.env.
 */
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import process from 'node:process';
import { URLSearchParams } from 'node:url';

// CGI eseguito da DSM sotto /webman/3rdparty/ReelKeeper: inoltra le azioni del
// pannello nativo all'API amministrativa del launcher su loopback.
const packageVar = '/var/packages/ReelKeeper/var';
const webPort = 3001;
// Whitelist: action name -> [HTTP method, launcher path]. Anything else is rejected.
const routes = {
  status: ['GET', '/package-admin/api'],
  log: ['GET', '/package-admin/api/log'],
  save: ['POST', '/package-admin/api'],
  restart: ['POST', '/package-admin/api/restart'],
};

/** Writes a CGI response with a JSON body. */
function output(status, value) {
  process.stdout.write(
    `Status: ${status}\r\nContent-Type: application/json; charset=utf-8\r\n` +
      `Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n\r\n` +
      JSON.stringify(value),
  );
}

/** Runs a command and returns its trimmed stdout, or '' on any failure. */
function capture(command, args) {
  return new Promise((done) => {
    const child = spawn(command, args, {
      env: process.env,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let text = '';
    child.stdout.on('data', (chunk) => (text += chunk));
    child.on('error', () => done(''));
    child.on('close', () => done(text.trim()));
  });
}

/** Reads the CGI request body, bounded by CONTENT_LENGTH and 16 KiB. */
async function readBody() {
  const length = Number(process.env.CONTENT_LENGTH ?? 0);
  if (!Number.isInteger(length) || length < 0 || length > 16384) {
    throw new Error('Richiesta non valida.');
  }
  if (length === 0) return Buffer.alloc(0);
  const chunks = [];
  let received = 0;
  for await (const chunk of process.stdin) {
    received += chunk.length;
    if (received > 16384) throw new Error('Richiesta troppo grande.');
    chunks.push(chunk);
    if (received >= length) break;
  }
  return Buffer.concat(chunks);
}

/** Reads REELKEEPER_ACCESS_PASSWORD from the private env file; '' when unset or unreadable. */
async function accessPassword() {
  try {
    const text = await readFile(`${packageVar}/reelkeeper.env`, 'utf8');
    return (
      /^REELKEEPER_ACCESS_PASSWORD='?([^'\r\n]*)'?\s*$/m.exec(text)?.[1] ?? ''
    );
  } catch {
    return '';
  }
}

/** Relays the request to the launcher admin API with a 60 s timeout. */
function forward(method, path, body, password) {
  return new Promise((done, fail) => {
    const headers = { Origin: `http://127.0.0.1:${webPort}` };
    if (body.length) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = body.length;
    }
    if (password) {
      headers.Authorization = `Basic ${Buffer.from(`dsm:${password}`).toString('base64')}`;
    }
    const upstream = request(
      {
        host: '127.0.0.1',
        port: webPort,
        method,
        path,
        headers,
        timeout: 60000,
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () =>
          done({
            status: response.statusCode ?? 502,
            text: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    upstream.on('timeout', () => upstream.destroy(new Error('timeout')));
    upstream.on('error', fail);
    upstream.end(body);
  });
}

try {
  const user = await capture(
    '/usr/syno/synoman/webman/modules/authenticate.cgi',
    [],
  );
  if (!user) {
    output(401, { error: 'Sessione DSM non valida.' });
  } else if (
    !(await capture('/usr/bin/id', ['-Gn', user]))
      .split(/\s+/)
      .includes('administrators')
  ) {
    output(403, { error: 'Servono i permessi di amministratore DSM.' });
  } else {
    const action = new URLSearchParams(process.env.QUERY_STRING ?? '').get(
      'action',
    );
    const route = Object.hasOwn(routes, action ?? '') ? routes[action] : null;
    const method = process.env.REQUEST_METHOD;
    if (!route) {
      output(404, { error: 'Azione non trovata.' });
    } else if (route[0] !== method) {
      output(405, { error: 'Metodo non consentito.' });
    } else if (
      method === 'POST' &&
      !process.env.CONTENT_TYPE?.startsWith('application/json')
    ) {
      output(415, { error: 'Contenuto non valido.' });
    } else {
      const result = await forward(
        method,
        route[1],
        await readBody(),
        await accessPassword(),
      );
      process.stdout.write(
        `Status: ${result.status}\r\nContent-Type: application/json; charset=utf-8\r\n` +
          `Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n\r\n${result.text}`,
      );
    }
  }
} catch (error) {
  output(502, {
    error:
      error?.code === 'ECONNREFUSED'
        ? 'Il servizio ReelKeeper non è in esecuzione.'
        : 'Servizio ReelKeeper non raggiungibile.',
  });
}
