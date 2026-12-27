import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// ADR 0012, section 10: a new path that starts a session and skips the rule fails here. Every file of src/ that
// calls `SessionHost.start`, `TeamPorts.exec`, `newDetachedSession` or `launch` is in the list, with the function
// that checks the account (the Claude Code folder, or a project's own files) before that call. A file that is not
// in the list, or whose checking function is gone from it, fails.

const SRC = join(import.meta.dirname, '..', 'src');

/** The calls that start a session of `claude`, or the tmux session that runs one. */
const STARTS = /\bhost\.start\(|\bports\.exec\(|(?<![\w.])newDetachedSession\(|(?<![\w.])launch\(/;

/** File → the functions that check before it starts a session, or what the file only defines. */
const ALLOWED: Record<string, string[]> = {
  // A solo session: the project's own files, and what the terminal gives, before the launch.
  'solo-command.ts': ['checkSoloProject'],
  // The session the menu chose, or one that writes context files or a persona: the same check.
  'creator-command.ts': ['checkSoloProject'],
  // The plan of a team: the folder and the project's files, before the lead and each member.
  'team/plan.ts': ['checkConnection'],
  // A member restarted by `refresh` or `set`: the account of the run, and the folder, before a member is stopped.
  'team/refresh.ts': ['checkTeamAccount', 'checkConnection'],
  // The process of a member, and of the lead in tmux: the recorded folder, read again at the start, then the project's files.
  'team/launch.ts': ['sessionEnv', 'checkProjectUnasked'],
  'team/lead-session.ts': ['sessionEnv', 'checkProjectUnasked'],
};

/** Files that only define the call: the callers above are the ones that check. */
const DEFINES = ['launch.ts', 'team/ports.ts', 'team/tmux-host.ts', 'team/tmux.ts'];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
}

describe('every path that starts a session checks the account first', () => {
  const calling = sources(SRC)
    .map((file) => ({ file: relative(SRC, file).replaceAll(sep, '/'), text: readFileSync(file, 'utf8') }))
    .filter(({ text }) => text.split('\n').some((line) => STARTS.test(line) && !/^\s*(export )?(async )?function |^\s*(override )?start\(|^\s*\*|^\s*\/\//.test(line)));

  it('knows each file that calls them, and no other', () => {
    expect(calling.map((c) => c.file).sort()).toEqual([...Object.keys(ALLOWED), ...DEFINES.filter((f) => calling.some((c) => c.file === f))].sort());
  });

  it.each(Object.entries(ALLOWED))('%s calls the check it names', (file, checks) => {
    const text = calling.find((c) => c.file === file)!.text;
    for (const check of checks) expect(text, `${file} no longer calls ${check}`).toMatch(new RegExp(`\\b${check}\\(`));
  });

  it('sessionEnv, which those two processes call, reads the folder again', () => {
    expect(readFileSync(join(SRC, 'team/account.ts'), 'utf8')).toMatch(/function sessionEnv\(.*\{\n(?:  .*\n|\n)*?  (?:const [^=\n]+= )?checkFolder\(/);
  });

  it('the entry points of a team call the check that reads the folder, before they change or start anything', () => {
    const entry: Record<string, string> = {
      'team/start.ts': "checkTeamAccount(ports, { kind: 'new'",
      'team/resume.ts': "checkTeamAccount(ports, { kind: 'resume'",
      'team/add.ts': "checkTeamAccount(ports, { kind: 'other'",
      'team/refresh.ts': "checkTeamAccount(ports, { kind: 'other'",
      'team/set.ts': "checkTeamAccount(ports, { kind: 'other'",
    };
    for (const [file, call] of Object.entries(entry)) expect(readFileSync(join(SRC, file), 'utf8'), file).toContain(call);
  });
});
