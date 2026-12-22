/**
 * `rein mcp config` (ADR 0020, section 2): the configuration that makes an MCP client start `rein mcp`. It only prints:
 * rein edits no other program's file. The folders of `PATH` become permanent there, and rein looks up `git`, `tmux` and
 * `claude` in them, so they are filtered first. `buildConfig` is a function of its inputs; `configInputs` reads this machine.
 */
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { homedir, release } from 'node:os';
import { posix } from 'node:path';
import type { McpClient } from '../args.js';
import { plain } from '../fs-util.js';
import { git, reinStateDir, repositoryRoot } from '../locations.js';
import type { MenuTexts } from '../menu-texts.js';
import { recordedFolders } from '../project.js';
import { listRuns, stateDir } from '../team/registry.js';

/** The only variables printed besides `PATH`: never any other, so no key can end up in the client's file. */
export const PRINTED_VARIABLES = ['XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'CLAUDE_CONFIG_DIR', 'REIN_CLAUDE_BIN', 'REIN_LANG', 'REIN_AUTOCOMPACT', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW'] as const;
const FOLDER_VARIABLES: readonly string[] = ['XDG_STATE_HOME', 'XDG_CONFIG_HOME', 'CLAUDE_CONFIG_DIR'];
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

const inside = (path: string, folder: string): boolean => path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`);

/** The path as written and with its links resolved. */
const forms = (path: string, disk: Disk): string[] => {
  const real = disk.realpath(path);
  return real === undefined || real === path ? [path] : [path, real];
};

/**
 * Whether another user can change what `path` names: it or a parent is someone else's, or can be written by everyone, or by
 * a group that is not root's, the user's own private one or, on macOS, `admin`. The sticky bit (`/tmp`) does not save it.
 */
function isWritableByOthers(path: string, inputs: ConfigInputs): boolean {
  for (let at = path; ; at = posix.dirname(at)) {
    const facts = inputs.disk.facts(at);
    if (!facts || (facts.uid !== inputs.uid && facts.uid !== 0)) return true;
    if (facts.mode & 0o002) return true;
    const trusted = facts.gid === 0 || facts.gid === inputs.uid || (inputs.platform === 'darwin' && facts.gid === MACOS_ADMIN_GID);
    if (facts.mode & 0o020 && !trusted) return true;
    if (posix.dirname(at) === at) return false;
  }
}

/** The folders of the projects rule, less any that is the home folder or holds it: that rule would drop `~/.local/bin`. */
function projectRoots(inputs: ConfigInputs): string[] {
  const homes = forms(inputs.home, inputs.disk);
  return inputs.projects
    .filter((root) => posix.isAbsolute(root))
    .map((root) => forms(posix.resolve(root), inputs.disk))
    .filter((root) => !root.some((form) => homes.some((home) => inside(home, form))))
    .flat();
}

/** The first rule a folder fails, as written and as its real path; undefined when it passes them all. */
function folderProblem(folder: string, inputs: ConfigInputs, roots: readonly string[]): Unsafe | undefined {
  if (!posix.isAbsolute(folder)) return 'relative';
  if (!inputs.disk.facts(folder)?.isDirectory) return 'missing';
  const both = forms(folder, inputs.disk);
  if (both.some((path) => path.split('/').includes('node_modules'))) return 'node-modules';
  if (both.some((path) => roots.some((root) => inside(posix.resolve(path), root)))) return 'project';
  return both.some((path) => isWritableByOthers(path, inputs)) ? 'writable' : undefined;
}

/** `value` as one word of a POSIX shell. */
const quoted = (value: string): string => (/^[\w./:=@,+-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`);

export function buildConfig(inputs: ConfigInputs): ConfigResult {
  const { env, disk, platform, client } = inputs;
  // The folder checks read Unix owners and permissions.
  if (platform === 'win32') return { refusal: (t) => t.mcpConfig.windows };
  const distro = env.WSL_DISTRO_NAME;
  // Without its name `wsl.exe` would start the default distribution, which may be another one.
  if (client === 'claude-desktop' && inputs.isWsl && !distro) return { refusal: (t) => t.mcpConfig.noDistribution };
  if (inputs.cli.split('/').includes('_npx')) return { refusal: (t) => t.mcpConfig.npxCache };

  const variables = PRINTED_VARIABLES.flatMap((name) => (env[name] ? [[name, env[name]!] as const] : []));
  const notFull = variables.find(([name, value]) => FOLDER_VARIABLES.includes(name) && !posix.isAbsolute(value));
  if (notFull) return { refusal: (t) => t.mcpConfig.notFullPath(notFull[0]) };

  const roots = projectRoots(inputs);
  const folders: string[] = [];
  const dropped: { folder: string; why: Unsafe }[] = [];
  const seen = new Set<string>();
  for (const entry of (env.PATH ?? '').split(':')) {
    const folder = entry.replace(/(?<=.)\/+$/, '') || '.';
    if (seen.has(folder)) continue;
    seen.add(folder);
    const why = folderProblem(folder, inputs, roots);
    if (why) dropped.push({ folder, why });
    else folders.push(folder);
  }

  const isProgram = (file: string) => {
    const facts = disk.facts(file);
    return facts?.isFile === true && facts.isExecutable;
  };
  const find = (name: string) => folders.map((folder) => posix.join(folder, name)).find(isProgram);
  const git = find('git');
  if (!git) return { refusal: (t) => t.mcpConfig.notInPath('git') };
  const asked = env.REIN_CLAUDE_BIN || 'claude';
  let claude: string | undefined;
  if (asked.includes('/')) {
    const why = posix.isAbsolute(asked) ? folderProblem(posix.dirname(asked), inputs, roots) : 'relative';
    if (why) return { refusal: (t) => t.mcpConfig.unsafeClaude(plain(asked), t.mcpConfig.why[why]) };
    claude = isProgram(asked) ? asked : undefined;
  } else claude = find(asked);
  if (!claude) return { refusal: (t) => t.mcpConfig.notInPath(plain(asked)) };
  const tmux = find('tmux');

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

  // rein's own files are printed as they are, and said when another could change what the client runs: a clone with
  // `npm link` is a documented way to work. `node_modules` is where npm installs rein, so it is not a problem here.
  const unsafeFiles = [inputs.node, inputs.cli].filter(
    (file) => roots.some((root) => inside(file, root)) || isWritableByOthers(file, inputs),
  );
  const notes = (t: MenuTexts): string[] => {
    const say = t.mcpConfig;
    return [
      ...(inputs.only.length ? [] : [say.seesAll]),
      ...dropped.map(({ folder, why }) => say.dropped(plain(folder), say.why[why])),
      say.uses('git', plain(git)),
      say.uses('claude', plain(claude)),
      tmux ? say.uses('tmux', plain(tmux)) : say.noTmux,
      ...unsafeFiles.map((file) => say.unsafeFile(plain(file))),
      client === 'claude-code' ? say.pasteCode : say.pasteDesktop(inputs.isWsl ? '%APPDATA%\\Claude\\claude_desktop_config.json' : platform === 'darwin' ? '~/Library/Application Support/Claude/claude_desktop_config.json' : undefined),
    ];
  };
  return { text, notes };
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

/** The inputs of `buildConfig` for this machine, this folder and `cli`, rein's own `cli.js`. */
export function configInputs(client: McpClient, only: readonly string[], cli: string, env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd(), warnings: string[] = []): ConfigInputs {
  const current = [git(cwd, 'rev-parse', '--show-toplevel'), repositoryRoot(cwd)];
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
