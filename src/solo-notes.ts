/**
 * The notes of a single session, one with a persona and no team (ADR 0024): how rein knows such a session, and the name
 * its own note has. What a session may change is in src/team/notes.ts.
 */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBlock } from './blocks.js';
import type { LiveSession } from './claude-store.js';
import { comparable, contextRoot, onDiskName } from './locations.js';
import { listNotes, NOTES_INDEX, notesProblem, SOLO } from './notes.js';
import { DEFAULT_LANG } from './options.js';
import { LEAD_PERSONA } from './personas.js';
import { isProject, lookupProject, projectKeyDir, projectPaths } from './project.js';
import { sessionBase } from './session-name.js';
import { REIN_DIR } from './storage.js';
import { absoluteRulePath, compactionHooks, scriptHook } from './claude-settings.js';
import { takeSettingsFlag } from './connection.js';
import { historyHooks } from './memory/history-record.js';

/** The persona rein started a single session with: without it, a session outside a team writes no note. */
export const SOLO_PERSONA_ENV = 'REIN_SOLO_PERSONA';
/** The folder rein started it in: the session may change folder later. */
export const SOLO_FOLDER_ENV = 'REIN_SOLO_FOLDER';
/** Its language, for the text `/pause` hands it (mods/rein-hub/hooks/pause.ts). */
export const SOLO_LANG_ENV = 'REIN_SOLO_LANG';

// Cut, so the note's file has a name the disk takes and another session can name it to delete it.
const MAX_OWN = 100;
const slug = (name: string): string => name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join('-').slice(0, MAX_OWN).replace(/-$/, '');
const named = (folder: string): string => comparable(onDiskName(folder));

/** 4 characters that tell `folder` from the project's own, for sessions started in two folders with the same last part. */
export function folderMark(folder: string): string {
  const at = named(folder);
  return at === named(contextRoot(folder)) ? '' : `-${createHash('sha256').update(at).digest('hex').slice(0, 4)}`;
}

/**
 * The note of the single session `session`, started in `folder`. It goes by the session's name, which stays after
 * `/clear` and `--resume`; a name Claude Code made up may change, so such a session, and one that says nothing of its
 * name, goes by its id.
 */
export function soloNoteName(session: Pick<LiveSession, 'id' | 'name' | 'nameSource'>, folder: string): string {
  const own = session.nameSource === 'user' ? slug(session.name ?? '') : '';
  return `${SOLO}_${own || slug(session.id.slice(0, 8))}${folderMark(folder)}`;
}

/**
 * Whether `note` may be `session`'s own: it goes by the session's name or id, with any folder's mark or none. The folder
 * of another session is not surely known, so this errs to yes: a note is then only kept longer.
 */
export function maySoloNoteBe(note: string, session: Pick<LiveSession, 'id' | 'name'>): boolean {
  const rest = note.slice(SOLO.length + 1);
  return [slug(session.name ?? ''), slug(session.id.slice(0, 8))].some((own) => own !== '' && (rest === own || (rest.startsWith(`${own}-`) && /^[0-9a-f]{4}$/.test(rest.slice(own.length + 1)))));
}

/**
 * What a single session started in `cwd` with `persona` gets, as `prepare` takes it: in its settings what rein knows it
 * by later, the index of the notes as it starts, their files to read with no question, and what it keeps through a
 * compaction (ADR 0030); in its prompt what to do with the notes. The lead's persona reads only. None without a persona or
 * outside a project (`rein --plain` and the guided sessions get none, ADR 0024, section 1). For a folder rein would not
 * read, no prompt and only the hook's line saying why.
 */
export function soloSession(
  persona: string | undefined,
  lang: string,
  cwd: string = process.cwd(),
  hook: string = fileURLToPath(new URL('./hooks/notes-index.js', import.meta.url)),
  userFlags: readonly string[] = [],
): { solo: object; appendix?: string } | undefined {
  if (!persona || !isProject(cwd)) return undefined;
  const folder = projectPaths(cwd, process.env, () => {}).memory;
  const compaction = compactionHooks();
  const { key } = lookupProject(cwd);
  // A key helper given on the command line is in no file the record's hook reads, so it could not tell whose account this is.
  const history = takeSettingsFlag([...userFlags], cwd).object?.apiKeyHelper ? undefined : historyHooks(key);
  const hooks = { ...compaction, ...history, SessionStart: [{ hooks: [scriptHook([hook, folder, SOLO, key])] }, ...compaction.SessionStart, ...(history?.SessionStart ?? [])] };
  const settings = { env: { [SOLO_PERSONA_ENV]: persona, [SOLO_FOLDER_ENV]: cwd, [SOLO_LANG_ENV]: lang }, hooks };
  if (notesProblem(folder)) return { solo: settings };
  const texts = persona === LEAD_PERSONA ? ['solo-notes'] : ['solo-notes', 'solo-notes-write'];
  const places: Record<string, string> = { FOLDER: folder, INDEX: join(folder, NOTES_INDEX) };
  const appendix = texts.map((name) => readBlock(name, DEFAULT_LANG)).join('\n').replaceAll(/\{\{(FOLDER|INDEX)\}\}/g, (_, key: string) => places[key]!);
  return { solo: { ...settings, permissions: { allow: [`Read(${absoluteRulePath(folder)}/**)`] } }, appendix };
}

/** The session names `<folder>-<persona>-NN` that a note of the folder `cwd` has taken: a new session passes them over. */
export function notedNames(cwd: string, persona: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const base = sessionBase(cwd, persona);
  const { root, key } = lookupProject(cwd, env);
  const own = new RegExp(String.raw`^${SOLO}_${slug(base)}-(\d+)${folderMark(cwd)}$`);
  return [join(root, REIN_DIR, 'memory'), join(projectKeyDir(key, env), 'memory')]
    .flatMap((folder) => listNotes(folder))
    .flatMap(({ name }) => {
      const number = own.exec(name)?.[1];
      return number ? [`${base}-${number}`] : [];
    });
}

/** What gives an isolated session with no persona the project's facts, in place of the entry rein wrote in `settings.local.json` (ADR 0028, section 3). */
export const memorySettings = (cwd: string, hook: string = fileURLToPath(new URL('./hooks/memory-start.js', import.meta.url))): object => ({
  hooks: { SessionStart: [{ hooks: [scriptHook([hook, cwd])] }] },
});
