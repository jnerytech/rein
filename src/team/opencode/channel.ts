/**
 * The channel of an isolated member to its supervisor (ADR 0021, section 5, item 6): a socket in a folder of that member
 * alone, which it sees read-only. So the supervisor knows who writes. What arrives is not trusted: its size and its fields
 * are checked and every connection is counted before anything is done for it, one request at a time.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { plain } from '../../fs-util.js';
import { lastHour, MAIL_PER_HOUR, MAX_MAIL_TEXT, type Told } from '../../shared/mail.js';

/** Names the socket, in the environment of an isolated member: `rein team tell` then asks the supervisor. */
export const CHANNEL_ENV = 'REIN_TEAM_CHANNEL';
/** Where the folder of the channel is, inside. */
export const CHANNEL_INSIDE = '/rein-channel';
const SOCKET = 's';

/** Every character of a message as JSON can write it, and room for the rest of the request. */
const MAX_REQUEST_BYTES = MAX_MAIL_TEXT * 6 + 1024;
/** Requests in an hour, refused ones too: more than the messages a member may send. */
const REQUESTS_PER_HOUR = MAIL_PER_HOUR * 2;

export interface SendRequest {
  send: string;
  text: string;
}

export interface ChannelOptions {
  /** Does what the member asks. Never gets a second request before the first is answered. */
  send(request: SendRequest): Promise<Told>;
  say(line: string): void;
  /** How long a member has to hand a whole request over. */
  requestMs?: number;
}

const refused = (why: string): Told => ({ line: `not delivered: ${why}`, isOnItsWay: false });

/**
 * The folder of one member's channel. Under `/tmp`: the name of a socket holds some hundred bytes, which rein's own
 * folders can pass.
 */
export function channelFolder(): string {
  const folder = mkdtempSync('/tmp/rein-channel-');
  chmodSync(folder, 0o700);
  return folder;
}

/** A request that has only the known fields, else undefined. */
function parse(text: string): SendRequest | undefined {
  try {
    const value = JSON.parse(text) as Record<string, unknown> | null;
    if (typeof value !== 'object' || value === null || Object.keys(value).sort((a, b) => a.localeCompare(b)).join() !== 'send,text') return undefined;
    const { send, text: body } = value;
    return typeof send === 'string' && typeof body === 'string' && send.length <= 200 && body.length <= MAX_MAIL_TEXT ? { send, text: body } : undefined;
  } catch {
    return undefined;
  }
}

/** Answers what comes to the socket in `folder`, until the function it returns is called, which removes the folder. */
export function serveChannel(folder: string, { send, say, requestMs = 10_000 }: ChannelOptions): () => void {
  const open = new Set<Socket>();
  let asked: number[] = [];
  let work: Promise<unknown> = Promise.resolve();
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    open.add(socket);
    socket.on('close', () => open.delete(socket));
    socket.on('error', () => socket.destroy());
    const answer = (told: Told): void => {
      socket.removeAllListeners('data');
      socket.removeAllListeners('end');
      socket.end(JSON.stringify(told), () => socket.destroy());
    };
    const now = Date.now();
    asked = lastHour(asked, now);
    // Counted first, whatever it holds: a flood must not cost a sync each. One past the limit is not kept: the list stays short.
    if (asked.length >= REQUESTS_PER_HOUR) return answer(refused(`you asked ${REQUESTS_PER_HOUR} times in the last hour, which is the limit`));
    asked.push(now);
    const late = setTimeout(() => answer(refused('your request did not arrive whole in time')), requestMs);
    socket.on('close', () => clearTimeout(late));
    const parts: Buffer[] = [];
    let size = 0;
    socket.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_REQUEST_BYTES) {
        parts.push(chunk);
        return;
      }
      clearTimeout(late);
      answer(refused('your request is too large'));
    });
    socket.on('end', () => {
      clearTimeout(late);
      const request = parse(Buffer.concat(parts).toString('utf8'));
      if (!request) return answer(refused('that is not a request rein takes'));
      work = work.then(async () => {
        try {
          answer(await send(request));
        } catch (err) {
          answer(refused(plain((err as Error).message)));
        }
      });
    });
  });
  server.maxConnections = 8;
  server.on('error', (err) => say(`rein: the member's channel failed, so it cannot write to the team: ${err.message}`));
  server.listen(join(folder, SOCKET));
  return () => {
    server.close();
    for (const socket of open) socket.destroy();
    rmSync(folder, { recursive: true, force: true });
  };
}

const CLIENT = `
const socket = require('node:net').connect(process.env.${CHANNEL_ENV}, () => socket.end(require('node:fs').readFileSync(0)));
const parts = [];
socket.on('data', (chunk) => parts.push(chunk));
socket.on('end', () => process.stdout.write(Buffer.concat(parts)));
socket.on('error', () => { process.exitCode = 1; });
`;

/** The path of the socket inside, for the member's environment. */
export const CHANNEL_SOCKET = `${CHANNEL_INSIDE}/${SOCKET}`;

/** The member's side: hands `request` to the supervisor and waits for its answer. */
export function askChannel(request: SendRequest, env: NodeJS.ProcessEnv): Told {
  // The sync and the wait for the delivery both have limits of their own, below this one.
  const done = spawnSync(process.execPath, ['-e', CLIENT], { env, input: JSON.stringify(request), encoding: 'utf8', timeout: 600_000 });
  try {
    const told = JSON.parse(done.stdout) as Told;
    if (typeof told.line === 'string' && typeof told.isOnItsWay === 'boolean') return told;
  } catch {
    // No answer: said below.
  }
  return done.status === 1 ? refused("rein's process that keeps you does not answer") : { line: 'unknown', isOnItsWay: false };
}
