/** What a person answers in Claude Code before the first team (ADR 0033, section 1): rein opens it once and reads what was answered. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { MenuCancelled } from '../../src/errors.js';
import type { SessionEnd } from '../../src/launch.js';
import { teamFromPersonas, type TeamDef } from '../../src/team/definition.js';
import { askInClaude, type AnswerDeps } from '../../src/team/first-answers.js';
import { requireNoQuestionsYet } from '../../src/team/start-checks.js';
import { stubHome } from '../fakes/machine.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

const CWD = '/repos/shop';
const YOLO = teamFromPersonas(['developer']);
const AUTO: TeamDef = { ...YOLO, permission: 'auto' };

let home: string;
let ports: FakePorts;
let signedIn: boolean;
let opened: { args: string[]; env: Record<string, undefined> }[];
let questions: string[];

beforeEach(() => {
  home = tmpDir('rein-first-');
  stubHome(home);
  mkdirSync(join(home, '.claude'));
  ports = fakePorts(new Date('2026-12-29T12:00:00Z'), { HOME: home });
  signedIn = true;
  ports.signedIn = () => signedIn;
  [opened, questions] = [[], []];
});

/** What the person does in Claude Code, and in rein's question before it. */
function deps(inClaude: () => SessionEnd | void = () => {}, more: Partial<AnswerDeps> = {}): AnswerDeps {
  return {
    canAnswer: true,
    ask: (question) => (questions.push(question.parts.join('\n')), Promise.resolve('yes')),
    open: (args, env) => (opened.push({ args, env }), Promise.resolve(inClaude() ?? { code: 0 })),
    ...more,
  };
}
const start = (def: TeamDef, given = deps()) => askInClaude(def, CWD, 'en', ports, given);

describe('askInClaude', () => {
  it('opens Claude Code once for all that is missing, with nothing of the project and no tools, and the team goes on', async () => {
    signedIn = false;
    ports.claude.untrusted.add(CWD);
    ports.bypass = 'asks';
    ports.env.ANTHROPIC_API_KEY = 'secret';
    const answers = () => {
      signedIn = true;
      ports.claude.untrusted.clear();
      ports.bypass = 'settled';
    };
    expect(await start(YOLO, deps(answers))).toBeUndefined();
    expect(questions).toEqual([expect.stringMatching(/sign in[^]*trust this folder[^]*no permission check[^]*\/exit/)]);
    expect(opened).toEqual([{ args: ['--dangerously-skip-permissions', '--setting-sources', 'user', '--strict-mcp-config', '--tools', ''], env: { ANTHROPIC_API_KEY: undefined } }]);
    expect(() => requireNoQuestionsYet(YOLO, CWD, ports)).not.toThrow();
  });

  it('does not open it again when the warning was refused: the start says what is left', async () => {
    ports.bypass = 'asks';
    expect(await start(YOLO, deps(() => ({ code: 1 })))).toBeUndefined();
    expect(opened).toHaveLength(1);
    expect(() => requireNoQuestionsYet(YOLO, CWD, ports)).toThrow(/nobody has accepted/);
  });

  it('stops before anything is saved when there is still no login', async () => {
    signedIn = false;
    await expect(start(AUTO)).rejects.toThrow('no account a team can use');
    expect(opened[0]!.args).not.toContain('--dangerously-skip-permissions');
    await expect(start(AUTO, deps(undefined, { ask: () => Promise.resolve('no') }))).rejects.toThrow('no account a team can use');
    expect(opened).toHaveLength(1);
  });

  it('says how the session ended when the terminal was closed', async () => {
    ports.bypass = 'asks';
    expect(await start(YOLO, deps(() => ({ signal: 'SIGHUP' })))).toEqual({ signal: 'SIGHUP' });
  });

  it('opens nothing on a no, and leaves on Esc and Ctrl+C', async () => {
    ports.bypass = 'asks';
    expect(await start(YOLO, deps(undefined, { ask: () => Promise.resolve('no') }))).toBeUndefined();
    for (const key of ['leave', 'cancel'] as const) await expect(start(YOLO, deps(undefined, { ask: () => Promise.resolve(key) }))).rejects.toThrow(MenuCancelled);
    expect(opened).toEqual([]);
  });

  it('stops at a project file no answer makes good before it asks anything', async () => {
    const cwd = tmpDir('rein-first-project-');
    mkdirSync(join(cwd, '.claude'));
    writeFileSync(join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ apiKeyHelper: 'echo key' }));
    ports.bypass = 'asks';
    await expect(askInClaude(YOLO, cwd, 'en', ports, deps())).rejects.toThrow('settings.local.json sets its own gateway, credential');
    // In an isolated session Claude Code does not read that file.
    await askInClaude({ ...YOLO, repoOnly: true }, cwd, 'en', ports, deps());
    expect([questions.length, opened.length]).toEqual([1, 1]);
  });

  it('asks nothing when nothing is missing, where nobody can answer, or for what the start itself has to say', async () => {
    await start(YOLO);
    ports.bypass = 'asks';
    // Another mode shows no warning, and a lead alone answers in its own terminal.
    await start(AUTO);
    await start(teamFromPersonas([]));
    await start(YOLO, deps(undefined, { canAnswer: false }));
    // rein cannot tell: it warns and starts, as before.
    ports.bypass = 'unknown';
    await start(YOLO);
    // A folder that was named and is not there may be a typing mistake.
    ports.bypass = 'settled';
    ports.env.CLAUDE_CONFIG_DIR = join(home, 'typo');
    await start(YOLO);
    expect([questions, opened]).toEqual([[], []]);
  });

  it('takes a ~/.claude that is not there as a Claude Code nobody opened yet', async () => {
    const empty = join(home, 'new');
    mkdirSync(empty);
    stubHome(empty);
    ports.env.HOME = empty;
    // Opened with CLAUDE_CONFIG_DIR, Claude Code would keep the answers where rein does not read them.
    const no = await start(AUTO, deps(undefined, { ask: () => Promise.resolve('no') })).catch((err: Error) => err.message);
    expect(no).toContain('/login');
    expect(no).not.toContain('CLAUDE_CONFIG_DIR');
    questions = [];
    await start(AUTO, deps(() => void mkdirSync(join(empty, '.claude'))));
    expect(questions).toEqual([expect.stringContaining('sign in')]);
  });
});
