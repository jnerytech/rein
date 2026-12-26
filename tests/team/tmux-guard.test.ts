import { describe, expect, it } from 'vitest';
import { leadSettings } from '../../src/team/lead-settings.js';
import { memberTmuxSettings } from '../../src/team/lead-place.js';

// ADR 0027, section 5: a command of a session of a team must not close the team by a slip.

const RUN = 'shop-team-01';
const rulesOf = (settings: object): string[] => (settings as { permissions: { deny: string[] } }).permissions.deny;
const member = rulesOf(memberTmuxSettings(RUN));
const lead = rulesOf(leadSettings());

/**
 * Whether a `Bash` rule refuses a simple command, as Claude Code 2.1.358 reads one (tried with the real one): the
 * assignments before it are left out, `*` stands for any text, and `:*` for the command alone or with arguments.
 */
function refused(rules: string[], command: string): boolean {
  const simple = command.replace(/^(\w+=\S* )+/, '');
  return rules.some((rule) => {
    const pattern = /^Bash\((.*)\)$/.exec(rule)?.[1];
    if (pattern === undefined) return false;
    const prefix = pattern.endsWith(':*');
    const body = (prefix ? pattern.slice(0, -2) : pattern).split('*').map((part) => part.replace(/[.?+^$()[\]{}|\\]/g, '\\$&')).join('.*');
    return new RegExp(`^${body}${prefix ? '( .*)?' : ''}$`, 's').test(simple);
  });
}

const CLOSE_THE_TEAM = [
  'TMUX_TMPDIR=/tmp/trial tmux kill-server', // What closed a team on 2026-12-25.
  'tmux kill-server',
  'tmux kill-session',
  'tmux kill-session -a',
  'tmux kill-session -aC',
  `tmux kill-session -t rein-${RUN}-lead-01 -a`,
];

const HARMLESS = [
  'tmux -L mine kill-server',
  'tmux -S /tmp/trial/socket kill-server',
  'tmux -L mine kill-session -a',
  'tmux kill-session -t my-app',
  'tmux list-sessions',
  `rein team stop ${RUN}`,
  'echo "tmux kill-server"',
];

describe('the tmux deny rules of a team', () => {
  it.each(CLOSE_THE_TEAM)('refuse %s, to a member and to the lead', (command) => {
    expect(refused(member, command)).toBe(true);
    expect(refused(lead, command)).toBe(true);
  });

  it.each(HARMLESS)('let %s through', (command) => {
    expect(refused(member, command)).toBe(false);
    expect(refused(lead, command)).toBe(false);
  });

  it.each([`tmux kill-session -t rein-${RUN}-tester-01`, `tmux kill-window -t =rein-${RUN}-tester-01:`, `tmux kill-pane -t rein-${RUN}-lead-01`, `tmux send-keys -t rein-${RUN}-lead-01 y`])('refuse a member %s', (command) => {
    expect(refused(member, command)).toBe(true);
  });

  it('end the lead\'s name at -lead, as tmux takes the start of a name for it', () => {
    expect(refused(member, `tmux send-keys -t rein-${RUN}-lead y`)).toBe(true);
  });

  it('let the lead close a session of the team by name, as rein tells it to', () => {
    expect(refused(lead, `tmux kill-session -t =rein-${RUN}-tester-01`)).toBe(false);
  });
});
