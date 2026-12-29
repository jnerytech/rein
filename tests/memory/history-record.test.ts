/** What is kept to know which conversations a run of the curator may read (ADR 0026, note of 2026-12-28, section 3). */
import { appendFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { transcriptFolder } from '../../src/claude-store.js';
import { accountOf, conversationsOf, historyDir, forgetHistory, historyHooks, historyState, noteOwnPrompt, ownPrompts, promptHash, recordSession, recordsFile, writeHistoryState, type HookInput } from '../../src/memory/history-record.js';
import { memoryProject } from '../fakes/memory.js';
import { sh, write } from '../fakes/repo.js';

const ID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';

const signedIn = (more: Record<string, unknown> = {}): string => JSON.stringify({ oauthAccount: { emailAddress: 'ana@shop.dev', accountUuid: 'a-1', organizationUuid: 'org-1', ...more } });

function world() {
  const p = memoryProject();
  const claudeDir = join(p.base, 'claude');
  const env: NodeJS.ProcessEnv = { ...p.env, CLAUDE_CONFIG_DIR: claudeDir, CLAUDE_PROJECT_DIR: p.root };
  write(join(claudeDir, '.claude.json'), signedIn());
  const account = (more: NodeJS.ProcessEnv = {}, options: Parameters<typeof accountOf>[2] = {}): string | undefined => accountOf({ ...env, ...more }, p.root, { managed: undefined, ...options });
  const file = (id = ID, cwd = p.root): string => join(transcriptFolder(claudeDir, cwd), `${id}.jsonl`);
  /** One run of the hook. */
  const hook = (event: string, at: number, more: HookInput & NodeJS.ProcessEnv = {}): void => {
    const { source, session_id = ID, transcript_path, ...vars } = more as Record<string, string>;
    const cwd = vars.CLAUDE_PROJECT_DIR ?? p.root;
    recordSession(p.key, { hook_event_name: event, session_id, transcript_path: transcript_path ?? file(session_id, cwd), source }, { ...env, ...vars }, at);
  };
  const tell = (): void => writeHistoryState(p.key, env, { told: 1 });
  const spans = (as = account()!) => conversationsOf(p.key, as, env).map((one) => one.spans);
  return { ...p, env, claudeDir, account, file, hook, tell, spans };
}

describe('who has seen what is said in a session', () => {
  it('is the same for the same folder, account and organization, and only then', () => {
    const w = world();
    const mine = w.account();
    expect(mine).toMatch(/^[0-9a-f]{16}$/);
    expect(w.account()).toBe(mine);
    expect(w.account({ ANTHROPIC_BASE_URL: 'https://api.anthropic.com' })).toBe(mine);
    for (const other of [{ organizationUuid: 'org-2' }, { accountUuid: 'a-2' }, { emailAddress: 'ana@other.dev' }]) {
      write(join(w.claudeDir, '.claude.json'), signedIn(other));
      expect(w.account()).not.toBe(mine);
    }
    const elsewhere = join(w.base, 'claude-work');
    write(join(elsewhere, '.claude.json'), signedIn());
    write(join(w.claudeDir, '.claude.json'), signedIn());
    expect(w.account({ CLAUDE_CONFIG_DIR: elsewhere })).not.toBe(mine);
  });

  it('is nobody rein can tell with a key, a token, a cloud, a key helper, another address or no organization', () => {
    const w = world();
    for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX']) {
      expect([name, w.account({ [name]: '1' })]).toEqual([name, undefined]);
    }
    expect(w.account({ ANTHROPIC_BASE_URL: 'https://gateway.shop.dev' })).toBeUndefined();
    const helper = { apiKeyHelper: 'echo made-up' };
    expect(w.account({}, { settings: [helper] })).toBeUndefined();
    const managed = join(w.base, 'managed.json');
    write(managed, JSON.stringify(helper));
    expect(w.account({}, { managed })).toBeUndefined();
    for (const file of [join(w.claudeDir, 'settings.json'), join(w.root, '.claude', 'settings.json'), join(w.root, '.claude', 'settings.local.json')]) {
      write(file, JSON.stringify(helper));
      expect([file, w.account()]).toEqual([file, undefined]);
      // Settings rein cannot read may hold one.
      write(file, '{ not json');
      expect([file, w.account()]).toEqual([file, undefined]);
      rmSync(file);
    }
    for (const text of ['{}', 'not json', signedIn({ organizationUuid: undefined }), JSON.stringify({ ...JSON.parse(signedIn()), primaryApiKey: 'made-up' })]) {
      write(join(w.claudeDir, '.claude.json'), text);
      expect([text, w.account()]).toEqual([text, undefined]);
    }
  });

  it('is a gateway only with the name of its profile, and never Anthropic\'s own address', () => {
    const w = world();
    const session = (name: string, origin: string, address = origin) => ({ REIN_SESSION_PROFILE: JSON.stringify([name, origin]), ANTHROPIC_BASE_URL: address, ANTHROPIC_AUTH_TOKEN: 'made-up' });
    const mine = w.account(session('work', 'https://gateway.shop.dev'));
    expect(mine).toMatch(/^[0-9a-f]{16}$/);
    expect(w.account(session('work', 'https://gateway.shop.dev', 'https://gateway.shop.dev/v1'))).toBe(mine);
    // With a translator the session's address is this machine's.
    expect(w.account(session('work', 'https://gateway.shop.dev', 'http://127.0.0.1:4100'))).toBe(mine);
    expect(w.account(session('home', 'https://gateway.shop.dev'))).not.toBe(mine);
    expect(w.account(session('work', 'https://gateway.other.dev'))).not.toBe(mine);
    expect(w.account(session('work', 'https://gateway.shop.dev', 'https://gateway.other.dev'))).toBeUndefined();
    expect(w.account(session('work', 'https://api.anthropic.com'))).toBeUndefined();
    expect(w.account(session('work', ''))).toBeUndefined();
  });
});

