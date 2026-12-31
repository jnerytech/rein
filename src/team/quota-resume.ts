/**
 * The automatic resume of a team's quota limit (ADR 0013, decision 6): bringing back the members whose session was
 * closed, once a held team's window has reset. Whether the rein may free the team by itself is in `quota-verdict.ts`.
 */
import { recordedTexts, recordedLang } from '../menu-language.js';
import { loadPersonas, projectPersonaDir } from '../personas.js';
import { privatePersonasOf } from '../project.js';
import { checkTeamAccount } from './account.js';
import { unaskedRefusal } from './add-opencode.js';
import type { TeamPorts } from './ports.js';
import { checkPersonas, conversationOf, planResume, planResumeSteps } from './resume.js';
import { runPlan } from './plan.js';
import { requireNoQuestions } from './start-checks.js';
import { catalogFor } from './repo-only.js';

/** Keeps in the record why each was not brought back, for `rein team status`. Its next start takes it off. */
function keepReasons(runId: string, refusals: ReadonlyMap<string, string>, ports: TeamPorts): void {
  ports.runs.update(runId, (latest) => {
    for (const member of latest.members) if (member.program && refusals.has(member.name)) member.program.heldBack = refusals.get(member.name);
  });
}

/**
 * Brings back the members whose session is closed (the hard brake, a reboot of one session), with the steps of
 * `rein team resume` and none of its questions: when it would ask one (the account, the network, a folder to trust),
 * nobody starts and `tell` says to run `rein team resume`. Only the lead's process calls it. Returns who started.
 * A team the user stopped is not brought back, whenever the stop came.
 */
export function reviveMembers(runId: string, ports: TeamPorts, tell: (message: string) => void): string[] {
  const run = ports.runs.read(runId);
  if (run.stoppedAt) return [];
  const t = recordedTexts(run.options).quota.notice;
  const whole = planResume(run, undefined, ports);
  // One on another program that a check with no question refuses stays down (ADR 0021, step 2a). Nobody typed a command
  // that could show why, so the lead is told, and `rein team status` keeps it.
  const refusals = new Map(whole.members.flatMap(({ member, action }) => {
    const why = action === 'keep' || member.program === undefined ? undefined : unaskedRefusal(run, member, ports);
    return why === undefined ? [] : [[member.name, why] as const];
  }));
  const decision = { ...whole, members: whole.members.filter((p) => !refusals.has(p.member.name)) };
  if (refusals.size > 0) keepReasons(runId, refusals, ports);
  const note = refusals.size > 0 ? t.reviveOtherProgram([...refusals].map(([name, why]) => `${name}: ${why}`).join(' ')) : undefined;
  // One message: tmux shows one at a time, and a second would cover the first.
  const say = (...messages: (string | undefined)[]): void => {
    const lines = [...messages, note].filter((line) => line !== undefined);
    if (lines.length > 0) tell(lines.join(' '));
  };
  const down = decision.members.filter((p) => p.action !== 'keep');
  if (down.length === 0) {
    say();
    return [];
  }
  const names = down.map((p) => p.member.name).join(', ');
  try {
    const catalog = catalogFor(run, loadPersonas(undefined, undefined, projectPersonaDir(run.cwd), privatePersonasOf(run.cwd)));
    checkPersonas(run, catalog);
    // No terminal to answer in: a question that would be asked fails here instead.
    checkTeamAccount({ ...ports, ask: undefined }, { kind: 'resume', cwd: run.cwd, lang: recordedLang(run.options), run });
    ports.host.check?.();
    requireNoQuestions(run, down.map((p) => p.member), ports);
    const ids = new Map(down.map((p) => [p.member.name, conversationOf(run, p.member, ports)]));
    // Nor at each start: `ports` here are the lead's, whose terminal Claude Code holds.
    const result = runPlan(planResumeSteps(run, decision, catalog, ports.now().toISOString(), ids, ports, { automatic: true }), { ...ports, ask: undefined });
    // Stopped meanwhile: what the user did last is not answered with a report of a resume.
    if (result.stopped) return [];
    say(
      result.started.length > 0 ? t.revived(result.started.join(', ')) : undefined,
      result.unentered.length > 0 ? t.reviveFailed(result.unentered.map((u) => u.name).join(', ')) : undefined,
    );
    return result.started;
  } catch {
    say(t.reviveFailed(names));
    return [];
  }
}
