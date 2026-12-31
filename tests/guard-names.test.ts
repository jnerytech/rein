/** How a hook of the person's is named to them (ADR 0036): by what it runs, with no argument, and by when it runs. */
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { asLines, commandWord, hookParts, namedGuards, shortWord, whyBroken } from '../src/guard-names.js';
import { guardsOf } from '../src/guards.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const CMD = String.raw`C:\WINDOWS\System32\cmd.exe`;
const SCRIPT = String.raw`C:\Users\ana\.claude\hooks\on-event.cmd`;
/** The events of the list a person saw, eleven lines that all read "hook C:\WINDOWS\System32\cmd.exe ...". */
const EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'UserPromptSubmit', 'PermissionRequest', 'PostToolBatch', 'Stop', 'SubagentStop', 'PreCompact', 'PostCompact', 'SessionStart'];

const named = (command: string, args?: string[]): string => shortWord(commandWord(command, args));

function hooksOf(hook: object) {
  const home = tmpDir('rein-guard-names-');
  write(join(home, 'here'), '');
  const hooks = Object.fromEntries(EVENTS.map((event) => [event, [{ hooks: [hook] }]]));
  return guardsOf({ files: [{ file: '/u/settings.json', settings: { hooks }, folder: '/u', from: 'user' }], repository: [], claudeDir: home, projects: [home] });
}

describe('a hook whose program is a shell or a runner', () => {
  it.each([
    [`${CMD} /d /s /c "${SCRIPT}" --token abc123`, 'on-event.cmd'],
    [`${CMD} /c ""${SCRIPT}" abc123"`, 'on-event.cmd'],
    [String.raw`powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\hooks\check.ps1 -Token abc123`, 'check.ps1'],
    ['pwsh -NoLogo -Command "Invoke-Guard -Key abc123"', 'Invoke-Guard'],
    ['bash -euo pipefail ~/bin/no-force-push.sh abc123', 'no-force-push.sh'],
    ['sh -c "cd /srv && TOKEN=abc123 ./check.sh --key abc123"', 'check.sh'],
    ['/usr/bin/env python3 /opt/guards/scan.py abc123', 'scan.py'],
    ['node --no-warnings /opt/guards/scan.mjs --key=abc123', 'scan.mjs'],
    ['npx -y @acme/guard@latest --key abc123', '@acme/guard@latest'],
    ['uvx ruff-guard abc123', 'ruff-guard'],
    // A folder with the letters of the person's language.
    [String.raw`cmd /c "C:\Users\João\hooks\on-event.cmd" abc123`, 'on-event.cmd'],
    ['env -u MY_TOKEN --chdir /srv/abc123 MODE=abc123 node /opt/scan.js abc123', 'scan.js'],
    ['/usr/bin/env -S python3 -u /opt/scan.py abc123', 'scan.py'],
  ])('names what %s runs', (command, expected) => {
    expect(named(command)).toBe(expected);
  });

  it('names what the program runs when the arguments are apart', () => {
    expect(named(CMD, ['/c', SCRIPT, 'abc123'])).toBe('on-event.cmd');
    expect(named('node', ['/opt/guards/scan.js', '--key', 'abc123'])).toBe('scan.js');
  });

  it('takes a path with blanks whole when the file is there', () => {
    const script = join(tmpDir('rein guard names-'), 'my guard.sh');
    write(script, '');
    expect(named('sh', ['-c', script])).toBe('my guard.sh');
  });

  it.each([
    // A word after a switch rein does not know can be its value.
    ['npx --header "Authorization: Bearer abc123" acme-remote', 'npx'],
    ['npx --api-key abc123 acme-remote', 'npx'],
    ['node --secret ab/abc123 /opt/scan.js', 'node'],
    ['powershell -NoProfile -Token abc123 C:/hooks/check.ps1', 'powershell'],
    // Code and text given on the line.
    ['python3 -c "print(\'abc123\')"', 'python3'],
    ['node -e "send(\'abc123\')"', 'node'],
    ['powershell -EncodedCommand YWJjMTIz', 'powershell'],
    ['bash -s abc123', 'bash'],
    // A text that ends like a script and is a command with its arguments.
    ['cmd /c "notify abc123 then.cmd"', 'notify'],
    ['sh -c "curl -u me:abc123 https://x.dev/a.sh"', 'sh'],
    ['bash -c "TOKEN=abc123"', 'bash'],
    ['env --chdir abc123 node x.js', 'x.js'],
    ['env --unknown abc123 node x.js', 'env'],
    ['npx -y me:abc123@acme-remote', 'npx'],
  ])('shows no argument of %s', (command, expected) => {
    expect(named(command)).toBe(expected);
  });
});

