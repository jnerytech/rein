/**
 * `rein mcp config` (ADR 0020, section 2): the configuration that makes an MCP client start `rein mcp`. It only prints:
 * rein edits no other program's file. The folders of `PATH` become permanent there, and rein looks up `git`, `tmux` and
 * `claude` in them, so they are filtered first. `buildConfig` is a function of its inputs; `configInputs` reads this machine.
 */
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { homedir, release } from 'node:os';
import { posix } from 'node:path';
import type { McpClient } from '../args.js';
import { isUnder } from '../file-place.js';
import { plain, readRegular } from '../fs-util.js';
import { git, reinStateDir, repositoryRoot } from '../locations.js';
import type { MenuTexts } from '../menu-texts.js';
import { recordedFolders } from '../project.js';
import { listRuns, stateDir } from '../team/registry.js';

/** The only variables printed besides `PATH`: never any other, so no key can end up in the client's file. */
export const PRINTED_VARIABLES = ['XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'CLAUDE_CONFIG_DIR', 'TMUX_TMPDIR', 'REIN_CLAUDE_BIN', 'REIN_LANG', 'REIN_AUTOCOMPACT', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW'] as const;
const FOLDER_VARIABLES: ReadonlySet<string> = new Set(['XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'CLAUDE_CONFIG_DIR', 'TMUX_TMPDIR']);
/** The group Homebrew gives its folders on macOS. */
const MACOS_ADMIN_GID = 80;

/** What a file or folder is, as far as the checks ask. */
export interface PathFacts {
  isFile: boolean;
  isDirectory: boolean;
  isExecutable: boolean;
  uid: number;
  gid: number;
  mode: number;
}

export interface Disk {
  /** The path with its links resolved; undefined when there is nothing there. */
  realpath(path: string): string | undefined;
  facts(path: string): PathFacts | undefined;
}

export interface ConfigInputs {
  client: McpClient;
  /** The folders of `--only`, already real. */
  only: readonly string[];
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  isWsl: boolean;
  home: string;
  uid: number;
  node: string;
  /** rein's `cli.js`, with its links resolved. */
  cli: string;
  /** Folders whose content a project or a team writes: the current repository, what rein knows, its state folder. */
  projects: readonly string[];
  disk: Disk;
}

/** Why a folder is not one to run programs from. */
export type Unsafe = 'relative' | 'missing' | 'node-modules' | 'project' | 'writable';

export type ConfigResult =
  | { refusal: (t: MenuTexts) => string }
  /** `text` is what goes to standard output, alone; `notes` are for the person, on standard error. */
  | { text: string; notes: (t: MenuTexts) => string[] };

/** The path as written and with its links resolved. */
const forms = (path: string, disk: Disk): string[] => {
  const real = disk.realpath(path);
  return real === undefined || real === path ? [path] : [path, real];
};

/**
 * Where another user can change what `path` names: the topmost of it and its parents that is someone else's, or can be
 * written by everyone, or by a group that is not root's, the user's own private one or, on macOS, `admin`; undefined when
 * none is. The sticky bit (`/tmp`) does not save a folder.
 */
function writableAt(path: string, inputs: ConfigInputs): string | undefined {
  let found: string | undefined;
  for (let at = path; ; at = posix.dirname(at)) {
    const facts = inputs.disk.facts(at);
    const trusted = facts && (facts.gid === 0 || facts.gid === inputs.uid || (inputs.platform === 'darwin' && facts.gid === MACOS_ADMIN_GID));
    if (!facts || (facts.uid !== inputs.uid && facts.uid !== 0) || facts.mode & 0o002 || (facts.mode & 0o020 && !trusted)) found = at;
    if (posix.dirname(at) === at) return found;
  }
}

/** The folders of the projects rule, less any that is the home folder or holds it: that rule would drop `~/.local/bin`. */
function projectRoots(inputs: ConfigInputs): string[] {
  const homes = forms(inputs.home, inputs.disk);
  return inputs.projects
    .filter((root) => posix.isAbsolute(root))
    .map((root) => forms(posix.resolve(root), inputs.disk))
    .filter((root) => !root.some((form) => homes.some((home) => isUnder(form, home, posix))))
    .flat();
}

/** The first rule a folder fails, as written and as its real path; undefined when it passes them all. */
function folderProblem(folder: string, inputs: ConfigInputs, roots: readonly string[]): { why: Unsafe; at?: string } | undefined {
  if (!posix.isAbsolute(folder)) return { why: 'relative' };
  if (!inputs.disk.facts(folder)?.isDirectory) return { why: 'missing' };
  const both = forms(folder, inputs.disk);
  if (both.some((path) => path.split('/').includes('node_modules'))) return { why: 'node-modules' };
  if (both.some((path) => roots.some((root) => isUnder(root, posix.resolve(path), posix)))) return { why: 'project' };
  const at = both.map((path) => writableAt(path, inputs)).find((found) => found !== undefined);
  return at === undefined ? undefined : { why: 'writable', at };
}

interface Dropped {
  folder: string;
  why: Unsafe;
  /** The topmost folder that others can change. */
  at?: string;
}

/**
 * What was left out of `PATH`, short enough to leave the warnings on the screen: one line for each topmost folder that
 * others can change, one for all that are not there, and one for each of the others, which a person may want to act on.
 */
function report(dropped: readonly Dropped[], t: MenuTexts): string[] {
  const say = t.mcpConfig;
  const under = new Map<string, string[]>();
  for (const { folder, at } of dropped) if (at !== undefined) under.set(at, [...(under.get(at) ?? []), folder]);
  const missing = dropped.filter((one) => one.why === 'missing').length;
  return [
    ...dropped.filter((one) => one.why !== 'missing' && one.at === undefined).map(({ folder, why }) => say.dropped(plain(folder), say.why[why])),
    ...[...under].map(([at, folders]) => (folders.length === 1 ? say.dropped(plain(folders[0]!), say.why.writable) : say.droppedMany(folders.length, plain(at), say.why.writable))),
    ...(missing ? [say.droppedMissing(missing)] : []),
  ];
}

/** What stands for a quote inside single quotes, for a POSIX shell. */
const ESCAPED_QUOTE = String.raw`'\''`;

/** `value` as one word of a POSIX shell. */
const quoted = (value: string): string => (/^[\w./:=@,+-]+$/.test(value) ? value : `'${value.replaceAll("'", ESCAPED_QUOTE)}'`);

/** The folders of `PATH` the server gets, and those left out of it. */
function pathFolders(inputs: ConfigInputs, roots: readonly string[]): { folders: string[]; dropped: Dropped[] } {
  const folders: string[] = [];
  const dropped: Dropped[] = [];
  const seen = new Set<string>();
  for (const entry of (inputs.env.PATH ?? '').split(':')) {
    const folder = entry.replace(/(?<=^.|[^/])\/+$/, '') || '.';
    if (seen.has(folder)) continue;
    seen.add(folder);
    const problem = folderProblem(folder, inputs, roots);
    if (problem) dropped.push({ folder, ...problem });
    else folders.push(folder);
  }
  return { folders, dropped };
}

function isProgram(file: string, disk: Disk): boolean {
  const facts = disk.facts(file);
  return facts?.isFile === true && facts.isExecutable;
}

const findProgram = (name: string, folders: readonly string[], disk: Disk): string | undefined =>
  folders.map((folder) => posix.join(folder, name)).find((file) => isProgram(file, disk));

/** The refusal for a program `PATH` does not give. It says nothing else, so it names the program that a folder left out holds. */
function absent(name: string, dropped: readonly Dropped[], disk: Disk): ConfigResult {
  const held = dropped.find(({ folder }) => isProgram(posix.join(folder, name), disk));
  return { refusal: (t) => (held ? t.mcpConfig.leftOut(plain(name), plain(posix.join(held.folder, name)), t.mcpConfig.why[held.why]) : t.mcpConfig.notInPath(plain(name))) };
}

/** The claude that `REIN_CLAUDE_BIN` names, else the one in the folders of `PATH`; a refusal when neither can be used. */
function chosenClaude(inputs: ConfigInputs, roots: readonly string[], path: { folders: string[]; dropped: Dropped[] }): string | ConfigResult {
  const { env, disk } = inputs;
  const asked = env.REIN_CLAUDE_BIN || 'claude';
  if (!asked.includes('/')) return findProgram(asked, path.folders, disk) ?? absent(asked, path.dropped, disk);
  const why = posix.isAbsolute(asked) ? folderProblem(posix.dirname(asked), inputs, roots)?.why : 'relative';
  if (why) return { refusal: (t) => t.mcpConfig.unsafeClaude(plain(asked), t.mcpConfig.why[why]) };
  if (!isProgram(asked, disk)) return { refusal: (t) => t.mcpConfig.notAProgram(plain(asked)) };
  return asked;
}

/** What is said beside the text: what was left out, what the server will run, and where to paste. */
function configNotes(
  inputs: ConfigInputs,
  roots: readonly string[],
  dropped: readonly Dropped[],
  programs: { git: string; claude: string; tmux: string | undefined },
): (t: MenuTexts) => string[] {
  const { disk, platform, client } = inputs;
  const { git, claude, tmux } = programs;
  // rein's own files, and the programs found in the kept folders, are used as they are, and said when another could
  // change what they are: a link leads anywhere, and a clone with `npm link` is a documented way to work. `node_modules` is
  // where npm installs rein and claude, so it is not a problem here.
  const unsafeFiles = [...new Set([inputs.node, inputs.cli, git, claude, ...(tmux ? [tmux] : [])].map((file) => disk.realpath(file) ?? file))].filter(
    (file) => roots.some((root) => isUnder(root, file, posix)) || writableAt(file, inputs) !== undefined,
  );
  // Where Claude Desktop keeps its settings, when rein knows it for this machine.
  const onMac = platform === 'darwin' ? '~/Library/Application Support/Claude/claude_desktop_config.json' : undefined;
  const desktopFile = inputs.isWsl ? String.raw`%APPDATA%\Claude\claude_desktop_config.json` : onMac;
  return (t) => {
    const say = t.mcpConfig;
    return [
      ...report(dropped, t),
      say.uses('git', plain(git)),
      say.uses('claude', plain(claude)),
      tmux ? say.uses('tmux', plain(tmux)) : say.noTmux,
      ...unsafeFiles.map((file) => say.unsafeFile(plain(file))),
      // Last but the paste: the one a person has to see.
      ...(inputs.only.length ? [] : [say.seesAll]),
      client === 'claude-code' ? say.pasteCode : say.pasteDesktop(desktopFile),
    ];
  };
}

export function buildConfig(inputs: ConfigInputs): ConfigResult {
  const { env, disk, platform, client } = inputs;
  // The folder checks read Unix owners and permissions.
  if (platform === 'win32') return { refusal: (t) => t.mcpConfig.windows };
  const distro = env.WSL_DISTRO_NAME;
  // Without its name `wsl.exe` would start the default distribution, which may be another one.
  if (client === 'claude-desktop' && inputs.isWsl && !distro) return { refusal: (t) => t.mcpConfig.noDistribution };
  if (inputs.cli.split('/').includes('_npx')) return { refusal: (t) => t.mcpConfig.npxCache };

  const variables = PRINTED_VARIABLES.flatMap((name) => (env[name] ? [[name, env[name]!] as const] : []));
  const notFull = variables.find(([name, value]) => FOLDER_VARIABLES.has(name) && !posix.isAbsolute(value));
  if (notFull) return { refusal: (t) => t.mcpConfig.notFullPath(notFull[0]) };

  const roots = projectRoots(inputs);
  const path = pathFolders(inputs, roots);
  const { folders, dropped } = path;
  const git = findProgram('git', folders, disk);
  if (!git) return absent('git', dropped, disk);
  const claude = chosenClaude(inputs, roots, path);
  if (typeof claude !== 'string') return claude;
  const tmux = findProgram('tmux', folders, disk);

  const assignments = [`PATH=${folders.join(':')}`, ...variables.map(([name, value]) => `${name}=${value}`)];
  const only = inputs.only.flatMap((folder) => ['--only', folder]);
  if ([...assignments, inputs.node, inputs.cli, ...only, distro ?? ''].some((value) => /\p{Cc}/u.test(value))) return { refusal: (t) => t.mcpConfig.controlCharacter };
  // `env` would take a program with a `=` in its path for one more variable.
  if (inputs.node.includes('=')) return { refusal: (t) => t.mcpConfig.equalsInNode(plain(inputs.node)) };
  const command = ['/usr/bin/env', ...assignments, inputs.node, inputs.cli, 'mcp', ...only];

  let text: string;
  if (client === 'claude-code') {
    // Scope `user`: the default one binds the server to the current folder.
    text = ['claude', 'mcp', 'add', '--scope', 'user', 'rein', '--', ...command].map(quoted).join(' ');
  } else {
    const [program, ...args] = inputs.isWsl ? ['wsl.exe', '-d', distro!, '--exec', ...command] : command;
    text = JSON.stringify({ mcpServers: { rein: { command: program, args } } }, null, 2);
  }

  return { text, notes: configNotes(inputs, roots, dropped, { git, claude, tmux }) };
}

const machine: Disk = {
  realpath: (path) => {
    try {
      return realpathSync.native(path);
    } catch {
      return undefined;
    }
  },
  facts: (path) => {
    try {
      const stat = statSync(path);
      let isExecutable = true;
      try {
        accessSync(path, constants.X_OK);
      } catch {
        isExecutable = false;
      }
      return { isFile: stat.isFile(), isDirectory: stat.isDirectory(), isExecutable, uid: stat.uid, gid: stat.gid, mode: stat.mode };
    } catch {
      return undefined;
    }
  },
};

/**
 * The repository `folder` is in, as its files say it and without running anything: the folder of the nearest `.git` and,
 * when that is a file (a linked worktree), the main checkout. The `git` of a PATH not filtered yet may be a planted one.
 */
function repositoryFolders(folder: string): string[] {
  for (let at = folder; ; at = posix.dirname(at)) {
    const dot = posix.join(at, '.git');
    if (machine.facts(dot)) {
      try {
        const gitDir = posix.resolve(at, readRegular(dot).toString('utf8').replace(/^gitdir:/, '').trim());
        const common = posix.resolve(gitDir, readRegular(posix.join(gitDir, 'commondir')).toString('utf8').trim());
        return [at, posix.basename(common) === '.git' ? posix.dirname(common) : common];
      } catch {
        return [at]; // `.git` is the folder itself, or the file of a submodule.
      }
    }
    if (posix.dirname(at) === at) return [];
  }
}

/** The inputs of `buildConfig` for this machine, this folder and `cli`, rein's own `cli.js`. */
export function configInputs(client: McpClient, only: readonly string[], cli: string, env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd(), warnings: string[] = []): ConfigInputs {
  // git's answers add what only it knows, such as a `core.worktree`.
  const current = [...repositoryFolders(machine.realpath(cwd) ?? cwd), git(cwd, 'rev-parse', '--show-toplevel'), repositoryRoot(cwd)];
  const teams = listRuns(stateDir(env)).map((run) => run.cwd);
  return {
    client,
    only,
    env,
    platform: process.platform,
    isWsl: process.platform === 'linux' && /microsoft/i.test(release()),
    home: homedir(),
    uid: process.getuid?.() ?? 0,
    node: process.execPath,
    cli: machine.realpath(cli) ?? cli,
    projects: [...current, ...recordedFolders(env, warnings), ...teams, reinStateDir(env)].filter((folder): folder is string => typeof folder === 'string' && folder !== ''),
    disk: machine,
  };
}
