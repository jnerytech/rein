/** Where Claude Code's warning about skipped permission checks counts as accepted, as tried with 2.1.358 (ADR 0012, section 5). */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bypassWarning } from '../src/claude-settings.js';
import { write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const YES = '{"skipDangerousModePermissionPrompt":true}';
const NO = '{"skipDangerousModePermissionPrompt":false}';
const OFF = '{"permissions":{"disableBypassPermissionsMode":"disable"}}';

/** What is found with these files, by their place. */
function found(files: Partial<Record<'user' | 'shared' | 'local' | 'managed' | 'dropIn' | 'remote', string>>, managed = true): string {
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
  return bypassWarning(join(base, 'claude'), project, managed ? place.managed : join(base, 'none', 'managed-settings.json'));
}

describe('bypassWarning', () => {
  it.each([
    ['nothing anywhere', {}, 'asks'],
    ['the user’s settings', { user: YES }, 'settled'],
    ['a no there', { user: NO }, 'asks'],
    ['a text in place of true', { user: '{"skipDangerousModePermissionPrompt":"true"}' }, 'asks'],
    ['the project’s shared settings, which Claude Code does not take', { shared: YES }, 'asks'],
    ['the project’s local settings', { local: YES }, 'settled'],
    ['a yes and a no', { user: YES, local: NO }, 'settled'],
    ['the managed settings', { managed: YES }, 'settled'],
    ['a managed file of the folder', { dropIn: YES }, 'settled'],
    ['the mode turned off by the user', { user: OFF }, 'settled'],
    ['the mode turned off by the project', { shared: OFF }, 'settled'],
    ['a policy that rein does not read', { remote: '{}' }, 'unknown'],
    ['settings that cannot be understood', { user: '{"skip' }, 'unknown'],
    ['settings with a part of the wrong shape', { user: '{"permissions":null}', local: '[]' }, 'unknown'],
  ] as const)('%s', (_, files, answer) => {
    expect(found(files)).toBe(answer);
  });
});
