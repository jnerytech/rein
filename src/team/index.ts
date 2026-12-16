import { UsageError } from '../args.js';
import type { PersonaCatalog } from '../personas.js';
import { parseTeamArgs, type StartArgs } from './args.js';
import { intro, select } from '@clack/prompts';
import { ask, menuLanguage, openSessionProject, wordKeyHints } from '../interactive.js';
import { MENU_TEXTS, type MenuTexts } from '../menu-texts.js';
import { DEFAULT_LANG } from '../options.js';
import { isIgnored } from '../storage.js';
import {
  attachMember,
  findMember,
  printList,
  printStatus,
  removeMember,
  resolveActiveRun,
  type RunNaming,
  resolveResumable,
  resumeHint,
  stopRun,
} from './commands.js';
import { AmbiguousRunError, type TeamRun } from './registry.js';
import { defaultTeamSource, findTeam, saveTeam, teamFromPersonas, validateTeam, type TeamDef } from './definition.js';
import { teamHelpText } from './help.js';
import { describeAdd } from './add.js';
import { addMember, resumeTeam, RUN_ENV, runMemberSession, startTeam } from './launch.js';
import { runTeamMenu } from './menu.js';
import { attachLine } from './member.js';
import { realPorts } from './ports.js';
import { prune } from './prune.js';
import { sweepRun } from './sweep.js';
import { refreshMembers } from './refresh.js';
import { setQuota, showQuota } from './quota.js';
import { setModelCalls, modelCallsLines } from './model-calls.js';
import { setTeam } from './set.js';
import { editTeam } from './edit.js';
import { timeAgo } from '../session-name.js';

/** Applies command-line overrides to a team definition. */
function withOverrides(def: TeamDef, args: StartArgs): TeamDef {
  const next: TeamDef = { ...def, members: def.members.map((m) => ({ ...m })) };
  if (args.lang) next.lang = args.lang;
  if (args.model) next.model = args.model;
  if (args.effort) next.effort = args.effort;
  if (args.tier) next.tier = args.tier;
  if (args.autocompact) next.autocompact = args.autocompact;
  if (args.permission) next.permission = args.permission;
  if (args.noWorktrees) next.worktrees = false;
  if (args.quota) next.quota = args.quota;
  if (args.modelCalls) next.modelCalls = args.modelCalls;
  if (args.dynamic) {
    next.dynamic = { ...next.dynamic };
    if (args.max !== undefined) next.dynamic.max = args.max;
    if (args.allow) next.dynamic.allow = args.allow;
    if (args.recruitModel) next.dynamic.model = args.recruitModel;
    if (args.recruitEffort) next.dynamic.effort = args.recruitEffort;
    if (args.recruitAutocompact) next.dynamic.autocompact = args.recruitAutocompact;
  }
  return next;
}

async function start(args: StartArgs, catalog: PersonaCatalog): Promise<void> {
  let def: TeamDef;
  let name: string;
  let projectFile: string | undefined;
  if (args.team) {
    const saved = findTeam(args.team);
    if (!saved) throw new UsageError(`No saved team "${args.team}". See rein team list.`);
    def = saved.def;
    name = saved.name;
    if (saved.source === 'project') projectFile = saved.path;
  } else {
    def = teamFromPersonas(args.members ?? []);
    name = args.name ?? (args.dynamic ? 'dynamic' : 'team');
  }
  if (args.team && args.name) name = args.name;
  def = withOverrides(def, args);
  if (args.save) {
    // Never save a team that would not start; startTeam prints the warnings.
    validateTeam(def, new Set(catalog.keys()));
    const where = args.user ? 'user' : args.project ? 'project' : defaultTeamSource();
    const path = saveTeam(args.save, def, where);
    console.error(`rein: saved team ${args.save} to ${path}`);
    if (args.project && isIgnored(path)) console.error(MENU_TEXTS.en.storage.onlyHere);
    name = args.save;
  }
  if (!args.printCmd) await openSessionProject(process.cwd(), catalog, def.lang ?? DEFAULT_LANG);
  startTeam(def, name, catalog, { printCmd: args.printCmd, projectFile });
}

/** Asks which of several teams a subcommand means, in the menu's language. */
async function askWhichRun(runs: TeamRun[], hint: (run: TeamRun, texts: MenuTexts) => string): Promise<TeamRun> {
  const { texts } = menuLanguage();
  wordKeyHints(texts);
  const chosen = await ask(
    select<string>({
      message: texts.launch.whichTeam,
      options: runs.map((r) => ({ value: r.run, label: r.run, hint: hint(r, texts) })),
    }),
    texts,
  );
  return runs.find((r) => r.run === chosen)!;
}

/** How a command words a run name that matches no run, or several, in the menu's language. */
const naming = (command: string, stopped = false): RunNaming => ({ command, texts: menuLanguage().texts.runName, stopped });

/**
 * The team a subcommand acts on: `--run`, else the team of the session it runs in, else the one
 * running in this folder. With several, asks in a terminal and fails elsewhere.
 */
async function pickRun(id: string | undefined, command: string, stopped = false): Promise<TeamRun> {
  try {
    return resolveActiveRun(id || process.env[RUN_ENV] || undefined, false, process.cwd(), naming(command, stopped));
  } catch (err) {
    if (!(err instanceof AmbiguousRunError) || !process.stdin.isTTY || !process.stdout.isTTY) throw err;
    return askWhichRun(err.runs, (r) => r.members.map((m) => m.name).join(', '));
  }
}

