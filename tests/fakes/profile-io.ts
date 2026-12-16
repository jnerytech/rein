import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { vi } from 'vitest';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import type { ProfileIo } from '../../src/profile-command.js';
import type { Prompter } from '../../src/profile-prompts.js';
import { GIT_ENV, sh, write } from './repo.js';
import { tmpDir } from './tmp.js';

/** A prompter that answers from a list, in order, and keeps every question it was asked. */
export function scripted(answers: Array<string | boolean>): Prompter & { asked: string[] } {
  const asked: string[] = [];
  const next = (message: string): string | boolean => {
    asked.push(message);
    if (!answers.length) throw new Error(`no answer left for: ${message}`);
    return answers.shift()!;
  };
  return {
    asked,
    text: async (message, options) => {
      const answer = String(next(message));
      const problem = options?.validate?.(answer);
      if (problem) throw new Error(`the answer to "${message}" was refused: ${problem}`);
      return answer;
    },
    select: async (message) => next(message) as never,
    confirm: async (message) => Boolean(next(message)),
    password: async (message, options) => {
      const answer = String(next(message));
      const problem = options?.validate?.(answer);
      if (problem) throw new Error(`the key was refused: ${problem}`);
      return answer;
    },
  };
}

/** A project (a git repository), a user file place and a state folder, all in a temporary folder; git sees no user configuration. */
export function profileSetup(opts: { git?: boolean } = {}) {
  const base = tmpDir('rein-profile-cmd-');
  const root = join(base, 'repo');
  mkdirSync(root);
  if (opts.git !== false) sh(root, 'init', '-q');
  const env = { ...process.env, HOME: join(base, 'home'), XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') } as NodeJS.ProcessEnv;
  for (const name of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) vi.stubEnv(name, GIT_ENV[name]!);
  const lines: string[] = [];
  const userFile = join(base, 'config', 'rein', 'profiles.env');
  const io = (over: Partial<ProfileIo> = {}): ProfileIo => ({ cwd: root, env, texts: MENU_TEXTS.en, say: (line) => lines.push(line), terminal: false, ...over });
  return {
    base,
    root,
    env,
    userFile,
    lines,
    io,
    put: (file: string, text: string, mode = 0o600): void => {
      write(file, text);
      chmodSync(file, mode);
    },
  };
}
