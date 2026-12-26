/** The channel of an isolated member (ADR 0021, section 5, item 6): what arrives there is not trusted. */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { channelFolder, serveChannel, type ChannelOptions, type SendRequest } from '../../../src/team/opencode/channel.js';
import { tellFor } from '../../../src/team/tell.js';
import { waitingMail } from '../../../src/team/mail.js';
import { sessionNameFor, stateDir, tmuxNameFor, type TeamRun } from '../../../src/team/registry.js';
import { fakePorts } from '../../fakes/ports.js';
import { tmpDir } from '../../fakes/tmp.js';

const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));

describe.skipIf(process.platform !== 'linux')('the channel of a member', () => {
  function channel(options: Partial<ChannelOptions> = {}) {
    const asked: SendRequest[] = [];
    const folder = channelFolder();
    const stop = serveChannel(folder, {
      send: async (request) => {
        asked.push(request);
        return { line: 'delivered', isOnItsWay: true };
      },
      say: () => {},
      ...options,
    });
    stops.push(stop);
    /** What comes back for `sent`; nothing is ended when `open`. */
    const ask = (sent: string, open = false) =>
      new Promise<string>((resolve, reject) => {
        let back = '';
        const socket = connect(join(folder, 's'), () => (open ? socket.write(sent) : socket.end(sent)));
        socket.on('data', (chunk) => (back += chunk));
        socket.on('close', () => resolve(back && (JSON.parse(back) as { line: string }).line));
        socket.on('error', (err) => (back ? undefined : reject(err)));
      });
    return { folder, asked, ask, stop };
  }
  const good = JSON.stringify({ send: 'lead', text: 'done' });

  it('takes a request with its two fields, and refuses everything else with nothing asked', async () => {
    const s = channel({ requestMs: 200 });
    await expect(s.ask(good)).resolves.toBe('delivered');
    for (const sent of ['{', '[]', 'null', '{"send":"lead"}', '{"send":"lead","text":1}', JSON.stringify({ send: 'lead', text: 'x', from: 'other' })]) {
      await expect(s.ask(sent)).resolves.toBe('not delivered: that is not a request rein takes');
    }
    await expect(s.ask('x'.repeat(200_000))).resolves.toBe('not delivered: your request is too large');
    await expect(s.ask('{"send":', true)).resolves.toBe('not delivered: your request did not arrive whole in time');
    await expect(s.ask(good)).resolves.toBe('delivered');
    expect(s.asked).toHaveLength(2);
  });

  it('counts every request, refused ones too, and goes on answering', async () => {
    const s = channel();
    for (let i = 0; i < 120; i++) await s.ask('{');
    await expect(s.ask(good)).resolves.toContain('which is the limit');
    expect(s.asked).toEqual([]);
  });

  it('asks one at a time, and says why one failed', async () => {
    let running = 0;
    let most = 0;
    const s = channel({
      send: async ({ text }) => {
        most = Math.max(most, ++running);
        await new Promise((resolve) => setTimeout(resolve, 30));
        running--;
        if (text === 'bad') throw new Error('the record is gone');
        return { line: text, isOnItsWay: true };
      },
    });
    const one = (text: string) => s.ask(JSON.stringify({ send: 'lead', text }));
    await expect(Promise.all([one('a'), one('bad'), one('c')])).resolves.toEqual(['a', 'not delivered: the record is gone', 'c']);
    expect(most).toBe(1);
  });

  it('is gone with its folder when it stops', () => {
    const s = channel();
    s.stop();
    expect(existsSync(s.folder)).toBe(false);
  });
});

describe.skipIf(process.platform === 'win32')('what a supervisor writes for its member', () => {
  const RUN = 'shop-team-01';

  function team() {
    const env = { XDG_STATE_HOME: tmpDir('rein-channel-state-') };
    const member = (name: string) => ({ name, persona: 'developer', session: sessionNameFor(RUN, name), tmux: tmuxNameFor(RUN, name), addedAt: '', program: { name: 'opencode', session: `ses_${name}` } });
    const run = {
      schemaVersion: 6,
      run: RUN,
      team: 'shop',
      cwd: tmpDir('rein-channel-cwd-'),
      startedAt: '',
      stoppedAt: null,
      lead: { persona: 'lead', session: sessionNameFor(RUN, 'lead-01') },
      members: [member('dev-01')],
      options: { lang: 'en' },
    } as unknown as TeamRun;
    const ports = fakePorts(undefined, env);
    ports.runs.put(run);
    mkdirSync(join(stateDir(env), RUN), { recursive: true });
    const brought: number[] = [];
    let why: string | undefined;
    const outside = { run: RUN, member: 'dev-01', bringOver: () => (brought.push(1), why) };
    const written = () => waitingMail(RUN, 'lead', env).map((id) => JSON.parse(readFileSync(join(stateDir(env), RUN, 'mail', 'lead', `${id}.json`), 'utf8')) as { from: unknown; text: string });
    return { ports, outside, written, brought, fail: (reason: string) => (why = reason) };
  }

  it('carries the name of the member, after its commits came over', async () => {
    const t = team();
    const told = await tellFor(t.outside, 'lead', 'ready', t.ports);
    expect(told.line).not.toContain('not delivered');
    expect(t.brought).toHaveLength(1);
    expect(t.written()).toMatchObject([{ from: { member: 'dev-01' }, text: 'ready' }]);
  }, 20_000);

  it('is not written when its commits could not come over', async () => {
    const t = team();
    t.fail('you are not on your branch');
    await expect(tellFor(t.outside, 'lead', 'ready', t.ports)).resolves.toEqual({ line: 'not delivered: you are not on your branch', isOnItsWay: false });
    expect(t.written()).toEqual([]);
  });

  it('brings nothing over for a removed member, a stopped team or a receiver that is not in the record', async () => {
    const t = team();
    for (const to of ['../lead', 'nobody', 'dev-01']) await expect(tellFor(t.outside, to, 'x', t.ports)).rejects.toThrow();
    t.ports.runs.update(RUN, (run) => void (run.stoppedAt = 'now'));
    await expect(tellFor(t.outside, 'lead', 'x', t.ports)).resolves.toMatchObject({ line: 'not delivered: the team is stopped' });
    t.ports.runs.update(RUN, (run) => void (run.members[0]!.removedAt = 'now'));
    await expect(tellFor(t.outside, 'lead', 'x', t.ports)).rejects.toThrow('is not a member of team');
    expect(t.brought).toEqual([]);
    expect(t.written()).toEqual([]);
  });
});
