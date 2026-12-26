/**
 * Copies of git's and npm's settings without logins (ADR 0021, section 5, item 6): the user's and the system's, for
 * whatever runs in an isolation.
 */
import { existsSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { home, runGit } from '../../locations.js';
import { givesAway, type Shown } from './isolation.js';
import { programPath } from '../../program-path.js';
import { withoutLogins } from './project-logins.js';

export interface SystemSettings {
  npmrc: readonly string[];
  git: readonly string[];
}

export const SYSTEM_SETTINGS: SystemSettings = {
  npmrc: ['/etc/npmrc', '/usr/etc/npmrc', '/usr/local/etc/npmrc'],
  git: ['/etc/gitconfig', '/usr/etc/gitconfig', '/usr/local/etc/gitconfig'],
};

/**
 * The sections of git's settings that say how git works. Others, of git or of other programs, hold passwords and tokens
 * (`credential`, `sendemail`, `github`), and `include` is followed instead of copied.
 */
const SECTIONS = new Set(
  'add advice alias am apply blame branch checkout clean color column commit core diff difftool feature fetch filter format gc grep help http i18n index init interactive log merge mergetool notes pack pager protocol pull push rebase rerere safe sequence stash status submodule switch tag trailer transfer url user versionsort'.split(' '),
);
/** A setting, by its own name, that holds a secret in one of those sections. */
const SECRET_NAME = /(?:pass|token|secret|cookie|extraheader)|(?:key$)/i;
/** A value or a name that carries one: in an address, with or without its scheme, or in a header. */
/** A login written in an address, or as `user:password@host`. */
const LOGIN_TEXT = /:\/\/[^/\s:]*:[^/\s]*@|https?:\/\/[^/\s]+@|[^\s/:@"']:[^\s/@"']+@[\w[]/i;
/** A header or an assignment that carries one. */
const SECRET_WORD = /authorization:|\bbearer\s|(token|password|secret)=/i;
const holdsSecretText = (text: string): boolean => LOGIN_TEXT.test(text) || SECRET_WORD.test(text);
/** Settings whose value git runs. A command line can hold anything. */
const COMMAND_NAME = /^(sshcommand|askpass|gitproxy|command|cmd|driver|clean|smudge|process|textconv|helper|editor|pager|fsmonitor|program|external|difffilter|alternaterefscommand)$/i;
/** A command that is a program and flags without values: no password is written in it. */
const BARE_COMMAND = /^[\w./~+-]*( --?[A-Za-z][\w-]*)*$/;

/** The commands `git lfs install` writes. */
const LFS_COMMAND = /^git-lfs (filter-process( --skip)?|(clean|smudge)( --skip)? -- %f)$/;
/** Where a program is for a member too: git fails on a required filter whose program is missing. */
const SYSTEM_PATH = '/usr/local/bin:/usr/bin:/bin';
const hasLfs = (): boolean => programPath('git-lfs', { PATH: SYSTEM_PATH }) !== undefined;

/** Whether a setting may hold a secret. Where rein cannot tell, it may. */
function maySecret(key: string, value: string): boolean {
  const section = key.slice(0, key.indexOf('.')).toLowerCase();
  const name = key.slice(key.lastIndexOf('.') + 1).toLowerCase();
  if (!SECTIONS.has(section) || SECRET_NAME.test(name) || holdsSecretText(key) || holdsSecretText(value)) return true;
  if (section === 'filter' && key.startsWith('filter.lfs.')) return !hasLfs() || !(name === 'required' || LFS_COMMAND.test(value));
  // A proxy takes a name without a password as its login, and the scheme may be left out.
  if (name === 'proxy') return value.includes('@');
  // One that runs a shell, or gives git a setting of its own.
  if (section === 'alias') return value.startsWith('!') || /(^|\s)-c(\s|$)/.test(value) || /pass|token|secret|credential|header/i.test(value);
  // A filter that git may not fail without, with its commands left out, would stop a checkout.
  if (section === 'filter' && name === 'required') return true;
  return (section === 'pager' || COMMAND_NAME.test(name)) && !BARE_COMMAND.test(value);
}

/** The settings of git that are no login, of what `git config` lists for `source`. */
function gitSettings(source: string[], seen: NodeJS.ProcessEnv, cwd: string): [string, string][] {
  const listed = runGit(cwd, ['config', ...source, '--includes', '--list', '-z'], { env: seen });
  return listed.out.split('\0').flatMap((entry): [string, string][] => {
    const at = entry.indexOf('\n');
    if (at < 0) return [];
    const [key, value] = [entry.slice(0, at), entry.slice(at + 1)];
    return maySecret(key, value) ? [] : [[key, value]];
  });
}

function writeGitSettings(file: string, settings: readonly [string, string][]): void {
  rmSync(file, { force: true });
  writeFileSync(file, '', { mode: 0o600 });
  for (const [key, value] of settings) runGit(dirname(file), ['config', '--file', file, '--add', key, value]);
}

/** Writes a copy of the user's git settings without logins, and says where each file it stands for is seen. */
export function gitCopies(seen: NodeJS.ProcessEnv, folder: string): { src: string; dst: string }[] {
  const user = seen.HOME || home();
  const config = join(folder, 'user-gitconfig');
  const settings = gitSettings(['--global'], seen, folder);
  writeGitSettings(config, settings);
  // The file rein's own git settings include: the last of the user's that would be read.
  const copies = [{ src: config, dst: seen.GIT_CONFIG_GLOBAL || join(user, '.gitconfig') }];
  const named = settings.find(([key]) => key === 'core.excludesfile')?.[1].replace(/^~(?=\/)/, user);
  for (const file of [named, join(seen.XDG_CONFIG_HOME || join(user, '.config'), 'git', 'ignore')]) {
    if (file?.startsWith('/') && existsSync(file) && statSync(file).isFile() && givesAway(file, seen) === undefined) copies.push({ src: realpathSync(file), dst: file });
  }
  return copies;
}

/** Copies without logins of the system's settings, each seen in the place of the file it stands for. */
export function systemCopies(files: SystemSettings, seen: NodeJS.ProcessEnv, folder: string): Shown[] {
  const present = (paths: readonly string[]): string[] => [...new Set(paths.filter((path) => statSync(path, { throwIfNoEntry: false })?.isFile()).map((path) => realpathSync(path)))];
  const npmrc = present(files.npmrc).map((dst, i) => {
    const path = join(folder, `system-npmrc-${i}`);
    writeFileSync(path, withoutLogins(readFileSync(dst, 'utf8')), { mode: 0o600 });
    return { path, dst };
  });
  const git = present(files.git).map((dst, i) => {
    const path = join(folder, `system-gitconfig-${i}`);
    writeGitSettings(path, gitSettings(['--file', dst], seen, folder));
    return { path, dst };
  });
  return [...npmrc, ...git];
}
