/**
 * `rein team lead-session <run>`, internal: what the lead's tmux session runs (ADR 0027, section 2), and the command
 * and environment that start it. As a member's process, it takes the account from the run record, never from the
 * tmux server, and asks nothing: a member could type the answer in its pane.
 */
import { recordedTexts, recordedLang } from '../menu-language.js';
import { fileURLToPath } from 'node:url';
import { claudeBin, type SessionEnd } from '../launch.js';
import { textsFor } from '../menu-texts.js';
import type { PersonaCatalog } from '../personas.js';
import { profileEnv, type ProfileSession } from '../profile-session.js';
import { saidIn, usage } from '../say.js';
import { folderHooks, sessionEnv } from './account.js';
import { checkProjectUnasked } from './connection-check.js';
import type { HostSpec } from './host.js';
import { memoryForHub } from '../memory/progress.js';
import { hubFolders, hubPluginArgs } from './hub.js';
import { writeLeadEnd } from './lead-end.js';
import { LEAD_PLACE_ENV, leadSessionId, leadView } from './lead-place.js';
import type { ResumeNote } from './member.js';
import { modelCallsWatcher } from './model-calls.js';
import { resumeSuspended } from './pane-resume.js';
import { realPorts, type TeamPorts } from './ports.js';
import { fileArgs, profileFilesOf, sessionOf, translatorBefore, type ProfileFiles } from './profiles.js';
import { quotaWatcher } from './quota-watch.js';
import { refuseOlder, stateDir, type TeamRun } from './registry.js';
import { emptyForwarded, forwardedEnv, leadArgs, RUN_ENV, sessionResumeId, takesNewPrompt } from './session-args.js';
import { hasTrueColour } from './tmux.js';
import { catalogFor } from './repo-only.js';

/** What the command that starts the lead's session tells its process. */
export interface LeadStart {
  /** The team's first start: when `claude` never runs, a team with no member is forgotten. */
  first?: boolean;
  /** What `rein team resume` did, told to the lead: a date and member names. */
  note?: ResumeNote;
}

/** The command the lead's tmux session runs: this same rein. A profile goes by the paths of its files, never a key. */
export function leadCommand(run: TeamRun, env: NodeJS.ProcessEnv, { first, note }: LeadStart = {}): string[] {
  const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
  const files = run.lead.gateway === undefined ? [] : fileArgs(profileFilesOf(run, env));
  const names = (flag: string, list: string[]): string[] => (list.length ? [flag, list.join(',')] : []);
  const resumed = note ? ['--resumed', note.at.toISOString(), ...names('--restarted', note.restarted), ...names('--fresh', note.fresh)] : [];
  return [process.execPath, cli, 'team', 'lead-session', run.run, ...files, ...(first ? ['--first'] : []), ...resumed];
}

/** What keeps the lead connected to the editor the command was run from: only values of these shapes are passed on. */
const EDITOR_ENV: Record<string, RegExp> = { CLAUDE_CODE_SSE_PORT: /^\d+$/, ENABLE_IDE_INTEGRATION: /^(true|false)$/ };

/** What tmux is told of the terminal's environment for the lead's session; anything else comes from the tmux server. */
export function leadEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  // The unset ones too, or the server's values would stand in for them.
  const editor = Object.entries(EDITOR_ENV).map(([name, shape]) => [name, shape.test(env[name] ?? '') ? env[name]! : '']);
  // Claude Code draws 256 colours in tmux unless told that the terminal has more.
  const colours: Record<string, string> = hasTrueColour(env) ? { COLORTERM: env.COLORTERM!, CLAUDE_CODE_TMUX_TRUECOLOR: '1' } : {};
  return { ...forwardedEnv(env), ...(Object.fromEntries(editor) as Record<string, string>), ...colours };
}

/** The lead's session: what `host.start(leadSessionId(run))` is given. */
export function leadSpec(run: TeamRun, env: NodeJS.ProcessEnv, start: LeadStart = {}): HostSpec {
  return { cwd: run.cwd, argv: leadCommand(run, env, start), env: leadEnv(env), view: leadView(recordedTexts(run.options)) };
}

