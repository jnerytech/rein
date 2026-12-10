import { takeValue, UsageError } from '../args.js';
import { isValidName, RESERVED_TEAM_NAMES } from './definition.js';
import { isPermissionMode, PERMISSION_MODES, type PermissionMode } from '../options.js';

export interface StartArgs {
  kind: 'start';
  team?: string;
  members?: string[];
  coordinator?: string;
  lang?: string;
  model?: string;
  effort?: string;
  permission?: PermissionMode;
  /** Team name for the run id of an ad hoc team (default `team`). */
  name?: string;
  save?: string;
  project: boolean;
  printCmd: boolean;
  /** `--dynamic`: the coordinator recruits and removes members within these limits. */
  dynamic: boolean;
  max?: number;
  allow?: string[];
  recruitModel?: string;
  recruitEffort?: string;
}

export type TeamArgs =
  | { kind: 'menu' }
  | { kind: 'help' }
  | { kind: 'list' }
  | StartArgs
  | { kind: 'add'; persona: string; name?: string; run?: string }
  | { kind: 'attach'; member: string; run?: string }
  | { kind: 'status'; run?: string }
  | { kind: 'stop'; run?: string }
  | { kind: 'remove'; member: string; run?: string }
  | { kind: 'resume'; run?: string; printCmd: boolean }
  | { kind: 'member'; run: string; member: string };

/** Reads `--run <id>` and at most `max` positionals (plus `--print-cmd` when allowed); rejects anything else. */
function readSimple(
  argv: string[],
  max: number,
  usage: string,
  allowPrintCmd = false,
): { positionals: string[]; run?: string; name?: string; printCmd: boolean } {
  const positionals: string[] = [];
  let run: string | undefined;
  let name: string | undefined;
  let printCmd = false;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (allowPrintCmd && token === '--print-cmd') {
      printCmd = true;
    } else if (token === '--run' || token.startsWith('--run=')) {
      const { value, used } = takeValue(argv, i, '--run');
      run = value;
      i += used;
    } else if (token === '--name' || token.startsWith('--name=')) {
      const { value, used } = takeValue(argv, i, '--name');
      name = value;
      i += used;
    } else if (token.startsWith('-')) {
      throw new UsageError(`Unknown option ${token}. Usage: ${usage}`);
    } else {
      positionals.push(token);
    }
  }
  if (positionals.length > max) throw new UsageError(`Too many arguments. Usage: ${usage}`);
  return { positionals, run, name, printCmd };
}

/** Parses the arguments after `rein team`. */
export function parseTeamArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): TeamArgs {
  const [first, ...rest] = argv;
  if (first === undefined) return { kind: 'menu' };
  if (first === '-h' || first === '--help' || first === 'help') return { kind: 'help' };

  switch (first) {
    case 'list':
      readSimple(rest, 0, 'rein team list');
      return { kind: 'list' };
    case 'add': {
      const usage = 'rein team add <persona> [--name <member>] [--run <run>]';
      const { positionals, run, name } = readSimple(rest, 1, usage);
      if (!positionals[0]) throw new UsageError(`Which persona? Usage: ${usage}`);
      return { kind: 'add', persona: positionals[0], name, run };
    }
    case 'attach': {
      const usage = 'rein team attach <member> [--run <run>]';
      const { positionals, run } = readSimple(rest, 1, usage);
      if (!positionals[0]) throw new UsageError(`Which member? Usage: ${usage}`);
      return { kind: 'attach', member: positionals[0], run };
    }
    case 'remove': {
      const usage = 'rein team remove <member> [--run <run>]';
      const { positionals, run } = readSimple(rest, 1, usage);
      if (!positionals[0]) throw new UsageError(`Which member? Usage: ${usage}`);
      return { kind: 'remove', member: positionals[0], run };
    }
    case 'status':
    case 'stop': {
      const { positionals, run } = readSimple(rest, 1, `rein team ${first} [<run>]`);
      return { kind: first, run: run ?? positionals[0] };
    }
    case 'resume': {
      const { positionals, run, printCmd } = readSimple(rest, 1, 'rein team resume [<run>] [--print-cmd]', true);
      return { kind: 'resume', run: run ?? positionals[0], printCmd };
    }
    case 'member': {
      const [run, member] = rest;
      if (!run || !member) throw new UsageError('Usage: rein team member <run> <member> (internal)');
      return { kind: 'member', run, member };
    }
  }

  const start: StartArgs = { kind: 'start', project: false, printCmd: false, dynamic: false, lang: env.REIN_LANG || undefined };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    const value = (flag: string): string => {
      const { value: v, used } = takeValue(argv, i, flag);
      i += used;
      return v;
    };
    const is = (flag: string): boolean => token === flag || token.startsWith(`${flag}=`);

    if (is('--members')) {
      start.members = value('--members').split(',').map((s) => s.trim()).filter(Boolean);
    } else if (is('--coordinator')) start.coordinator = value('--coordinator');
    else if (is('--lang')) start.lang = value('--lang');
    else if (token === '--pt') start.lang = 'pt-BR';
    else if (is('--model')) start.model = value('--model');
    else if (is('--effort')) start.effort = value('--effort');
    else if (token === '--safe') start.permission = 'default';
    else if (is('--mode')) {
      const mode = value('--mode');
      if (!isPermissionMode(mode)) throw new UsageError(`--mode must be one of: ${PERMISSION_MODES.join(', ')}.`);
      start.permission = mode;
    } else if (is('--save')) start.save = value('--save');
    else if (is('--name')) start.name = value('--name');
    else if (token === '--project') start.project = true;
    else if (token === '--print-cmd') start.printCmd = true;
    else if (token === '--dynamic') start.dynamic = true;
    else if (is('--max')) {
      const max = value('--max');
      if (!/^[1-9]\d*$/.test(max)) throw new UsageError(`--max must be a whole number of at least 1, not "${max}".`);
      start.max = Number(max);
    } else if (is('--allow')) start.allow = value('--allow').split(',').map((s) => s.trim()).filter(Boolean);
    else if (is('--recruit-model')) start.recruitModel = value('--recruit-model');
    else if (is('--recruit-effort')) start.recruitEffort = value('--recruit-effort');
    else if (token.startsWith('-')) throw new UsageError(`Unknown option ${token}. See rein team --help.`);
    else if (!start.team) start.team = token;
    else throw new UsageError(`Unexpected argument "${token}". See rein team --help.`);
  }

  if (!start.dynamic) {
    const flag = start.max !== undefined ? '--max' : start.allow ? '--allow' : start.recruitModel ? '--recruit-model' : start.recruitEffort ? '--recruit-effort' : undefined;
    if (flag) throw new UsageError(`${flag} only applies together with --dynamic.`);
  }
  if (!start.team && !start.members && !start.dynamic) {
    throw new UsageError('Name a saved team, or pass --members or --dynamic. See rein team --help.');
  }
  if (start.team && start.members) {
    throw new UsageError('Use either a saved team name or --members, not both.');
  }
  if (start.name && (!isValidName(start.name) || RESERVED_TEAM_NAMES.has(start.name))) {
    throw new UsageError(`Invalid team name "${start.name}": use lowercase letters, digits and hyphens, not a subcommand.`);
  }
  if (start.project && !start.save) throw new UsageError('--project only applies together with --save <name>.');
  return start;
}
