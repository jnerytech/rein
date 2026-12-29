/**
 * `rein setup facts`, `save` and `show` (ADR 0033, section 2): what the skill `/rein:setup` runs in a session, with no
 * question. They change no setting, no instruction and no team: `save` keeps a draft that a person says yes to later, in
 * a terminal. What they say is English, since a session reads it.
 */
import { contextFiles } from '../project.js';
import { keyLine } from '../notes.js';
import { clean } from '../shared/clean-text.js';
import { badLine } from '../say.js';
import { RUN_ENV } from '../shared/run-record.js';
import { ALL_COMPLEMENT, complementNames } from '../personas.js';
import { type FactsPorts, setupFacts } from './facts.js';
import { layerOf, MAINTAINER, maintainerPath, MAX_PLAN_BYTES, type PlanWorld, presentText, savePlan } from './plan.js';
import { readPlanText } from './plan-text.js';

const USAGE = 'Usage: rein setup facts | rein setup save, with the plan on standard input | rein setup show <all|persona> | rein setup show persona maintainer';
/** Set by rein in the session it opens for the setup: that rein waits for the session to end, and shows the plan by itself. */
export const SETUP_SESSION_ENV = 'REIN_SETUP_SESSION';

export interface SetupPorts extends FactsPorts {
  input: () => Promise<string>;
  out: (text: string) => void;
  err: (text: string) => void;
}

/** What the person types next, for the way this session was opened. */
function nextStep(env: NodeJS.ProcessEnv): string {
  if (env[RUN_ENV]) return 'To see it and apply it, the person leaves the lead with /exit and runs rein team resume.';
  return `To see it and apply it: /exit${env[SETUP_SESSION_ENV] ? '' : ', then rein'}.`;
}

/** The present text of a file of instructions, or of the maintainer; undefined when there is none. */
function presentFile(words: readonly string[], world: PlanWorld): string | undefined {
  const [first, second] = words;
  if (first === 'persona' && second === MAINTAINER && words.length === 2) return presentText(maintainerPath(world, layerOf(world, undefined)));
  if (first === undefined || words.length > 1 || !(first === ALL_COMPLEMENT || complementNames().has(first) || world.catalog.has(first))) throw badLine(USAGE);
  return presentText(contextFiles(world.cwd, first, world.env).paths[layerOf(world, undefined)]);
}

/** Runs one of them; false when it refused, for the exit code. */
export async function runSetup(argv: readonly string[], world: PlanWorld, ports: SetupPorts): Promise<boolean> {
  const [word, ...rest] = argv;
  if (word === 'show') {
    const text = presentFile(rest, world);
    // It runs with no question asked, so it gives nothing that a session should not have.
    let problem: string | undefined;
    if (text === undefined) problem = 'there is no such file in this project yet';
    else if (keyLine(text) !== undefined) problem = 'it holds what looks like a key, so it is not shown';
    if (problem === undefined) ports.out(clean(text!));
    else ports.err(`rein: ${rest.join(' ')}: ${problem}.`);
    return problem === undefined;
  }
  if (rest.length || (word !== 'facts' && word !== 'save')) throw badLine(USAGE);
  if (word === 'facts') {
    ports.out(JSON.stringify(setupFacts(world, ports)));
    return true;
  }
  const text = await ports.input();
  const read = Buffer.byteLength(text) > MAX_PLAN_BYTES ? { problems: [`It is over ${MAX_PLAN_BYTES / 1024} KB.`] } : readPlanText(text, world);
  if ('problems' in read) {
    const { problems } = read;
    const count = problems.length === 1 ? 'One thing' : `${problems.length} things`;
    ports.err([`rein: the plan was not kept. ${count} to correct:`, ...problems.map((one) => `  ${one}`)].join('\n'));
    return false;
  }
  savePlan(read.plan, world);
  ports.out(`Plan kept. Nothing has changed yet. ${nextStep(world.env)}`);
  return true;
}
