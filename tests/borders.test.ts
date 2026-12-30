/**
 * The borders between the parts of src/: imports only go down the layers, no new circle between files, and what the
 * small programs of src/hooks/ repeat on purpose stays equal to its original. The lists of today's exceptions only
 * shrink: an entry that is no longer needed fails too. It reads the sources and runs none of them.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
const FILES = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.ts'))
  .sort();
const source = (file: string) => readFileSync(srcDir + file, 'utf8');

/** A layer, and the layers its files may import. `single` (one session) and `team` import nothing of each other. */
const MAY_IMPORT = {
  entry: ['entry', 'single', 'team', 'opencode', 'project', 'hook', 'base', 'shared', 'alone'],
  single: ['single', 'project', 'hook', 'base', 'shared', 'alone'],
  team: ['team', 'opencode', 'project', 'hook', 'base', 'shared', 'alone'],
  opencode: ['opencode', 'project', 'hook', 'base', 'shared', 'alone'],
  project: ['project', 'hook', 'base', 'shared', 'alone'],
  hook: ['hook', 'base', 'shared', 'alone'],
  base: ['base', 'shared'],
  shared: ['shared'],
  alone: [],
} as const;
type Layer = keyof typeof MAY_IMPORT;

const WHAT: Record<Layer, string> = {
  entry: 'the commands, menus and agent tools',
  single: 'what only a single session does',
  team: 'the team',
  opencode: 'the opencode members',
  project: 'the project and Claude Code (storage, context, sessions, profiles)',
  hook: 'a small program Claude Code calls',
  base: 'the base (errors, language, texts, the basic questions, folders, files, git)',
  shared: 'what the hub also uses',
  alone: 'a program that runs alone and imports only node:',
};

/** A new file at the root of src/ is added here; a folder's files take the folder's layer. */
const ROOT: Partial<Record<Layer, string[]>> = {
  entry: ['cli', 'cli-commands', 'creator-command', 'help', 'interactive', 'manual', 'menu-command', 'read-command', 'setup-command', 'solo-command'],
  single: ['context-new', 'context-session', 'persona-copy', 'persona-new', 'profile-command', 'profile-menu', 'profile-prompts', 'profile-test', 'solo-hub', 'update-notice'],
  project: [
    'bring', 'bring-copy', 'isolation', 'project-links', 'start-notice', 'bring-found', 'own-file', 'own-servers', 'server-values',
    'ask-sync', 'auto-check', 'background-files', 'blocks', 'claude-bin', 'claude-call', 'claude-cli', 'claude-settings', 'claude-store', 'command', 'compaction', 'connection', 'context', 'context-command', 'context-review', 'editor-command', 'egress-secrets', 'env-profile', 'file-lock', 'hooks-off',
    'gateway-call', 'git-sight', 'guard-names', 'guards', 'launch', 'log-place', 'notes', 'personas', 'place-rules', 'profile-import', 'profile-session', 'profile-users', 'profile-write', 'project', 'project-answers', 'project-command', 'project-connection',
    'project-storage',
    'project-worktrees', 'prompt-copy', 'repo-only', 'repo-servers', 'report', 'report-claude', 'bring-command', 'bring-draft', 'bring-screen', 'secret-command', 'secret-entries', 'secret-file', 'secret-run', 'secret-switch', 'session-name', 'session-project', 'solo-notes', 'storage', 'templates', 'worktrees-choice',
  ],
  base: ['answer-language', 'args', 'by-code', 'clack', 'command-words', 'context-flags', 'context-view', 'deadline', 'dotenv-file', 'errors', 'file-place', 'fs-util', 'git-port', 'git-status', 'lang', 'locations', 'log', 'member-folder', 'menu-language', 'menu-texts', 'message', 'near-command', 'options', 'program-lookup', 'program-path', 'prompts', 'question-screen', 'quota-marks', 'rein-path', 'run-paths', 'say', 'secret-env', 'secret-glob', 'secret-mask', 'secret-reads', 'spend-file', 'stop-keys', 'terminal', 'text-lines', 'typed-input', 'version', 'wrap'],
};
const FOLDERS: [string, Layer][] = [
  ['team/opencode/', 'opencode'],
  ['team/', 'team'],
  ['mcp/', 'entry'],
  ['memory/', 'project'],
  ['copies/', 'project'],
  ['read/', 'project'],
  ['setup/', 'team'],
  ['translator/', 'project'],
  ['memory/', 'project'],
  ['shared/', 'shared'],
  ['texts/', 'base'],
  ['hooks/', 'hook'],
];
const ALONE = ['hooks/api-key.ts', 'hooks/env-key.ts', 'hooks/lead-guard.ts', 'update-check.ts'];
/** Programs Claude Code calls that read the project's notes or its state: they are of the project's layer. */
const WITH_PROJECT = ['hooks/compaction.ts', 'hooks/history-record.ts', 'hooks/memory-start.ts', 'hooks/notes-index.ts', 'hooks/secret-guard.ts'];