describe('the hooks of one script on many events', () => {
  const guards = hooksOf({ type: 'command', command: `${CMD} /d /s /c "${SCRIPT}" --key abc123` });

  it('are listed by the script, and keep the name the saved list has', () => {
    const hooks = guards.things.filter((thing) => thing.kind === 'hook');
    expect(hooks).toHaveLength(EVENTS.length);
    expect(new Set(hooks.map((thing) => thing.shown))).toEqual(new Set(['on-event.cmd']));
    expect(hooks[0]!.name).toBe(`PreToolUse: ${CMD}`);
  });

  it('are one line, with how many moments, and no name of an event or argument', () => {
    const shown = new Map(guards.things.map((thing) => [thing.name, thing.shown!]));
    for (const [texts, line] of [[MENU_TEXTS.en, /^on-event\.cmd \(at \d+ moments\)$/], [MENU_TEXTS['pt-BR'], /^on-event\.cmd \(em \d+ momentos\)$/]] as const) {
      const said = namedGuards(texts, guards.on, shown);
      expect(said).toEqual([expect.stringMatching(line)]);
      for (const event of EVENTS) expect(said.join(' ')).not.toContain(event);
    }
    expect(asLines(guards.things.filter((thing) => thing.isGuard))).toHaveLength(1);
  });

  it('say each moment in words', () => {
    for (const texts of [MENU_TEXTS.en, MENU_TEXTS['pt-BR']]) {
      for (const { name } of guards.things) {
        const { event, matcher } = hookParts(name)!;
        expect(texts.bring.screen.when(event, matcher), event).not.toContain(event);
      }
    }
  });
});

describe('a hook whose program is not there', () => {
  it('says which program, though the hook is shown by the script it runs, which is there', () => {
    const home = tmpDir('rein-guard-names-');
    const script = join(home, 'on-event.sh');
    write(script, '');
    // With the drive on Windows: rein leaves a path that starts with `/` to Git Bash there, and does not look it up.
    const python = resolve('/opt/none/python3');
    const hooks = { PreToolUse: [{ hooks: [{ type: 'command', command: `"${python}" "${script}" --key abc123` }] }] };
    const { things, broken } = guardsOf({ files: [{ file: '/u/settings.json', settings: { hooks }, folder: '/u', from: 'user' }], repository: [], claudeDir: home, projects: [home] });
    expect(things[0]!.shown).toBe('on-event.sh');
    expect(broken).toEqual([expect.objectContaining({ why: 'program', missing: python })]);
    expect(whyBroken(MENU_TEXTS.en, 'program', broken[0]!.missing)).toBe(`there is no ${python}`);
    expect(whyBroken(MENU_TEXTS['pt-BR'], 'program', broken[0]!.missing)).toBe(`${python} não existe`);
  });
});

describe('a moment', () => {
  it('has words of its own after an action and after one that fails', () => {
    for (const texts of [MENU_TEXTS.en, MENU_TEXTS['pt-BR']]) {
      for (const matcher of ['', 'Bash']) expect(texts.bring.screen.when('PostToolUse', matcher)).not.toBe(texts.bring.screen.when('PostToolUseFailure', matcher));
    }
  });
});

describe('two scripts of one name', () => {
  it('are told apart by their folders', () => {
    const home = tmpDir('rein-guard-names-');
    const entry = (folder: string) => ({ hooks: [{ type: 'command', command: `/opt/${folder}/check.sh` }] });
    const hooks = { PreToolUse: [entry('one'), entry('two')] };
    const { things } = guardsOf({ files: [{ file: '/u/settings.json', settings: { hooks }, folder: '/u', from: 'user' }], repository: [], claudeDir: home, projects: [home] });
    expect(things.map((thing) => thing.shown)).toEqual(['one/check.sh', 'two/check.sh']);
  });
});
