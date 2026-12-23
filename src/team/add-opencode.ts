/**
 * `rein team add --program opencode` before anything is recorded (ADR 0021, section 6): what would refuse the member, the
 * user's consent to its provider, and what the member will not be able to do.
 */
import type { PersonaCatalog } from '../personas.js';
import { requireOpencodeMember, resolveAddTarget, type AddOptions } from './add.js';
import { allowProvider, type AllowOptions } from './opencode/allow.js';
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
): Promise<void> {
  const latest = ports.runs.read(run.run);
  requireOpencodeMember(latest, target, ports);
  // An unknown persona, or a member's name, is refused before a server starts.
  resolveAddTarget(latest, target, opts, new Set(catalog.keys()), undefined, ports.now());
  const { model, effort } = opts.program;
  await allow({
    cwd: latest.cwd,
    provider: model.split('/')[0]!,
    env: ports.env,
    lang: latest.options.lang,
    ask: ports.ask,
    command: `rein team add ${target} --program opencode --model ${model}${effort === undefined ? '' : ` --effort ${effort}`} --run ${latest.run}`,
  });
  if (target === 'devops') ports.out.warn(`rein: ${textsFor(latest.options.lang).devopsWarning}`);
}