/** The team `rein team resume` brings back; with several candidates, asks in a terminal. */
async function pickResumable(id: string | undefined): Promise<TeamRun> {
  try {
    return resolveResumable(id, process.env[RUN_ENV] || undefined, process.cwd(), naming('rein team resume'));
  } catch (err) {
    if (!(err instanceof AmbiguousRunError) || !process.stdin.isTTY || !process.stdout.isTTY) throw err;
    return askWhichRun(err.runs, (r, texts) => resumeHint(r, undefined, undefined, texts));
  }
}

/** Entry point for `rein team ...`. */
export async function runTeam(argv: string[], catalog: PersonaCatalog, lang?: string): Promise<void> {
  const args = parseTeamArgs(argv, process.env, lang);
  switch (args.kind) {
    case 'help':
      console.log(teamHelpText());
      return;
    case 'menu': {
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        console.log(teamHelpText());
        return;
      }
      const language = menuLanguage(args.lang);
      if (language.notice) console.error(`rein: ${language.notice}`);
      intro('rein team');
      const result = await runTeamMenu(catalog, process.cwd(), { language });
      if (result.kind === 'resume') {
        await openSessionProject(result.run.cwd, catalog, result.run.options.lang);
        resumeTeam(result.run, catalog, result.tier ? { change: { tier: result.tier } } : {});
      } else if (result.kind === 'start' && result.confirmed) {
        await openSessionProject(process.cwd(), catalog, result.def.lang ?? language.lang);
        startTeam(result.def, result.name, catalog, { projectFile: result.projectFile });
      }
      return;
    }
    case 'start':
      await start(args, catalog);
      return;
    case 'list':
      printList(new Set(catalog.keys()));
      return;
    case 'status': {
      const id = args.run ?? (process.env[RUN_ENV] || undefined);
      try {
        printStatus(resolveActiveRun(id, true, process.cwd(), naming('rein team status')));
      } catch (err) {
        if (!(err instanceof AmbiguousRunError)) throw err;
        err.runs.forEach((run, i) => {
          if (i) console.log('');
          printStatus(run);
        });
      }
      return;
    }
    case 'stop': {
      const run = await pickRun(args.run, 'rein team stop');
      const stopped = stopRun(run);
      console.log(`Stopped ${stopped} member session${stopped === 1 ? '' : 's'} of team ${run.run}.`);
      return;
    }
    case 'resume': {
      const run = await pickResumable(args.run);
      if (!args.printCmd) await openSessionProject(run.cwd, catalog, run.options.lang);
      resumeTeam(run, catalog, { printCmd: args.printCmd, change: { tier: args.tier, worktrees: args.worktrees } });
      return;
    }
    case 'refresh': {
      const run = await pickRun(args.run, 'rein team refresh');
      refreshMembers(run, args.members, { all: args.all, force: args.force }, catalog);
      return;
    }
    case 'edit':
      console.log(editTeam(args, catalog, menuLanguage(lang).texts));
      return;
    case 'quota': {
      const run = await pickRun(args.run, 'rein team quota');
      if (Object.keys(args.change).length === 0) showQuota(run, realPorts());
      else setQuota(run, args.change, realPorts());
      return;
    }
    case 'calls': {
      const run = await pickRun(args.run, 'rein team calls');
      const ports = realPorts();
      if (args.limit === undefined) for (const line of modelCallsLines(run, ports)) console.log(line);
      else setModelCalls(run, args.limit, ports);
      return;
    }
    case 'set': {
      const run = await pickRun(args.run, 'rein team set');
      setTeam(run, args, catalog);
      return;
    }
    case 'remove': {
      const run = await pickRun(args.run, `rein team remove ${args.member}`);
      const member = removeMember(run, args.member);
      console.log(`Removed ${member.name} from team ${run.run}.`);
      // Its session is stopped: now its worktree can go, or be kept with the work in it (ADR 0005, S5).
      sweepRun(run.run, realPorts(), { members: [member.name], leaving: true, discard: args.discard });
      return;
    }
    case 'sweep': {
      const run = await pickRun(args.run, 'rein team sweep', true);
      const members = args.members.map((name) => findMember(run, name).name);
      const entries = sweepRun(run.run, realPorts(), { members: members.length ? members : undefined });
      if (!entries.length) console.log(`Team ${run.run} has no worktrees to sweep.`);
      return;
    }
    case 'attach':
      process.exitCode = attachMember(await pickRun(args.run, `rein team attach ${args.member}`), args.member);
      return;
    case 'add': {
      const run = await pickRun(args.run, `rein team add ${args.target}`);
      const opts = { fresh: args.fresh, name: args.name, autocompact: args.autocompact };
      if (args.printCmd) {
        for (const line of describeAdd(run, args.target, opts, catalog)) console.log(line);
        return;
      }
      const { member, revived, removedAt, resumes } = addMember(run, args.target, opts, catalog);
      if (!revived) {
        console.log(`Added ${member.name} (${member.persona}) to team ${run.run}.`);
        console.log(`  session: ${member.session}  (message it with SendMessage; it will introduce itself to ${run.lead.session})`);
      } else {
        const how = resumes
          ? `resuming its conversation${removedAt ? ` (removed ${timeAgo(new Date(removedAt))})` : ''}`
          : 'as a new session (it had never saved a conversation)';
        console.log(`Brought back ${member.name} (${member.persona}) to team ${run.run}, ${how}.`);
        const next = resumes ? `it will tell ${run.lead.session} it is back` : `it will introduce itself to ${run.lead.session}`;
        console.log(`  session: ${member.session}  (${next})`);
      }
      console.log(`  open it: ${attachLine(member, realPorts().host)}`);
      return;
    }
    case 'prune':
      await prune(args);
      return;
    case 'member': {
      const event = args.refreshed ? { refreshed: true as const } : args.revived ? { removedAt: args.removedAt } : undefined;
      runMemberSession(args.run, args.member, catalog, event);
      return;
    }
  }
}
