/**
 * Which opencode rein runs (ADR 0021, sections 7 and 8): the one of the system rein runs on, at version 2.6.7 or a later
 * version 2. In WSL, Windows' folders are in the path, so a launcher there is passed over and, when it is the only one,
 * refused: rein does not bridge the two systems.
 */
import { spawnSync } from 'node:child_process';
import { accessSync, constants, readFileSync, realpathSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { UsageError } from '../../errors.js';

const MIN_VERSION = [2, 6, 7] as const;
const INSTALL = 'npm install -g @opencode/cli@2';

export interface BinaryPorts {
  platform?: NodeJS.Platform;
  /** The text of `/proc/mounts`; empty where there is none. */
  mounts?: () => string;
}

const readMounts = (): string => {
  try {
    return readFileSync('/proc/mounts', 'utf8');
  } catch {
    return '';
  }
};

/** Whether `path` is on a Windows drive seen from WSL: known by its filesystem, since a drive can be mounted anywhere. */
export function onWindowsDrive(path: string, mounts: string): boolean {
  let best = { at: -1, windows: false };
  for (const line of mounts.split('\n')) {
    const [, point, type, options] = line.split(' ');
    if (point === undefined || type === undefined) continue;
    const mount = point.replaceAll(/\\([0-7]{3})/g, (_, octal: string) => String.fromCodePoint(Number.parseInt(octal, 8)));
    if (path !== mount && !path.startsWith(mount.endsWith('/') ? mount : `${mount}/`)) continue;
    // The longest mount point holds the path; of two at one point, the later covers the earlier.
    if (mount.length >= best.at) best = { at: mount.length, windows: type === 'drvfs' || (type === '9p' && /(^|,)aname=drvfs(;|,|$)/.test(options ?? '')) };
  }
  return best.windows;
}

function isProgram(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The path of the opencode to run, looked up in `env`'s PATH. Relative folders of the PATH are passed over: they depend on the project. */
export function findOpencode(env: NodeJS.ProcessEnv, ports: BinaryPorts = {}): string {
  const platform = ports.platform ?? process.platform;
  const name = platform === 'win32' ? 'opencode.exe' : 'opencode';
  const mounts = platform === 'linux' ? (ports.mounts ?? readMounts)() : '';
  let windows: string | undefined;
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!/^([/\\]|[A-Za-z]:)/.test(dir)) continue;
    const file = join(dir, name);
    if (!isProgram(file)) continue;
    if (!onWindowsDrive(realpathSync(file), mounts)) return file;
    windows ??= file;
  }
  if (windows) throw new UsageError(`The opencode found (${windows}) is the Windows one. Install it inside WSL: ${INSTALL}`);
  throw new UsageError(`opencode is not installed. Install it: ${INSTALL}`);
}

/** Whether rein takes this version: 2.6.7 or later, and only version 2. */
export function isSupportedVersion(text: string): boolean {
  const found = /(?<!\d)(\d+)\.(\d+)\.(\d+)/.exec(text);
  if (!found) return false;
  const [major, minor, patch] = [Number(found[1]), Number(found[2]), Number(found[3])];
  const [wantMajor, wantMinor, wantPatch] = MIN_VERSION;
  return major === wantMajor && (minor > wantMinor || (minor === wantMinor && patch >= wantPatch));
}

/** Throws unless `bin` is a version rein takes. */
export function checkVersion(bin: string, env: NodeJS.ProcessEnv): void {
  const run = spawnSync(bin, ['--version'], { env, encoding: 'utf8', timeout: 30_000 });
  const said = run.status === 0 ? run.stdout.trim() : '';
  if (isSupportedVersion(said)) return;
  const version = /(?<!\d)\d+\.\d+\.\d+[\w.-]*/.exec(said)?.[0];
  const what = version ? `is version ${version}` : 'does not say its version';
  throw new UsageError(`The opencode at ${bin} ${what}. rein needs version ${MIN_VERSION.join('.')} or a later version 2: ${INSTALL}`);
}