function layerOf(file: string): Layer | undefined {
  if (ALONE.includes(file)) return 'alone';
  if (WITH_PROJECT.includes(file)) return 'project';
  if (file.includes('/')) return FOLDERS.find(([folder]) => file.startsWith(folder))?.[1];
  return (Object.keys(ROOT) as Layer[]).find((layer) => ROOT[layer]!.includes(file.slice(0, -3)));
}

/** Imports that go up or across today. Only remove lines. */
const KNOWN_WRONG_WAY: string[] = [
  'args.ts -> profile-session.ts',
  'options.ts -> profile-session.ts',
  'profile-menu.ts -> team/profiles.ts',
  'solo-hub.ts -> team/hub.ts',
  'team/context-offer.ts -> context-session.ts',
  'team/index.ts -> context-session.ts',
  'team/index.ts -> profile-menu.ts',
  'team/member-prompt.ts -> manual.ts',
  'team/menu.ts -> profile-menu.ts',
  'team/opencode/delivery.ts -> team/mail.ts',
  'team/opencode/delivery.ts -> team/program.ts',
  'team/opencode/delivery.ts -> team/registry.ts',
  'team/opencode/guards.ts -> team/program.ts',
  'team/opencode/server.ts -> team/registry.ts',
  'team/opencode/supervisor.ts -> team/mail.ts',
  'team/opencode/supervisor.ts -> team/program.ts',
  'team/opencode/supervisor.ts -> team/registry.ts',
  'team/opencode/supervisor.ts -> team/session-args.ts',
  'team/session-args.ts -> manual.ts',
  'team/session-args.ts -> mcp/team-tools.ts',
  'team/status-command.ts -> mcp/view.ts',
  'texts/common.ts -> command.ts',
  'texts/common.ts -> session-name.ts',
  'texts/profiles.ts -> env-profile.ts',
];

/** Imports that are part of a circle today, by the file that imports. Only remove names. */
const KNOWN_IN_A_CIRCLE: Record<string, string[]> = {};

interface Import {
  from: string;
  to: string;
  /** Only types: no module is loaded, so it closes no circle. */
  typeOnly: boolean;
}