describe('the record of a session', () => {
  it('is made only after the person was told, not while off, and not of `claude -p`', () => {
    const w = world();
    const both = (): void => {
      w.hook('SessionStart', 10, { source: 'startup' });
      w.hook('Stop', 20);
    };
    both();
    expect(w.spans()).toEqual([]);
    writeHistoryState(w.key, w.env, { told: 1, off: true });
    both();
    w.tell();
    expect(w.spans()).toEqual([]);
    w.hook('SessionStart', 10, { source: 'startup', CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' });
    w.hook('Stop', 20, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' });
    expect(w.spans()).toEqual([]);
    both();
    expect(w.spans()).toEqual([[{ from: 0, to: 20 }]]);
  });

  it('gives what was said between two records that agree on the account', () => {
    const w = world();
    w.tell();
    w.hook('SessionStart', 10, { source: 'startup' });
    w.hook('Stop', 20);
    w.hook('Stop', 30);
    w.hook('SessionStart', 40, { source: 'compact' });
    w.hook('SessionEnd', 50);
    // `claude` alone may have gone on with it here: from the end to the next start nothing is known.
    w.hook('SessionStart', 100, { source: 'resume' });
    w.hook('Stop', 110);
    const mine = w.account()!;
    write(join(w.claudeDir, '.claude.json'), signedIn({ organizationUuid: 'org-2' }));
    w.hook('Stop', 120);
    w.hook('Stop', 130);
    write(join(w.claudeDir, '.claude.json'), signedIn());
    w.hook('Stop', 140);
    w.hook('Stop', 150);
    write(join(w.claudeDir, '.claude.json'), '{}');
    w.hook('Stop', 160);
    expect(w.spans(mine)).toEqual([[{ from: 0, to: 50 }, { from: 100, to: 110 }, { from: 140, to: 150 }]]);
    write(join(w.claudeDir, '.claude.json'), signedIn({ organizationUuid: 'org-2' }));
    expect(w.spans()).toEqual([[{ from: 120, to: 130 }]]);
    expect(w.spans('somebody-else')).toEqual([]);
  });

  it('takes a resumed conversation only from where it was resumed, and one of a `/clear` from its beginning', () => {
    const w = world();
    w.tell();
    w.hook('SessionStart', 100, { source: 'resume' });
    w.hook('Stop', 110);
    w.hook('SessionStart', 200, { source: 'clear', session_id: OTHER });
    w.hook('Stop', 210, { session_id: OTHER });
    expect(w.spans()).toEqual([[{ from: 100, to: 110 }], [{ from: 0, to: 210 }]]);
  });

  it('is not made of a file that is not the session\'s own, of another project or of a session id that is none', () => {
    const w = world();
    w.tell();
    const other = memoryProject();
    for (const more of [{ transcript_path: join(w.base, `${ID}.jsonl`) }, { session_id: '../x' }, { CLAUDE_PROJECT_DIR: other.root }, { CLAUDE_PROJECT_DIR: '' }]) {
      w.hook('SessionStart', 10, { source: 'startup', ...more });
      w.hook('Stop', 20, more);
    }
    expect(w.spans()).toEqual([]);
  });

  it('takes the file from the run\'s own Claude Code folder, also for a folder that is gone, and not for one of another project by now', () => {
    const w = world();
    w.tell();
    const tree = join(w.base, 'tree');
    sh(w.root, 'worktree', 'add', '-q', '-b', 'side', tree);
    w.hook('SessionStart', 10, { source: 'startup', CLAUDE_PROJECT_DIR: tree });
    w.hook('Stop', 20, { CLAUDE_PROJECT_DIR: tree });
    const of = () => conversationsOf(w.key, w.account()!, w.env);
    expect(of()).toEqual([{ file: w.file(ID, tree), folder: transcriptFolder(w.claudeDir, tree), spans: [{ from: 0, to: 20 }] }]);
    rmSync(tree, { recursive: true });
    expect(of()).toHaveLength(1);
    mkdirSync(tree);
    sh(tree, 'init', '-q');
    expect(of()).toEqual([]);
  });

  it('is deleted when it is turned off, and what the person was told stays', () => {
    const w = world();
    w.tell();
    w.hook('SessionStart', 10, { source: 'startup' });
    w.hook('Stop', 20);
    forgetHistory(w.key, w.env);
    expect(w.spans()).toEqual([]);
    expect(historyState(w.key, w.env)).toEqual({ told: 1 });
  });

  it('starts anew when it is turned on again: what was said while it was off is in no stretch', () => {
    const w = world();
    w.tell();
    w.hook('SessionStart', 10, { source: 'startup' });
    w.hook('Stop', 20);
    writeHistoryState(w.key, w.env, { told: 1, off: true });
    w.hook('Stop', 30);
    writeHistoryState(w.key, w.env, { told: 1 });
    w.hook('Stop', 40);
    w.hook('Stop', 50);
    expect(w.spans()).toEqual([[{ from: 40, to: 50 }]]);
  });

  it('goes on being read when the file of records is past the ceiling: the oldest are lost', () => {
    const w = world();
    w.tell();
    w.hook('SessionStart', 10, { source: 'startup' });
    appendFileSync(recordsFile(w.key, w.env), `${'x'.repeat(1023)}\n`.repeat(17 * 1024));
    w.hook('Stop', 20);
    w.hook('Stop', 30);
    expect(w.spans()).toEqual([[{ from: 20, to: 30 }]]);
  });

  it('is asked for by the hooks at the start, after each answer with no wait, and at the end', () => {
    const run = { type: 'command', command: '/bin/node', args: ['/rein/history-record.js', 'shop-1'] };
    expect(historyHooks('shop-1', { node: '/bin/node', platform: 'win32', hook: '/rein/history-record.js' })).toEqual({
      SessionStart: [{ hooks: [run] }],
      Stop: [{ hooks: [{ ...run, async: true }] }],
      SessionEnd: [{ hooks: [run] }],
    });
  });
});

describe('the mark of a prompt rein wrote', () => {
  it('is kept for its words, and for what follows the name of a command', () => {
    const w = world();
    noteOwnPrompt('You were just added to the team.\n  Wait for work.', w.root, w.env);
    noteOwnPrompt('/rein:setup Answer in Portuguese.', w.root, w.env);
    const own = ownPrompts(w.key, w.env);
    expect(own.has(promptHash('You were just added to the team. Wait for work.'))).toBe(true);
    expect(own.has(promptHash('Answer in Portuguese.'))).toBe(true);
    expect(own.has(promptHash('Answer in English.'))).toBe(false);
    noteOwnPrompt('/rein:setup Answer in Portuguese.', w.root, w.env);
    expect(readFileSync(join(historyDir(w.key, w.env), 'prompts'), 'utf8').trim().split('\n')).toHaveLength(own.size);
  });
});
