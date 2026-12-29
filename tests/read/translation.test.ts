/** The translation of `rein read` as the person meets it (ADR 0034, section 3): what is said, asked, sent and kept. */
import { appendFileSync, chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { translateCopies } from '../../src/copies/translate.js';
import { textsFor } from '../../src/menu-texts.js';
import { translationChoice } from '../../src/project-answers.js';
import { projectKeyDir, projectPaths } from '../../src/project.js';
import { runRead, type ReadPorts } from '../../src/read/command.js';
import type { TranslationPorts } from '../../src/read/translation.js';
import { MenuCancelled } from '../../src/errors.js';
import { refused } from '../../src/say.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const ENGLISH = 'The order is sent when the payment is done.\n';
const PORTUGUESE = 'O pedido é enviado quando o pagamento termina.';

let base: string;
let root: string;
let said: string[];
let sent: string[];
let questions: string[];

beforeEach(() => {
  base = tmpDir('rein-translation-');
  root = join(base, 'shop');
  mkdirSync(root, { recursive: true });
  sh(root, 'init', '--quiet');
  vi.stubEnv('XDG_CONFIG_HOME', join(base, 'config'));
  vi.stubEnv('XDG_STATE_HOME', join(base, 'state'));
  account('ana@example.com');
  [said, sent, questions] = [[], [], []];
  const spy = vi.spyOn(console, 'log').mockImplementation((text) => void said.push(String(text)));
  return () => {
    spy.mockRestore();
    vi.unstubAllEnvs();
  };
});

const claudeFolder = () => join(base, 'claude');
function account(emailAddress: string): void {
  mkdirSync(claudeFolder(), { recursive: true });
  writeFileSync(join(claudeFolder(), '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress, organizationType: 'claude_max' } }));
}
const spec = (name: string, text = ENGLISH) => write(join(root, '.rein', 'specs', name), text);
const page = () => readFileSync(join(base, 'state', 'rein', 'read', `${projectPaths(root, process.env, () => {}).key}.html`), 'utf8');
const output = () => said.join('\n');
const choice = () => translationChoice(root, process.env);

type Answer = Awaited<ReturnType<TranslationPorts['ask']>>;
function ports(answer: Answer | undefined, more: Partial<TranslationPorts> = {}, stop = new AbortController()): TranslationPorts {
  return {
    connect: () => Promise.resolve({ caller: { program: 'claude', env: { CLAUDE_CONFIG_DIR: claudeFolder() } } }),
    overLimit: () => false,
    ask: (question) => {
      questions.push(question.parts.join('\n'));
      expect(question.initialValue).toBe('no');
      return answer ? Promise.resolve(answer) : Promise.reject(new Error('nobody was to be asked'));
    },
    keys: () => ({ signal: stop.signal, end: () => Promise.resolve() }),
    out: (line) => void said.push(line),
    progress: () => {},
    firstWaitMs: 10,
    translate: (plans, more_) =>
      translateCopies(plans, {
        ...more_,
        ask: (_caller, { input }) => {
          sent.push(input);
          return Promise.resolve(JSON.stringify({ result: PORTUGUESE }));
        },
      }),
    ...more,
  };
}
const read = (translation?: TranslationPorts, more: Partial<ReadPorts> = {}) =>
  runRead({ cwd: root, env: process.env, platform: 'linux', lang: 'pt-BR', texts: textsFor('en'), runs: [], ...(translation ? { translation } : {}), ...more });

describe('the translation of rein read', () => {
  it('names the account, sends after the wait, and writes the page again; then there is nothing to send', async () => {
    spec('a.md');
    let before = '';
    const own = ports(undefined);
    await read({ ...own, keys: () => ((before = page()), own.keys()) });
    expect(before).toContain('ainda não traduzido');
    expect(page()).toContain(PORTUGUESE);
    expect(output()).toContain('with your Claude plan, ana@example.com.');
    expect(output()).toContain('nothing is sent for 0 seconds');
    expect(output()).toContain('Translated: 1 document. Reload the page.');
    // The address is for the terminal.
    expect(page()).not.toContain('ana@example.com');
    expect(choice().places).toHaveLength(1);
    said = [];
    await read(ports(undefined));
    expect(sent).toHaveLength(1);
    expect(output()).not.toContain('Translating');
    // The next change waits for nothing.
    spec('b.md', '# New\n\nThe order is sent when the payment is done.\n');
    await read(ports(undefined));
    expect(output()).not.toContain('first time');
  });

  it('writes the copy of a renamed document into the first page, and says nothing of it', async () => {
    spec('a.md');
    await read(ports(undefined));
    said = [];
    spec('renamed.md');
    await read({ ...ports(undefined), connect: () => Promise.reject(new Error('no account is needed')) });
    expect(page().split(`<p>${PORTUGUESE}`)).toHaveLength(3);
    expect(output()).not.toContain('Translat');
  });

  it('says where a copy the person changed went, also when nothing has to be sent', async () => {
    spec('a.md');
    await read(ports(undefined));
    const copy = join(projectKeyDir(projectPaths(root, process.env, () => {}).key, process.env), 'copies', 'pt-BR', 'specs', 'a.md');
    chmodSync(copy, 0o600);
    appendFileSync(copy, '\nMinha linha.\n');
    said = [];
    await read(ports(undefined));
    expect(sent).toHaveLength(1);
    expect(output()).toContain('a.edited.md');
    expect(output()).not.toContain('Translated:');
  });

  it('sends nothing with no person there, for a project in Portuguese, in English, or while a team is at its limit', async () => {
    spec('a.md');
    await read();
    expect(page()).toContain('ainda não traduzido');
    await read(ports(undefined), { lang: 'en' });
    await read(ports(undefined, { overLimit: () => true }));
    expect(output()).toContain('stopped at its usage limit');
    spec('a.md', 'O pedido é enviado quando o pagamento termina, e não é enviado antes de uma confirmação.\n');
    await read(ports(undefined, { connect: () => Promise.reject(new Error('no account is needed')) }));
    expect(sent).toEqual([]);
  });

  it('is turned off for the project and on again', async () => {
    spec('a.md');
    await read(ports(undefined), { translate: false });
    expect(page()).not.toContain('ainda não traduzido');
    await read(ports(undefined));
    expect(sent).toEqual([]);
    // Only a person lets it send.
    await expect(read(undefined, { translate: true })).rejects.toThrow('Only a person');
    expect(choice().off).toBe(true);
    await read(ports(undefined), { translate: true });
    expect(sent).toHaveLength(1);
  });

  it('asks before a host the project never used, says so of the people in it, and keeps the yes', async () => {
    spec('a.md');
    const at = (origin: string) => ({ connect: () => Promise.resolve({ caller: { program: 'claude', env: {} }, origin }) });
    await read(ports('no', at('https://models.example')));
    expect(questions).toEqual([expect.stringMatching(/Translate 1 document[^]*models\.example[^]*people and machines/)]);
    expect([sent.length, choice().places]).toEqual([0, []]);
    await read(ports('yes', at('https://models.example')));
    expect(sent).toHaveLength(1);
    spec('b.md', '# New\n\nThe order is sent when the payment is done.\n');
    await read(ports(undefined, at('https://models.example')));
    await read(ports('never', at('https://other.example')));
    expect(choice().off).toBe(false);
    spec('c.md', '# Newer\n\nThe order is sent when the payment is done.\n');
    await read(ports('never', at('https://other.example')));
    expect([questions.length, choice().off]).toEqual([3, true]);
  });

  it('asks about another claude.ai account, and about many words', async () => {
    spec('a.md');
    await read(ports(undefined));
    account('bea@example.com');
    spec('b.md', '# New\n\nThe order is sent when the payment is done.\n');
    await read(ports('leave'));
    expect(questions).toEqual([expect.stringContaining('bea@example.com')]);
    account('ana@example.com');
    spec('b.md', Array.from({ length: 2100 }, (_one, at) => `## Part ${at}\n\nThe order is sent when the payment is done.\n\n`).join(''));
    await read(ports('cancel'));
    expect(questions[1]).toMatch(/about 2\d,\d{3} words/);
    expect(sent).toHaveLength(1);
  });

  it('sends nothing when it is stopped in the first wait, and asks nothing the next time', async () => {
    spec('a.md');
    const stop = new AbortController();
    const started = read(ports(undefined, { firstWaitMs: 60_000 }, stop));
    await vi.waitFor(() => expect(output()).toContain('for 60 seconds'));
    stop.abort();
    await started;
    expect([sent, choice().places]).toEqual([[], []]);
    expect(output()).toContain('Nothing was sent.');
  });

  it('keeps the page, and says why, when there is no account to ask with', async () => {
    spec('a.md');
    await read(ports(undefined, { connect: () => Promise.reject(refused((t) => t.contextErrors.reviewModel('work'))) }));
    expect(page()).toContain('ainda não traduzido');
    expect(output()).toContain('Nothing is translated. This asks for Sonnet, and profile work names no model for it.');
    await expect(read(ports(undefined, { connect: () => Promise.reject(new MenuCancelled()) }))).rejects.toThrow(MenuCancelled);
  });

  it('stops the translator of a profile when it ends, however it ends', async () => {
    spec('a.md');
    let closed = 0;
    const connect = () => Promise.resolve({ caller: { program: 'claude', env: {} }, origin: 'https://models.example', close: () => (closed++, Promise.resolve()) });
    await read(ports('no', { connect }));
    await expect(read(ports('yes', { connect, translate: () => Promise.reject(new Error('broken')) }))).rejects.toThrow('broken');
    expect(closed).toBe(2);
  });

  it('says what claude said when no call works, with nothing of a terminal in it', async () => {
    spec('a.md');
    await read(ports(undefined, { translate: () => Promise.resolve({ copied: [], aside: [], failed: [], ended: { by: 'call', why: 'You reached your limit\u001b[31m' } }) }));
    expect(output()).toContain('The translation ended early: You reached your limit');
    expect(output()).not.toContain('\u001b');
  });
});
