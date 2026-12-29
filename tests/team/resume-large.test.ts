import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fsClaudeStore } from '../../src/claude-store.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { encodeProjectDir } from '../../src/shared/claude-paths.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { memberArgs, resumeTeam } from '../../src/team/launch.js';
import { claudeKey } from '../fakes/claude-key.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { claimNewRun } from '../fakes/claim-run.js';

// A resumed team session opens its saved conversation however large it grew. The real reader of Claude Code's files, on a
// folder of its own: the fake store reads no file, so it would not see a limit of the reader.

const CWD = '/repos/imgx';
const NOW = new Date('2026-12-10T12:00:00Z');
const LATER = new Date('2026-12-10T13:00:00Z');
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

beforeAll(() => {
  const home = tmpDir('rein-resume-large-');
  vi.stubEnv('HOME', home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, 'config'));
  vi.stubEnv('XDG_STATE_HOME', join(home, 'state'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, 'claude'));
});
afterAll(() => vi.unstubAllEnvs());

describe('resume with conversations of 17 MB', () => {
  it('opens the lead and a member with theirs', () => {
    const claudeDir = tmpDir('rein-resume-claude-');
    const project = join(claudeDir, 'projects', encodeProjectDir(CWD));
    mkdirSync(project, { recursive: true });
    const save = (id: string, name: string) => {
      const file = join(project, `${id}.jsonl`);
      writeFileSync(file, `${JSON.stringify({ type: 'custom-title', customTitle: name })}\n${JSON.stringify({ type: 'user', message: 'x'.repeat(17 * 1024 * 1024) })}\n`);
      utimesSync(file, LATER, LATER);
    };
    const env = { CLAUDE_CONFIG_DIR: claudeDir };
    writeFileSync(join(claudeDir, '.claude.json'), JSON.stringify({ projects: { [claudeKey(CWD)]: { hasTrustDialogAccepted: true } } }));
    const ports = { ...fakePorts(LATER, env), claude: fsClaudeStore(env) };
    const run = claimNewRun(teamFromPersonas(['reviewer']), 'team', CWD, { now: NOW }, ports);
    const [member] = run.members;
    save('conv-lead', run.lead.session);
    save('conv-reviewer', member!.session);

    resumeTeam(run, catalog, { interactive: true }, ports);

    const after = (args: string[]) => args[args.indexOf('--resume') + 1];
    expect(after(ports.execs[0]!.args)).toBe('conv-lead');
    expect(after(memberArgs(run, member!, catalog, undefined, undefined, ports))).toBe('conv-reviewer');
  });
});
