/**
 * No new error in English only (ADR 0009, decision 3): an error is made with `usage` or `refused` of src/say.ts, or as a
 * `LocalizedError`. The list of the ones still made by hand only shrinks: one more fails, and one fewer asks for the
 * number to be lowered. It reads the sources and counts the calls, so a sentence kept in a variable does not get past.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
const FILES = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.ts'))
  .sort();
const SOURCES = new Map(FILES.map((file) => [file, readFileSync(srcDir + file, 'utf8')]));

/** `UsageError` and every class that extends it, but for the one that is always worded. */
function byHand(): string[] {
  const all = new Set(['UsageError']);
  for (let before = 0; before !== all.size; ) {
    before = all.size;
    for (const text of SOURCES.values()) for (const [, name, base] of text.matchAll(/\bclass (\w+) extends (\w+)/g)) if (all.has(base!)) all.add(name!);
  }
  all.delete('LocalizedError');
  return [...all];
}

function counts(): Record<string, number> {
  const made = new RegExp(`\\bnew (?:${byHand().join('|')})\\(`, 'g');
  const found: Record<string, number> = {};
  for (const [file, text] of SOURCES) {
    if (file === 'errors.ts' || file === 'say.ts') continue;
    const count = text.match(made)?.length ?? 0;
    if (count) found[file] = count;
  }
  return found;
}

/** What is still made by hand, by the delivery that converts it. What stays at the end is English on purpose, or already worded from the catalog. */
const KNOWN: Record<string, number> = {
  // Delivery 1: the command line, the quota and the model-call limits.
  'args.ts': 8,
  'cli.ts': 3,
  'command.ts': 1,
  'team/args.ts': 39,
  'team/definition.ts': 18,
  'team/index.ts': 7,
  'team/model-calls.ts': 2,
  'team/quota-flags.ts': 3,
  'team/quota.ts': 7,
  'team/tmux.ts': 5,
  // Delivery 2: a team.
  'project-worktrees.ts': 2,
  'team/add.ts': 15,
  'team/commands.ts': 9,
  'team/context-offer.ts': 2,
  'team/copy.ts': 5,
  'team/edit.ts': 4,
  'team/hooks-check.ts': 1,
  'team/host.ts': 1,
  'team/launch.ts': 3,
  'team/lead-session.ts': 1,
  'team/mail.ts': 2,
  'team/member-prompt.ts': 2,
  'team/notes.ts': 39,
  'team/other-programs.ts': 2,
  'team/plan.ts': 2,
  'team/profiles.ts': 2,
  'team/project-board.ts': 1,
  'team/prune.ts': 5,
  'team/refresh.ts': 6,
  'team/registry.ts': 12,
  'team/resume.ts': 2,
  'team/run-factory.ts': 3,
  'team/run-name.ts': 2,
  'team/set.ts': 5,
  'team/start-checks.ts': 1,
  'team/tell.ts': 8,
  'team/workspace.ts': 18,
  'worktrees-choice.ts': 3,
  // Delivery 2, last: opencode.
  'team/opencode/allow.ts': 1,
  'team/opencode/binary.ts': 3,
  'team/opencode/command.ts': 4,
  'team/opencode/consent.ts': 12,
  'team/opencode/guards.ts': 10,
  'team/opencode/isolation.ts': 6,
  'team/opencode/login.ts': 4,
  'team/opencode/logout.ts': 6,
  'team/opencode/member-state.ts': 1,
  'team/opencode/member-view.ts': 2,
  'team/opencode/project-logins.ts': 4,
  'team/opencode/repository.ts': 7,
  'team/opencode/server.ts': 3,
  'team/opencode/supervisor.ts': 7,
  // Delivery 3: context, personas, profiles, memory and the editor.
  'context-command.ts': 9,
  'context-new.ts': 3,
  'context-review.ts': 6,
  'editor-command.ts': 6,
  'memory/command.ts': 8,
  'memory/reviewer.ts': 2,
  'persona-copy.ts': 6,
  'persona-new.ts': 5,
  'profile-command.ts': 9,
  'project.ts': 4,
  'prompt-copy.ts': 5,
  'storage.ts': 3,
  // In no delivery yet.
  'claude-cli.ts': 1,
  'interactive.ts': 1,
  'mcp/tools.ts': 1,
  'profile-write.ts': 2,
  'project-command.ts': 3,
  'project-storage.ts': 13,
};

describe('errors in the user’s language', () => {
  it('makes no new error by hand: use usage() or refused() of src/say.ts (and lower the number when one goes)', () => {
    expect(counts()).toEqual(KNOWN);
  });
});
