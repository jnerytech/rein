/** Where Claude Code's warning about skipped permission checks counts as accepted, as tried with 2.1.358 (ADR 0012, section 5). */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bypassWarning, policiesOf } from '../src/claude-settings.js';
import { write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const YES = '{"skipDangerousModePermissionPrompt":true}';
const NO = '{"skipDangerousModePermissionPrompt":false}';
const OFF = '{"permissions":{"disableBypassPermissionsMode":"disable"}}';

/** What is found with these files, by their place. */
function found(files: Partial<Record<'user' | 'shared' | 'local' | 'managed' | 'dropIn' | 'remote', string>>, inRegistry = false): string {
  const base = tmpDir('rein-bypass-');
  const place = {
    user: join(base, 'claude', 'settings.json'),
    shared: join(base, 'repo', '.claude', 'settings.json'),
    local: join(base, 'repo', '.claude', 'settings.local.json'),
    managed: join(base, 'etc', 'managed-settings.json'),
    dropIn: join(base, 'etc', 'managed-settings.d', '10-company.json'),
    remote: join(base, 'claude', 'remote-settings.json'),
  };
  for (const [name, text] of Object.entries(files)) write(place[name as keyof typeof place], text);
  const project = [{ path: place.shared, local: false }, { path: place.local, local: true }];
  return bypassWarning(join(base, 'claude'), project, { managed: place.managed, unread: [place.remote], inRegistry: () => inRegistry });
}

describe('bypassWarning', () => {
  it.each([
    ['nothing anywhere', {}, 'asks'],
    ['the user’s settings', { user: YES }, 'settled'],
    ['a no there', { user: NO }, 'asks'],
    ['a text in place of true', { user: '{"skipDangerousModePermissionPrompt":"true"}' }, 'asks'],
    ['the project’s shared settings, which Claude Code does not take', { shared: YES }, 'asks'],
    ['the project’s local settings do not count for the person', { local: YES }, 'asks'],
    ['a project local yes with the user’s own no', { user: NO, local: YES }, 'asks'],
    ['a user yes with a project local no', { user: YES, local: NO }, 'settled'],
    ['the managed settings', { managed: YES }, 'settled'],
    ['a managed file of the folder', { dropIn: YES }, 'settled'],
    ['the mode turned off by the user', { user: OFF }, 'settled'],
    ['the mode turned off by the project’s shared settings', { shared: OFF }, 'settled'],
    ['the mode turned off by the project’s local settings', { local: OFF }, 'settled'],
    ['a policy that rein does not read', { remote: '{}' }, 'unknown'],
    ['a managed file that names a program for the policy', { managed: '{"policyHelper":{"path":"/opt/policy"}}' }, 'unknown'],
    ['settings that cannot be understood', { user: '{"skip' }, 'unknown'],
    ['settings with a part of the wrong shape', { user: '{"permissions":null}', local: '[]' }, 'unknown'],
  ] as const)('%s', (_, files, answer) => {
    expect(found(files)).toBe(answer);
  });

  it('a policy in the registry of Windows, which counts only when nothing else has the yes', () => {
    expect(found({}, true)).toBe('unknown');
    expect(found({ user: YES }, true)).toBe('settled');
  });
});

describe('policiesOf', () => {
  const of = (system: Parameters<typeof policiesOf>[1]) => policiesOf('/c', { wsl: false, user: 'ana', ...system }).unread;

  it('names what rein does not read, by system', () => {
    expect(of({ platform: 'linux' })).toEqual([join('/c', 'remote-settings.json')]);
    expect(of({ platform: 'linux', wsl: true })).toContain('/mnt/c/Program Files/ClaudeCode');
    expect(of({ platform: 'darwin' })).toEqual(expect.arrayContaining(['/Library/Managed Preferences/com.anthropic.claudecode.plist', '/Library/Managed Preferences/ana/com.anthropic.claudecode.plist']));
  });

  it('asks the registry only from WSL', () => {
    expect(policiesOf('/c', { platform: 'linux', wsl: false }).inRegistry()).toBe(false);
  });
});
