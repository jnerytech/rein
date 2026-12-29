/**
 * What rein knows of the machine and the project, for the skill that sets rein up (ADR 0033, section 2). It writes
 * nothing and has no key, address or account. Names and lines that come from the repository are data: nothing in them
 * that acts on a terminal or does not show.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { release } from 'node:os';
import { basename } from 'node:path';
import { saidOf } from '../bring-command.js';
import { FOR_EVERYONE } from '../bring-draft.js';
import { foundFor, type ToBring } from '../bring-found.js';
import { lineCount, readContextFile } from '../context.js';
import { contextInUse } from '../context-command.js';
import { UsageError } from '../errors.js';
import { whyNotIsolated } from '../isolation.js';
import { textsFor } from '../menu-texts.js';
import { saidIn } from '../say.js';
import { oneLine } from '../notes.js';
import { DEFAULT_LANG, DEFAULT_TIER, PERMISSION_MODES, TIERS } from '../options.js';
import { ALL_COMPLEMENT, complementNames, resolveVariant } from '../personas.js';
import { git } from '../locations.js';
import { contextFiles, projectStorage } from '../project.js';
import { clean } from '../shared/clean-text.js';
import { QUOTA_WINDOWS } from '../shared/quota.js';
import { inWorkTree, storageFile } from '../storage.js';
import { listTeams } from '../team/definition.js';
import { LEAD_DENIED_COMMANDS } from '../team/lead-settings.js';
import { CONTRACT, hasPlan, heldKey, instructionNames, plannedPersonas, type PlanWorld } from './plan.js';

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

/** Whether sessions here start without the person's own setup, and what of theirs could come in: a name and a line of each. */
function isolationFacts({ cwd, env }: PlanWorld, lang: string): object {
  if (whyNotIsolated({ cwd, env }) !== undefined) return { isolated: false };
  let found: ToBring;
  try {
    found = foundFor(cwd, env);
  } catch (err) {
    // A settings file that is not JSON: an isolated start stops on it too.
    if (!(err instanceof UsageError)) throw err;
    return { isolated: true, unreadable: line(saidIn(err, textsFor(lang))) };
  }
  const texts = textsFor(lang);
  return {
    isolated: true,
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
  const teams = listTeams(cwd, undefined, new Set(catalog.keys())).filter((team) => !team.error);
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
    teams: teams.filter(({ name }) => isSayable(name)).map(({ name, def }) => ({ name, members: def.members.map((member) => line(member.persona)) })),
    choices: {
      tier: { values: TIERS, default: DEFAULT_TIER },
      permission: { values: PERMISSION_MODES },
      worktrees: { possible: isRepository, default: isRepository },
      limit: { windows: QUOTA_WINDOWS, default: DEFAULT_LIMIT },
    },
    isolation: isolationFacts(world, ports.lang),
    leadDoesNot: [...LEAD_DENIED_COMMANDS, 'edit product code'],
  };
}
