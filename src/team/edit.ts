/**
 * `rein team edit` (ADR 0010, section 1): changes the cost tier, the worktrees or the member limit of
 * a saved team file. Nothing starts; a running team is changed with `rein team set`.
 */
import { RefusedError, UsageError } from '../errors.js';
import { terminalAsk } from '../ask-sync.js';
import type { PersonaCatalog } from '../personas.js';
import type { MenuTexts } from '../menu-texts.js';
import { DEFAULT_TIER } from '../options.js';
import { isIgnored } from '../storage.js';
import { DEFAULT_DYNAMIC_MAX, findTeam, invalidReason, saveTeam, userTeamDir, type TeamDef } from './definition.js';
import type { TeamPorts } from './ports.js';
import { changeFlags, raisedLimitWarning, refuseRaise, type TeamChange, type TeamSetting } from './set.js';
import { usage } from '../say.js';

export interface TeamEdit extends TeamSetting {
  team: string;
  /** `--project`: the file must be the project's. */
  project: boolean;
}

/** `def` with the change made: `--worktrees` is the default, so it leaves no key behind. */
export function changedTeam(def: TeamDef, change: TeamChange): TeamDef {
  const next: TeamDef = { ...def };
  if (change.tier) next.tier = change.tier;
  if (change.worktrees === true) delete next.worktrees;
  if (change.worktrees === false) next.worktrees = false;
  return next;
}

const thisTerminal = (): Pick<TeamPorts, 'env' | 'ask'> => ({ env: process.env, ask: terminalAsk() });

/** Writes the change back to the file `rein team <team>` would start from, and returns what to say. */
export function editTeam(
  edit: TeamEdit,
  catalog: PersonaCatalog,
  texts: MenuTexts,
  cwd: string = process.cwd(),
  userDir: string = userTeamDir(),
  who: Pick<TeamPorts, 'env' | 'ask'> = thisTerminal(),
): string {
  const saved = findTeam(edit.team, cwd, userDir);
  if (!saved) throw usage((t) => t.commandErrors.noSavedTeam(edit.team));
  // A project team already comes first: the flag only refuses to fall back to the user's file.
  if (edit.project && saved.source !== 'project') throw usage((t) => t.teamErrors.noProjectTeam(edit.team));
  const def = changedTeam(saved.def, edit);
  let warning: string | undefined;
  if (edit.max !== undefined) {
    const { dynamic } = saved.def;
    if (!dynamic) throw new RefusedError(texts.change.notDynamic(saved.name));
    const before = dynamic.max ?? DEFAULT_DYNAMIC_MAX;
    refuseRaise(before, edit.max, `rein team edit ${saved.name} ${changeFlags(edit)}${edit.project ? ' --project' : ''}`, texts.change, who);
    warning = raisedLimitWarning(before, edit.max, texts.problems);
    def.dynamic = { ...dynamic, max: edit.max };
  }
  // As with --save: never write a team that would not start.
  const invalid = invalidReason(def, new Set(catalog.keys()), texts.problems);
  if (invalid) throw new UsageError(invalid);
  const path = saveTeam(saved.name, def, saved.source, cwd, userDir);
  const said = texts.change.saved(saved.name, path, def.tier ?? DEFAULT_TIER, def.worktrees !== false, edit.max);
  const notes = saved.source === 'project' && isIgnored(path) ? [texts.storage.onlyHere] : [];
  return [said, ...(warning ? [`rein: ${warning}`] : []), ...notes].join('\n');
}
