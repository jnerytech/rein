import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { claudeProgram } from '../claude-bin.js';
import { ADDRESS_VAR, fixedSettings, joinSettings, readUserSettings, resolveConnection, userSettingsFile } from '../connection.js';
import { git } from '../locations.js';
import { loopbackNoProxy, profileEnv, withTranslator, type ProfileSession } from '../profile-session.js';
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
  const described = (m: (typeof ctx.members)[number]): string => {
    const does = m.description ? ` (${m.description})` : '';
    return `${m.persona}${does}`;
  };
  const members = ctx.members.map(described).join('; ');
  const onBranch = branch ? ` (git branch ${branch})` : '';
  return [
    `Suggest 4 short names for a team of Claude Code sessions working in the project folder "${basename(ctx.cwd)}"${onBranch}.`,
    `Members: ${members}.`,
    'Rules: lowercase letters, digits and hyphens only, at most 20 characters, do not repeat the project name, evocative of what this team will do.',
    'Answer with the names only, one per line.',
  ].join('\n');
}

/** Whether the profile names a model for the haiku family, the one `suggestNamesWithClaude` asks for. */
function hasHaiku(profile: ProfileSession): boolean {
  const name = (profile.forced.env as Record<string, string> | undefined)?.ANTHROPIC_DEFAULT_HAIKU_MODEL;
  return typeof name === 'string' && name !== '';
}

/** Keeps the lines of Claude's answer that are usable team names. */
export function parseNames(output: string, max = 4): string[] {
  const names = output
    .split('\n')
    .map((line) => line.trim().replace(/^[-*\d.)\s`"']+/, '').replace(/(?<![`"'.,])[`"'.,]+$/, '').toLowerCase())
    .filter((n) => n.length <= 20 && isValidName(n) && !RESERVED_TEAM_NAMES.has(n));
  return [...new Set(names)].slice(0, max);
}

/**
 * Asks Claude (haiku, no tools, not saved as a session, run outside the project) for team names.
 * It reads only the user's own settings (`--setting-sources user`) and runs in a folder of its own: the
 * temp folder is shared, and project settings planted there (a hook, another API address) would run
 * with the user's credentials. Resolves to [] on any failure or after `timeoutMs`, so the menu never
 * waits long.
 *
 * With a `profile` (ADR 0018) it goes to the profile's gateway and key, as the team's own sessions do, and never to the folder's account; a
 * profile with no model for haiku sends nothing, since the gateway would not know the name.
 */
export async function suggestNamesWithClaude(bin: string, ctx: NameContext, timeoutMs = 20000, profile?: ProfileSession): Promise<string[]> {
  // A profile of an OpenAI gateway goes through a translator that lives as long as the call. One that does not start gives no names: the
  // folder's own account is never the way out (ADR 0019, step 5a).
  // A profile with no model for haiku sends nothing, so no translator is started for it either.
  if (profile && !hasHaiku(profile)) return [];
  let started = profile;
  if (profile?.mode === 'translator') {
    try {
      started = await withTranslator(profile);
    } catch {
      return [];
    }
  }
  try {
    return await askClaude(bin, ctx, timeoutMs, started);
  } finally {
    await started?.close?.();
  }
}

function askClaude(bin: string, ctx: NameContext, timeoutMs: number, profile?: ProfileSession): Promise<string[]> {
  return new Promise((resolve) => {
    if (profile && !hasHaiku(profile)) {
      resolve([]);
      return;
    }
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
      // A profile's key reaches `claude` in its environment alone (`token` mode), or through the helper in the settings; never in the arguments.
      const env = { ...folderEnv(process.env, folder), ...profileEnv(profile), CLAUDE_CODE_AUTO_CONNECT_IDE: 'false' };
      // The folder above the private one may be a git repository with its own `.claude/`, and Claude Code reads that one too, with its address and
      // its hooks: so the folder's address and helper are fixed in `--settings` and only the user's own settings are read.
      const user = readUserSettings(env);
      const keepsToken = profile?.mode === 'token' || profile?.mode === 'translator';
      const resolved = resolveConnection(env, user, undefined, { team: true, network: terminalNetwork(process.env, folder).network });
      // As a profile's session has it (launch.ts): its address and key win, the user's own credentials are pinned to "".
      const connection = profile ? { ...resolved, address: String((profile.forced.env as Record<string, string>)[ADDRESS_VAR]), credentials: [] } : resolved;
      const fixed = joinSettings(fixedSettings(connection, user, undefined, userSettingsFile(env), keepsToken), undefined, undefined, profile?.forced);
      if (keepsToken) delete (fixed.env as Record<string, unknown>).ANTHROPIC_AUTH_TOKEN;
      // `claude` talks to the translator on this machine, whatever proxy the terminal has.
      if (profile?.mode === 'translator') Object.assign(fixed.env as Record<string, unknown>, loopbackNoProxy(env, user));
      const args = ['-p', '--model', 'haiku', '--no-session-persistence', '--setting-sources', 'user', '--tools', '', '--settings', JSON.stringify(fixed), '--', namePrompt(ctx, gitBranch(ctx.cwd))];
      child = spawn(claudeProgram(bin, env), args, { cwd, stdio: ['ignore', 'pipe', 'ignore'], env });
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
