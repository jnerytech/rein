/**
 * The switch of the guard of `.env` (ADR 0037): on unless rein's `config.json` has `"secrets": false`. Apart from the
 * reader of the files, so that a session that starts loads only this.
 */
import { readBlock } from './blocks.js';
import { writeJsonAtomic } from './fs-util.js';
import { DEFAULT_LANG } from './options.js';
import { readUserConfig, userConfigFile } from './worktrees-choice.js';

/** Whether sessions are kept from the files. A `config.json` that cannot be read turns nothing off. */
export function secretsOn(env: NodeJS.ProcessEnv): boolean {
  try {
    return readUserConfig(env).secrets !== false;
  } catch {
    return true;
  }
}

/** Keeps the choice for every project. */
export function setSecrets(env: NodeJS.ProcessEnv, on: boolean): void {
  writeJsonAtomic(userConfigFile(env), { ...readUserConfig(env), secrets: on });
}

/** The line a session's text has about the files; none with the switch off. */
export const secretsNote = (env: NodeJS.ProcessEnv): string => (secretsOn(env) ? readBlock('secrets', DEFAULT_LANG) : '');
