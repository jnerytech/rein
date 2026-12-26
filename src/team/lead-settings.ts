import { commandDenies } from '../claude-settings.js';
import { tmuxServerDenies } from './lead-place.js';

/** Commands a team's lead may not run: integration and destructive git (ADR 0004, section 2). */
export const LEAD_DENIED_COMMANDS = [
  'git commit',
  'git push',
  'git merge',
  'git rebase',
  'git reset',
  'git restore',
  'git checkout',
  'git stash',
  'npm publish',
  'npm version',
  'gh pr merge',
  'gh release',
];

/**
 * The `--settings` JSON of a team's lead (ADR 0004, section 2): deny rules on the commands that integrate, which are
 * devops's; and on the tmux commands that would close the team by a slip (ADR 0027, section 5). The lead writes files as
 * any session does; its persona leaves product code to the members.
 */
export function leadSettings(): object {
  return { permissions: { deny: [...commandDenies(LEAD_DENIED_COMMANDS), ...tmuxServerDenies()] } };
}
