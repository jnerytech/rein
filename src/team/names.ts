import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename } from 'node:path';
import { git } from '../locations.js';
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
 * Resolves to [] on any failure or after `timeoutMs`, so the menu never waits long.
 */
export function suggestNamesWithClaude(bin: string, ctx: NameContext, timeoutMs = 20000): Promise<string[]> {
  return new Promise((resolve) => {
    let output = '';
    let done = false;
    const finish = (names: string[]): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(names);
    };
    let child;
    try {
      child = spawn(
        bin,
        ['-p', '--model', 'haiku', '--no-session-persistence', '--tools', '', '--', namePrompt(ctx, gitBranch(ctx.cwd))],
        { cwd: tmpdir(), stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, CLAUDE_CODE_AUTO_CONNECT_IDE: 'false' } },
      );
    } catch {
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
