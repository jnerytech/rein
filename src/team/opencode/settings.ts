/** rein's settings folder for opencode members (ADR 0021, section 6): where it is, and what is read from its files. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { reinConfigDir } from '../../locations.js';

/** rein's settings folder for opencode members, in place of the user's: the user writes their own providers there. */
export function settingsDir(env: NodeJS.ProcessEnv): string {
  return join(reinConfigDir(env), 'opencode');
}

export const SERVER_FILES = ['opencode.json', 'opencode.jsonc'];

/** JSON with the comments and trailing commas opencode takes. */
export function parseJsonc(text: string): unknown {
  const bare = text.replace(/^\uFEFF/, '').replaceAll(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, string: string | undefined) => string ?? ' ');
  return JSON.parse(bare.replaceAll(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string: string | undefined) => string ?? ''));
}

/** Every `baseURL` anywhere in `value`. */
function addressesIn(value: unknown): unknown[] {
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) => (key === 'baseURL' ? [inner] : addressesIn(inner)));
}

/**
 * The addresses the settings files give `provider`, its models and their variants. For a provider opencode already
 * knows, its server goes on reporting the address of its own list while it sends to the one written here. Undefined
 * when a file cannot be read.
 */
export function configuredAddresses(env: NodeJS.ProcessEnv, provider: string): unknown[] | undefined {
  const found: unknown[] = [];
  for (const file of SERVER_FILES.map((name) => join(settingsDir(env), name))) {
    if (!existsSync(file)) continue;
    try {
      const settings = parseJsonc(readFileSync(file, 'utf8')) as { providers?: Record<string, unknown> } | null;
      found.push(...addressesIn(settings?.providers?.[provider]));
    } catch {
      return undefined;
    }
  }
  return found;
}
