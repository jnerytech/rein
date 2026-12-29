import { builtinBlockDir, readBlock } from '../blocks.js';
import { DEFAULT_LANG } from '../options.js';

/** Every text of a team's sessions, one `blocks/en/<name>.md`: what is sent to a model is English (ADR 0016). */
export const TEAM_TEXT_NAMES = [
  'team-preamble',
  'team-preamble-opencode',
  'team-preamble-teammates',
  'team-preamble-teammates-opencode',
  'team-teammate-program',
  'team-preamble-alone',
  'team-preamble-refused',
  'team-preamble-shared',
  'team-preamble-worktree',
  'team-preamble-main',
  'team-specs-tracked',
  'team-documents-english',
  'team-notes',
  'team-notes-lead',
  'team-description',
  'team-host-missing',
  'team-description-members',
  'team-description-empty',
  'team-description-refused',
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
  'team-kickoff-opencode',
  'team-kickoff-late-opencode',
  'team-repo-instructions',
  'team-revival',
  'team-revival-removed',
  'team-refresh',
  'team-refresh-files',
  'team-context',
  'team-context-none',
] as const;

export type TeamTextName = (typeof TEAM_TEXT_NAMES)[number];

/**
 * A team block, in English, with its `{{NAME}}` variables replaced in one pass, so a
 * value that itself contains `{{…}}` stays as is. A variable with no value stays literal; the tests
 * check that no rendered text keeps one.
 */
export function teamText(name: TeamTextName, vars: Record<string, string> = {}, dir: string = builtinBlockDir()): string {
  const block = readBlock(name, DEFAULT_LANG, dir);
  if (!block) throw new Error(`Missing team text "${name}" (blocks/en/${name}.md).`);
  return block.replaceAll(/\{\{([A-Z_]+)\}\}/g, (placeholder, key: string) => vars[key] ?? placeholder);
}
