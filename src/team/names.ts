import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fixedSettings, readUserSettings, resolveConnection, userSettingsFile } from '../connection.js';
import { git } from '../locations.js';
import { folderEnv, teamFolder, terminalNetwork } from './account.js';
import { isValidName, RESERVED_TEAM_NAMES } from './definition.js';

export interface NameContext {
  cwd: string;
  /** Persona name and description of each member. */
  members: { persona: string; description: string }[];
}

/** The branch checked out in `cwd`, asked as the rest of rein asks git; undefined outside git or on a detached HEAD. */
export function gitBranch(cwd: string): string | undefined {
  const branch = git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD');
  return branch && branch !== 'HEAD' ? branch : undefined;
}

export function namePrompt(ctx: NameContext, branch?: string): string {
  const members = ctx.members.map((m) => `${m.persona}${m.description ? ` (${m.description})` : ''}`).join('; ');
  return [
    `Suggest 4 short names for a team of Claude Code sessions working in the project folder "${basename(ctx.cwd)}"${branch ? ` (git branch ${branch})` : ''}.`,
    `Members: ${members}.`,
    'Rules: lowercase letters, digits and hyphens only, at most 20 characters, do not repeat the project name, evocative of what this team will do.',
    'Answer with the names only, one per line.',
  ].join('\n');
}

/** Keeps the lines of Claude's answer that are usable team names. */
export function parseNames(output: string, max = 4): string[] {
  const names = output
    .split('\n')
    .map((line) => line.trim().replace(/^[-*\d.)\s`"']+/, '').replace(/[`"'.,]+$/, '').toLowerCase())
    .filter((n) => n.length <= 20 && isValidName(n) && !RESERVED_TEAM_NAMES.has(n));
  return [...new Set(names)].slice(0, max);
}

/**
 * Asks Claude (haiku, no tools, not saved as a session, run outside the project) for team names.
 * It reads only the user's own settings (`--setting-sources user`) and runs in a folder of its own: the
 * temp folder is shared, and project settings planted there (a hook, another API address) would run
 * with the user's credentials. Resolves to [] on any failure or after `timeoutMs`, so the menu never
 * waits long.
 */
export function suggestNamesWithClaude(bin: string, ctx: NameContext, timeoutMs = 20000): Promise<string[]> {
  return new Promise((resolve) => {
    let output = '';
    let done = false;
    let cwd: string | undefined;
    const finish = (names: string[]): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (cwd) rmSync(cwd, { recursive: true, force: true });
      resolve(names);
    };
    let child;
    try {
      cwd = mkdtempSync(join(tmpdir(), 'rein-names-'));
      // It sends the folder's name and branch, so it goes where the team will: the account of the Claude Code folder, none of the terminal's
      // (ADR 0012, section 10).
      const folder = teamFolder(process.env);
      const env = { ...folderEnv(process.env, folder), CLAUDE_CODE_AUTO_CONNECT_IDE: 'false' };
      // The folder above the private one may be a git repository with its own `.claude/`, and Claude Code reads that one too, with its address and
      // its hooks: so the folder's address and helper are fixed in `--settings` and only the user's own settings are read.
      const user = readUserSettings(env);
      const fixed = fixedSettings(resolveConnection(env, user, undefined, { team: true, network: terminalNetwork(process.env, folder).network }), user, undefined, userSettingsFile(env));
      const args = ['-p', '--model', 'haiku', '--no-session-persistence', '--setting-sources', 'user', '--tools', '', '--settings', JSON.stringify(fixed), '--', namePrompt(ctx, gitBranch(ctx.cwd))];
      child = spawn(bin, args, { cwd, stdio: ['ignore', 'pipe', 'ignore'], env });
    } catch {
      if (cwd) rmSync(cwd, { recursive: true, force: true });
      resolve([]);
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      finish([]);
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('error', () => finish([]));
    child.on('close', (code) => finish(code === 0 ? parseNames(output) : []));
  });
}
