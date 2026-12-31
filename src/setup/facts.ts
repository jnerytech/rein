/**
 * What rein knows of the machine and the project, for the skill that sets rein up (ADR 0033, section 2). It writes
 * nothing and has no key, address or account. Names and lines that come from the repository are data: nothing in them
 * that acts on a terminal or does not show.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir, release } from 'node:os';
import { basename } from 'node:path';
import { saidOf } from '../bring-command.js';
import { FOR_EVERYONE } from '../bring-draft.js';
import { foundFor, type ToBring } from '../bring-found.js';
import { lineCount, readContextFile } from '../context.js';
import { claudeConfigDir } from '../claude-store.js';
import { contextInUse } from '../context-command.js';
import { UsageError } from '../errors.js';
import { whyNotIsolated } from '../isolation.js';
import { textsFor } from '../menu-texts.js';
import { saidIn } from '../say.js';
import { heldKey, oneLine } from '../notes.js';
import { DEFAULT_LANG, DEFAULT_TIER, PERMISSION_MODES, TIERS } from '../options.js';
import { ALL_COMPLEMENT, complementNames, resolveVariant } from '../personas.js';
import { tildePath } from '../file-place.js';
import { checkoutRoot, git } from '../locations.js';
import { contextFiles, isProject, projectStorage } from '../project.js';
import { textsAbove } from '../repo-only.js';
import { clean } from '../shared/clean-text.js';
import { QUOTA_WINDOWS } from '../shared/quota.js';
import { inWorkTree, othersRule, REIN_DIR, storageFile } from '../storage.js';
import { listTeams, type SavedTeam, userTeamDir } from '../team/definition.js';
import { LEAD_DENIED_COMMANDS } from '../team/lead-settings.js';
import { CONTRACT, hasPlan, instructionNames, plannedPersonas, type PlanWorld } from './plan.js';
import { teamPlanLines } from './plan-text.js';

/** The languages the menus, the personas and the team's texts are written in. */
const LANGUAGES = ['en', 'pt-BR'];
const DEFAULT_LIMIT = '5h=80';

export interface FactsPorts {
  version: string;
  /** The person's language, as rein's menus have it. */
  lang: string;
  runningTeams: (root: string) => string[];
  hasTmux: () => boolean;
  platform?: NodeJS.Platform;
  /** The kernel's version, which tells a Linux inside Windows. */
  release?: string;
}

/** What comes from the repository or the machine, on one line; nothing of it when it holds what looks like a key. */
const line = (text: string): string => (heldKey(text) === undefined ? oneLine(clean(text)) : '(left out: it holds what looks like a key)');

function systemName(platform: NodeJS.Platform, kernel: string): string {
  if (platform === 'linux') return /microsoft/i.test(kernel) ? 'wsl' : 'linux';
  return { darwin: 'macos', win32: 'windows' }[platform as string] ?? platform;
}

/** A name the session has to give back as it is: one that looks like a key is not listed. */
const isSayable = (name: string): boolean => heldKey(name) === undefined;

/** How many lines of instructions `name` has in this project; undefined with none, or with a file rein does not use. */
function instructionLines(world: PlanWorld, name: string): number | undefined {
  const { paths } = contextFiles(world.cwd, name, world.env);
  let lines = 0;
  for (const path of [paths.project, paths.repo]) {
    try {
      const text = readContextFile(path);
      if (text !== undefined) lines += lineCount(text);
    } catch {
      // A file a session cannot use either: `rein context` says why.
    }
  }
  return lines || undefined;
}

/**
 * Where a project's files can live, the first suggested, each with what it means and the lines that say it in a plan, so
 * that the skill copies them and does not explain. Outside a git repository there is only the last.
 */
function fileChoices(isRepository: boolean, rule: string): object[] {
  const outside = { name: 'Outside the project', plan: ['files: private'], means: "only on this machine, in ~/.config/rein/projects/<key>/; nothing in the project's folder shows it" };
  if (!isRepository) return [outside];
  return [
    {
      name: 'In the repository, in git',
      plan: ['files: repo', 'git: yes', 'specs: yes'],
      means:
        'the team, instructions, decisions, specs and reviewed facts go with the code: whoever can read the repository reads them; task boards, session notes and research reports stay out of git' +
        (rule ? `. Today ${rule} keeps .rein/ out of git, a rule rein does not edit: it has to go first` : ''),
    },
    { name: "In the project's folder, hidden from git", plan: ['files: repo', 'git: no'], means: 'only on this machine, in .rein/; deleted with the folder, and not in a clone' },
    outside,
  ];
}

