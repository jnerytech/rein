/** Where the members of a team work, said in the same words at its start, in `status` and of a new member (ADR 0032). */
import { recordedTexts } from '../menu-language.js';
import type { Message, Words } from '../message.js';
import { homePath, withPath } from '../terminal.js';
import type { TeamPorts } from './ports.js';
import { activeMembers, memberCwd, type RunMember, type TeamRun } from './registry.js';
import { runWorktreesDir, worktreeBase } from './workspace.js';

type Next = NonNullable<Message['next']>;

/** Where the run's members work, and how new ones would work the other way. */
export function workplaceOf(run: TeamRun, ports: TeamPorts): { said: Words; next: Next } {
  const w = recordedTexts(run.options).workplace;
  const change = (say: string, flag: string): Next => [{ say, commands: [`rein team set ${flag} --run ${run.run}`] }];
  const soon = activeMembers(run).length === 0;
  const { worktrees } = run.options;
  if (!worktrees) {
    // Not offered where the folder cannot have them.
    const canHave = !('reason' in worktreeBase(run.cwd, true, ports.git));
    return { said: withPath((cwd) => w.together(cwd, soon), run.cwd), next: canHave ? change(w.toApart, '--worktrees') : [] };
  }
  const { path, shown } = folderOf(run, ports);
  if (worktrees.newMembers === false) return { said: { shown: w.mixed(homePath(run.cwd), shown), piped: w.mixed(run.cwd, path) }, next: change(w.toApart, '--worktrees') };
  return { said: { shown: w.apart(shown, worktrees.base, soon), piped: w.apart(path, worktrees.base, soon) }, next: change(w.toTogether, '--no-worktrees') };
}

/** Where one member works. */
export function workplaceOfMember(run: TeamRun, member: RunMember): Words {
  const w = recordedTexts(run.options).workplace;
  const base = member.worktree && run.options.worktrees?.base;
  return withPath((cwd) => (base ? w.oneApart(cwd, base) : w.oneTogether(cwd)), memberCwd(run, member));
}

/** The run's folder of worktrees; `wrong`, when its record names none rein would use, says why. */
export function folderOf(run: TeamRun, ports: TeamPorts): { path: string; shown: string; wrong?: string } {
  try {
    const path = runWorktreesDir(run, ports.env);
    return { path, shown: homePath(path) };
  } catch (err) {
    return { path: '?', shown: '?', wrong: (err as Error).message };
  }
}