/** The ticks that exist, as one; undefined when none does. */
export function bothTicks(...ticks: (undefined | (() => void))[]): (() => void) | undefined {
  const live = ticks.filter((t): t is () => void => t !== undefined);
  return live.length === 0 ? undefined : () => live.forEach((tick) => tick());
}

/**
 * Runs the lead in this pane. However it ends, a failure before `claude` included, it says so in `lead-end.json`
 * and then sends the terminals that watch it back, so none is left on a dead pane.
 */
export function runLeadSession(runId: string, catalog: PersonaCatalog, start: LeadStart & { files?: ProfileFiles }, given?: TeamPorts): void {
  const first = given ?? realPorts();
  let ports = first;
  let lang: string | undefined;
  const ended = (end: SessionEnd): void => {
    const id = leadSessionId(runId);
    // `/restart` can open the lead again before this process is done: the name, the terminals on it and how it ends
    // are then the new lead's.
    if (ports.host.isReplaced?.(id, first.env)) return;
    writeLeadEnd(runId, end, ports.now(), ports.env);
    ports.host.release?.(id);
  };
  // A team is forgotten only once `claude` was about to run: what stops it before is answered with `rein team resume`.
  let forgets = false;
  const notStarted = (code: number): void => {
    if (forgets) {
      try {
        ports.runs.remove(runId, { keepIf: (run) => run.members.length > 0 });
      } catch {
        // The failure of the start is the one to report.
      }
    }
    ended({ code });
  };
  try {
    const run = first.runs.read(runId);
    refuseOlder(run);
    lang = recordedLang(run.options);
    const personas = catalogFor(run, catalog);
    const { folder, env } = sessionEnv(run, first.env, run.lead);
    ports = given ? { ...given, env } : realPorts(env);
    checkProjectUnasked(run, run.cwd, ports);
    forgets = start.first === true;
    const { files } = start;
    if (run.lead.gateway !== undefined && files === undefined) throw usage((t) => t.teamErrors.leadProfileNoFiles(run.run));
    const profile = files === undefined ? undefined : sessionOf(run, run.lead, files, ports.env);
    ports.chdir(run.cwd);
    // Without the hub nobody delivers what a member on another program writes, and it cannot be told.
    ports.sessions.record(run.run, run.lead.session, hubPluginArgs().length > 0 && takesNewPrompt(sessionResumeId(run, run.lead, ports), ports));
    // As for a member: with a translator, it starts and the arguments are built just before `claude`, in this process.
    const translated = profile?.translator !== undefined;
    const build = (live?: ProfileSession): string[] => leadArgs(run, personas, undefined, start.note, ports, { files, session: live });
    ports.exec(claudeBin(ports.env), translated ? [] : build(), {
      env: {
        ...folderHooks(first.env, folder),
        ...emptyForwarded(first.env),
        ...Object.fromEntries(Object.keys(EDITOR_ENV).filter((name) => !first.env[name]).map((name) => [name, undefined])),
        [RUN_ENV]: run.run,
        [LEAD_PLACE_ENV]: 'own',
        ...hubFolders(stateDir(ports.env), folder.dir),
        ...memoryForHub(run.cwd, run.lead.gateway, ports.env),
        ...(translated ? {} : profileEnv(profile, first.env)),
      },
      tick: bothTicks(quotaWatcher(run.run, 'lead', ports), modelCallsWatcher(run.run, 'lead', ports)),
      // In its tmux pane nothing brings back a claude that Ctrl+Z suspended.
      ...(ports.env.TMUX_PANE ? { beside: resumeSuspended } : {}),
      ...translatorBefore(profile, build, ports.env, lang, first.env),
      onExit: ended,
      onNotStarted: () => notStarted(127),
    });
  } catch (err) {
    // Printed here, before the terminals are sent back: they show the last lines of this pane.
    ports.out.warn(`rein: ${lang === undefined ? (err as Error).message : saidIn(err, textsFor(lang))}`);
    process.exitCode = 1;
    notStarted(1);
  }
}