/** What `file` imports of src/; `unread` counts the imports written in a way this reader misses. */
function importsOf(file: string): { imports: Import[]; unread: number } {
  const code = source(file)
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join('\n');
  const imports: Import[] = [];
  const add = (specifier: string, typeOnly: boolean) =>
    imports.push({ from: file, to: posix.join(posix.dirname(file), specifier).replace(/\.js$/, '.ts'), typeOnly });
  const statements = /^[ \t]*(?:import|export)\b([^;'"]*?)\bfrom\s*['"](\.[^'"]+)['"]/gm;
  for (const [, clause = '', specifier = ''] of code.matchAll(statements)) {
    add(specifier, /^\s*type\b/.test(clause) || /^\s*\{(\s*type\s+[^,}]+,?)+\s*\}\s*$/.test(clause));
  }
  for (const [, specifier = ''] of code.matchAll(/^[ \t]*import\s*['"](\.[^'"]+)['"]/gm)) add(specifier, false);
  // `import('./x.js').Name` is a type.
  for (const [, specifier = '', name] of code.matchAll(/\bimport\(\s*['"](\.[^'"]+)['"]\s*\)(\.[A-Z])?/g)) add(specifier, name !== undefined);
  const written = code.match(/(\bfrom|\bimport\s*\(?)\s*['"]\.[^'"]*['"]/g)?.length ?? 0;
  return { imports, unread: written - imports.length };
}

const READ = FILES.map((file) => ({ file, ...importsOf(file) }));
const IMPORTS = READ.flatMap(({ imports }) => imports);
const name = (from: string, to: string) => `${from} -> ${to}`;

/** The files from `start` to `goal` following `next`, both included; undefined when there is no way. */
function way(start: string, goal: string, next: Map<string, string[]>): string[] | undefined {
  const before = new Map<string, string>([[start, '']]);
  for (const at of before.keys()) {
    if (at === goal) {
      const path = [at];
      while (path[0] !== start) path.unshift(before.get(path[0]!)!);
      return path;
    }
    for (const to of next.get(at) ?? []) if (!before.has(to)) before.set(to, at);
  }
  return undefined;
}

describe('the borders between the parts of src/', () => {
  it('reads every import, and knows the layer of every file', () => {
    const problems = [
      ...READ.filter(({ unread }) => unread !== 0).map(
        ({ file }) => `src/${file}: this test cannot read one of its imports. Write it as import ... from './x.js', with no quote or semicolon in a comment inside it.`,
      ),
      ...IMPORTS.filter(({ to }) => !FILES.includes(to)).map(({ from, to }) => `src/${from} imports src/${to}, which this test does not find.`),
      ...FILES.filter((file) => !layerOf(file)).map((file) => `src/${file} has no layer. Add it to ROOT or FOLDERS in tests/borders.test.ts.`),
      ...[...Object.values(ROOT).flat().map((file) => `${file}.ts`), ...ALONE]
        .filter((file) => !FILES.includes(file))
        .map((file) => `src/${file} is gone: take it out of the lists in tests/borders.test.ts.`),
    ];
    expect(problems).toEqual([]);
  });

  it('imports only go down', () => {
    const wrong = new Map<string, string>();
    for (const { from, to } of IMPORTS) {
      const [a, b] = [layerOf(from), layerOf(to)];
      if (!a || !b || (MAY_IMPORT[a] as readonly Layer[]).includes(b)) continue;
      wrong.set(
        name(from, to),
        `src/${from} imports src/${to}: ${WHAT[a]} may not import ${WHAT[b]}. Move what it needs to a layer it may import, or have the caller pass it in.`,
      );
    }
    const problems = [
      ...[...wrong].filter(([edge]) => !KNOWN_WRONG_WAY.includes(edge)).map(([, message]) => message),
      ...KNOWN_WRONG_WAY.filter((edge) => !wrong.has(edge)).map((edge) => `'${edge}' is no longer a wrong import: take it out of KNOWN_WRONG_WAY in tests/borders.test.ts.`),
    ];
    expect(problems).toEqual([]);
  });

  it('keeps what a hook loads runnable from source, where node only strips the types', () => {
    const loaded = new Set(FILES.filter((file) => /^(hooks|shared)\//.test(file)));
    for (const file of loaded) for (const { to, typeOnly } of IMPORTS.filter(({ from }) => from === file)) if (!typeOnly) loaded.add(to);
    const stuck = [...loaded].filter((file) => {
      try {
        stripTypeScriptTypes(source(file));
        return false;
      } catch {
        return true;
      }
    });
    expect(stuck.map((file) => `src/${file}`)).toEqual([]);
  });

  it('has no new circle between files', () => {
    const next = new Map<string, string[]>();
    for (const { from, to, typeOnly } of IMPORTS) if (!typeOnly) next.set(from, [...(next.get(from) ?? []), to]);
    const circles = new Map<string, string>();
    for (const [from, imported] of next) {
      for (const to of imported) {
        const back = way(to, from, next);
        if (!back) continue;
        circles.set(
          name(from, to),
          `src/${from} imports src/${to}, and that closes a circle: ${[from, ...back].join(' -> ')}. Move what one needs of the other to a file below both, or use import type if it is only a type.`,
        );
      }
    }
    const known = Object.entries(KNOWN_IN_A_CIRCLE).flatMap(([from, imported]) => imported.map((to) => name(from, to)));
    const problems = [
      ...[...circles].filter(([edge]) => !known.includes(edge)).map(([, message]) => message),
      ...known.filter((edge) => !circles.has(edge)).map((edge) => `'${edge}' is no longer in a circle: take it out of KNOWN_IN_A_CIRCLE in tests/borders.test.ts.`),
    ];
    expect(problems).toEqual([]);
  });
});

/** The text of `const <name> = …;` in a file of src/, without what does not change its value. */
function constant(file: string, constantName: string): string {
  const found = new RegExp(`^(?:export )?const ${constantName}\\b[^=]*=\\s*([\\s\\S]*?);$`, 'm').exec(source(file));
  if (!found) throw new Error(`src/${file} has no const ${constantName}: update the list of copies in tests/borders.test.ts.`);
  return found[1]!.replace(/\bas const\b|\s/g, '').replace(/,\]/g, ']');
}

/** What a program of src/hooks/ repeats, and where the original is. `as` says how the copy differs on purpose. */
const COPIES: { copy: [string, string]; original: [string, string]; as?: (original: string) => string }[] = [
  { copy: ['hooks/env-key.ts', 'GIT_REPOSITORY_ENV'], original: ['locations.ts', 'GIT_REPOSITORY_ENV'] },
  { copy: ['hooks/env-key.ts', 'GIT_NO_PROGRAMS'], original: ['locations.ts', 'GIT_NO_PROGRAMS'] },
  { copy: ['hooks/env-key.ts', 'GIT_NO_FETCH'], original: ['locations.ts', 'GIT_NO_FETCH'] },
  { copy: ['hooks/env-key.ts', 'MAX_BYTES'], original: ['dotenv-file.ts', 'MAX_DOTENV_BYTES'] },
  { copy: ['hooks/quota-guard.ts', 'LEVELS'], original: ['shared/quota.ts', 'LEVELS'] },
  { copy: ['quota-marks.ts', 'SESSION'], original: ['shared/quota.ts', 'SESSION'] },
  { copy: ['hooks/quota-guard.ts', 'MEMBER'], original: ['shared/hub-status.ts', 'MEMBER_NAME'] },
  { copy: ['hooks/quota-meter.ts', 'MEMBER'], original: ['shared/hub-status.ts', 'MEMBER_NAME'] },
  { copy: ['hooks/lead-guard.ts', 'RUN_ENV'], original: ['shared/run-record.ts', 'RUN_ENV'] },
  { copy: ['hooks/lead-guard.ts', 'PERSONA_FILE'], original: ['personas.ts', 'PERSONA_NAME'], as: (name) => name.replace('$/', String.raw`\.md$/`) },
];

// The copies that are functions are compared by what they do: tests/git-hardening.test.ts (pathNamedInFull),
// tests/program-path.test.ts (gitProgram) and tests/hooks/env-key.test.ts (the reading of the files).
describe('what src/hooks/ repeats on purpose', () => {
  it.each(COPIES)('$copy.0: $copy.1 equals $original.1 of $original.0', ({ copy, original, as = (text) => text }) => {
    expect(constant(...copy), `src/${copy[0]}: ${copy[1]} is a copy of ${original[1]} in src/${original[0]}. Change both together.`).toBe(as(constant(...original)));
  });
});
