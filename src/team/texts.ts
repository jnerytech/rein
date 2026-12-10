import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { builtinBlockDir, readBlock } from '../personas.js';

/** Every team text, one `blocks/<lang>/<name>.md` per language. */
export const TEAM_TEXT_NAMES = [
  'team-preamble',
  'team-preamble-teammates',
  'team-preamble-alone',
  'team-description',
  'team-description-members',
  'team-description-empty',
  'team-description-member',
  'team-dynamic-policy',
  'team-dynamic-any-persona',
  'team-recruit-tuning-both',
  'team-recruit-tuning-model',
  'team-recruit-tuning-effort',
  'team-recruit-tuning-none',
  'team-resume',
  'team-resume-restarted',
  'team-resume-fresh',
  'team-kickoff',
  'team-kickoff-late',
  'team-revival',
  'team-revival-removed',
] as const;

export type TeamTextName = (typeof TEAM_TEXT_NAMES)[number];

/** Language subtags: `pt-BR` and `pt_BR` (as in `REIN_LANG=pt_BR`) share the primary `pt`. */
function primarySubtag(lang: string): string {
  return lang.toLowerCase().split(/[-_]/)[0] ?? '';
}

/** `blockLang` per directory and language: the block directory does not change while rein runs. */
const blockLangs = new Map<string, string>();

/**
 * The block language for `lang`: its own directory, else the first one (in name order) with the same
 * primary subtag, case ignored, so `pt`, `pt-PT`, `pt-br` and `pt_BR` get `pt-BR`; else `lang` itself,
 * which readBlock turns into English.
 */
function blockLang(lang: string, dir: string): string {
  const key = `${dir}\0${lang}`;
  let found = blockLangs.get(key);
  if (found === undefined) {
    found = existsSync(join(dir, lang)) ? lang : (sameLanguage(lang, dir) ?? lang);
    blockLangs.set(key, found);
  }
  return found;
}

function sameLanguage(lang: string, dir: string): string | undefined {
  const primary = primarySubtag(lang);
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort()
      .find((l) => primarySubtag(l) === primary);
  } catch {
    return undefined; // No block directory: readBlock reports the block as missing.
  }
}

/**
 * A team block in `lang` (else in a language with the same primary subtag, else in English), with its `{{NAME}}` variables replaced in one pass, so a
 * value that itself contains `{{…}}` stays as is. A variable with no value stays literal; the tests
 * check that no rendered text keeps one.
 */
export function teamText(name: TeamTextName, lang: string, vars: Record<string, string> = {}, dir: string = builtinBlockDir()): string {
  const block = readBlock(name, blockLang(lang, dir), dir);
  if (!block) throw new Error(`Missing team text "${name}" (blocks/<lang>/${name}.md).`);
  return block.replace(/\{\{([A-Z_]+)\}\}/g, (placeholder, key: string) => vars[key] ?? placeholder);
}
