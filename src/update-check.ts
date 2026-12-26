/**
 * Asks the npm registry which version of rein is the latest, and writes it down for the next start (`update-notice.ts`).
 * It runs alone, `node update-check.js <file> <address>`, beside the command that started it: a name lookup that gets no
 * answer cannot be cancelled and holds even `process.exit` until it gives up (10 s, measured), so it must not be in the
 * process the user waits for. The answer is a stranger's text: a short one, from no other address, with a plain version
 * in it, or nothing. It says nothing, and ends itself after five seconds.
 */
import { randomBytes } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

const LIMIT_MS = 5000;
const MAX_BYTES = 1024;
const PLAIN_VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

function latestOf(body: string): string | undefined {
  try {
    const { latest } = JSON.parse(body) as { latest?: unknown };
    return typeof latest === 'string' && PLAIN_VERSION.test(latest) ? latest : undefined;
  } catch {
    return undefined;
  }
}

function keep(file: string, version: string): void {
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, version, { flag: 'wx' });
    renameSync(tmp, file);
  } catch {
    rmSync(tmp, { force: true });
  }
}

const [file, address] = process.argv.slice(2);
if (file && address) {
  // Not `process.exit`: that waits for the lookup.
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), LIMIT_MS).unref();
  const url = new URL(address);
  // A redirect is an answer with another status. No header of rein's own goes out.
  const call = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, { agent: false }, (answer) => {
    let body = '';
    if (answer.statusCode !== 200) {
      call.destroy();
      return;
    }
    answer.setEncoding('utf8');
    answer.on('data', (part: string) => {
      body += part;
      if (body.length > MAX_BYTES) call.destroy();
    });
    answer.on('end', () => {
      // Also here: what was already read still comes after the call is ended.
      const version = body.length > MAX_BYTES ? undefined : latestOf(body);
      if (version !== undefined) keep(file, version);
    });
    answer.on('error', () => {});
  });
  call.on('error', () => {});
  call.end();
}
