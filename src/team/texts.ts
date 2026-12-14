import { readdirSync } from 'node:fs';
import { matchLang } from '../personas.js';
import { builtinBlockDir, readBlock } from '../blocks.js';

/** Every text of a team's sessions, one `blocks/<lang>/<name>.md` per language. */
export const TEAM_TEXT_NAMES = [
  'project-setup',
  'project-setup-global',
  'project-setup-storage',
  'team-preamble',
  'team-preamble-teammates',
  'team-preamble-alone',
  'team-preamble-shared',
  'team-preamble-worktree',
  'team-preamble-main',
  'team-specs-tracked',
  'team-description',
  'team-host-missing',
  'team-description-members',
  'team-description-empty',
  'team-description-member',
  'team-description-member-worktree',
  'team-description-worktrees',
  'team-description-worktrees-mixed',
  'team-new-members-worktree',
  'team-new-members-shared',
  'team-description-shared',
  'team-workflow',
  'team-handoff-fingerprint',
  'team-handoff-worktree',
  'team-handoff-mixed',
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
  'team-refresh',
  'team-refresh-files',
  'team-context',
  'team-context-save',
] as const;

export type TeamTextName = (typeof TEAM_TEXT_NAMES)[number];

/** `blockLang` per directory and language: the block directory does not change while rein runs. */
const blockLangs = new Map<string, string>();

/**
 * The block language for `lang`, as personas pick theirs (matchLang): its own directory, else one
 * with the same primary subtag; else `lang` itself, which readBlock turns into English.
 */
function blockLang(lang: string, dir: string): string {
  const key = `${dir}\0${lang}`;
  let found = blockLangs.get(key);
  if (found === undefined) {
    found = matchLang(lang, blockDirs(dir)) ?? lang;
    blockLangs.set(key, found);
  }
  return found;
}

function blockDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return []; // No block directory: readBlock reports the block as missing.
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