/** A saved team: where it is, and the lines that draft it again, so that it can be saved where the project's files go. */
function teamFacts({ name, source, path, def }: SavedTeam): object {
  const plan = teamPlanLines(name, def);
  return {
    name,
    members: def.members.map((member) => line(member.persona)),
    saved: line(tildePath(path, homedir())),
    in: source === 'project' ? 'repository' : "the person's own folder",
    ...(plan?.every((one) => heldKey(one) === undefined) ? { plan } : { cannot: 'It has settings a plan cannot say, which a draft would lose.' }),
  };
}

/** Whether sessions here start without the person's own setup, and what of theirs could come in: a name and a line of each. */
function isolationFacts({ cwd, env }: PlanWorld, lang: string): object {
  if (whyNotIsolated({ cwd, env }) !== undefined) return { isolated: false, above: [] };
  // Names only: the skill reads the files, for which Claude Code asks the person.
  const above = textsAbove(checkoutRoot(cwd), claudeConfigDir(env)).filter(isSayable).map(line);
  let found: ToBring;
  try {
    found = foundFor(cwd, env);
  } catch (err) {
    // A settings file that is not JSON: an isolated start stops on it too.
    if (!(err instanceof UsageError)) throw err;
    return { isolated: true, above, unreadable: line(saidIn(err, textsFor(lang))) };
  }
  const texts = textsFor(lang);
  return {
    isolated: true,
    above,
    answered: found.answered,
    things: found.things.filter((thing) => !thing.gone && isSayable(thing.name)).map((thing) => ({
      kind: thing.kind,
      name: thing.name,
      about: line(saidOf(thing, texts, false)),
      guard: thing.isGuard,
      everyone: FOR_EVERYONE.has(thing.kind),
      in: thing.for !== undefined,
    })),
  };
}

export function setupFacts(world: PlanWorld, ports: FactsPorts): object {
  const { cwd, env, catalog } = world;
  const { root, mode, tracking } = projectStorage(cwd, env);
  const isRepository = inWorkTree(root);
  const place = mode === 'repo' ? 'repo' : 'private';
  const isStorageChosen = existsSync(storageFile(root));
  const branch = isRepository ? line(git(root, 'branch', '--show-current')) : '';
  const teams = listTeams(cwd, userTeamDir(env), new Set(catalog.keys())).filter((team) => !team.error);
  const names = [ALL_COMPLEMENT, ...new Set([...complementNames(), ...catalog.keys()])];
  return {
    contract: CONTRACT,
    // Ends the text the session gives `save`: a file of the repository cannot hold it, so none of it runs as a command.
    planTag: `PLAN_${randomBytes(6).toString('hex')}`,
    rein: ports.version,
    project: {
      name: line(basename(root)),
      git: isRepository,
      branch: branch || null,
      isSetUp: contextInUse(cwd, new Set(names), env) !== undefined,
      files: isStorageChosen ? place : null,
      gitTracked: isStorageChosen ? tracking : null,
      runningTeams: ports.runningTeams(root).map(line),
      hasDraft: hasPlan(world),
    },
    machine: { system: systemName(ports.platform ?? process.platform, ports.release ?? release()), tmux: ports.hasTmux() },
    language: { current: ports.lang, choices: LANGUAGES },
    context: [...instructionNames()].filter(isSayable).flatMap((name) => {
      const lines = instructionLines(world, name);
      return lines === undefined ? [] : [{ name, lines }];
    }),
    personas: plannedPersonas(catalog).filter(isSayable).map((name) => {
      const persona = catalog.get(name)!;
      const { variant } = resolveVariant(persona, DEFAULT_LANG);
      return { name, about: line(variant.description), source: variant.source };
    }),
    teams: teams.filter(({ name }) => isSayable(name)).map(teamFacts),
    choices: {
      files: fileChoices(isRepository && isProject(cwd), isRepository && isProject(cwd) ? othersRule(projectStorage(cwd, env).root, `${REIN_DIR}/config.json`) : ''),
      tier: { values: TIERS, default: DEFAULT_TIER },
      permission: { values: PERMISSION_MODES },
      worktrees: { possible: isRepository, default: isRepository },
      limit: { windows: QUOTA_WINDOWS, default: DEFAULT_LIMIT },
    },
    isolation: isolationFacts(world, ports.lang),
    leadDoesNot: [...LEAD_DENIED_COMMANDS, 'edit product code'],
  };
}
