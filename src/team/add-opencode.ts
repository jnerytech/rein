/**
 * `rein team add --program opencode` before anything is recorded (ADR 0021, section 6): what would refuse the member, the
 * user's consent to its provider, and what the member will not be able to do.
 */
import { RefusedError } from '../errors.js';
import type { PersonaCatalog } from '../personas.js';
import { requireOpencodeMember, resolveAddTarget, type AddOptions } from './add.js';
import { allowProvider, type AllowOptions } from './opencode/allow.js';
import { acceptUnisolated, canIsolate, isolationReasons, type Reason } from './opencode/isolation.js';
import { textsFor } from './opencode/texts.js';
import type { TeamPorts } from './ports.js';
import type { ProgramChoice } from './program.js';
import type { TeamRun } from './registry.js';

export async function prepareOpencodeMember(
  run: TeamRun,
  target: string,
  opts: AddOptions & { program: ProgramChoice },
  catalog: PersonaCatalog,
  ports: TeamPorts,
  allow: (options: AllowOptions) => Promise<void> = allowProvider,
  reasons: () => Reason[] = isolationReasons,
): Promise<{ ownRepository: boolean }> {
  const latest = ports.runs.read(run.run);
  requireOpencodeMember(latest, target, ports);
  // An unknown persona, or a member's name, is refused before a server starts.
  resolveAddTarget(latest, target, opts, new Set(catalog.keys()), undefined, ports.now());
  const { model, effort } = opts.program;
  const { cwd } = latest;
  const { env, ask } = ports;
  const { lang } = latest.options;
  const variant = effort === undefined ? '' : ` --effort ${effort}`;
  const command = `rein team add ${target} --program opencode --model ${model}${variant} --run ${latest.run}`;
  // What this system can hide decides the folder the member gets: settled before anything is recorded. Isolated, its work
  // comes back by its branch, so the team needs worktrees.
  const missing = reasons();
  const isolated = canIsolate(missing);
  if (isolated && !latest.options.worktrees) throw new RefusedError(textsFor(lang).needsWorktree(target));
  if (!isolated) acceptUnisolated({ cwd, env, lang, ask, command }, missing);
  await allow({ cwd, provider: model.split('/')[0]!, env, lang, ask, command });
  if (target === 'devops') ports.out.warn(`rein: ${textsFor(lang).devopsWarning}`);
  return { ownRepository: isolated };
}
