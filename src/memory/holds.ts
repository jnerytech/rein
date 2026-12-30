/**
 * What `rein memory` and its commands say of the project: what the memory holds and where (ADR 0026, section 2), facts
 * with the project and preferences on this machine, and rein's files in the repository that are not this rein's (section 4).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { MenuTexts } from '../menu-texts.js';
import type { Message, Words } from '../message.js';
import { checkoutRoot } from '../locations.js';
import { listFacts, notesProblem } from '../notes.js';
import { notesFolder } from '../project.js';
import { shortPath } from '../terminal.js';
import { FACTS, filesOfFacts } from './facts.js';
import { listCandidates } from './inbox.js';
import { olderScript, otherSkills, SKILL_FILES } from './install.js';

/** The script and the skills in the repository that are not this rein's. */
export function oldFiles(cwd: string, env: NodeJS.ProcessEnv, texts: MenuTexts['memory']): Message[] {
  const older = olderScript(cwd);
  const { old, edited } = otherSkills(cwd, { env });
  return [...(older ? [texts.script.older(older)] : []), ...(old.length ? [texts.skills.older(old)] : []), ...(edited.length ? [texts.skills.edited(edited)] : [])];
}

/** The lines about the facts of the project of `cwd`: how many and where, or how the first one comes. None where rein reads no note. */
export function factsHeld(cwd: string, env: NodeJS.ProcessEnv, t: MenuTexts['memory']['holds']): Words[] {
  const folder = notesFolder({ cwd, options: {} }, env);
  if (notesProblem(folder)) return [];
  const root = checkoutRoot(cwd);
  const where = (say: (folder: string) => string): Words => ({ shown: say(`${shortPath(folder, root)}/`), piped: say(`${folder}/`) });
  const facts = filesOfFacts(join(folder, FACTS)).length + listFacts(folder).length;
  const waiting = listCandidates(folder).length;
  const notes = waiting ? [t.candidates(waiting)] : [];
  if (facts) return [where((path) => t.facts(facts, path)), ...notes];
  const none = where(existsSync(folder) ? t.none : t.notYet);
  // The skill is there only where rein installed it: elsewhere a session is asked in words.
  return [none, ...notes, ...(waiting ? [] : [t.add(existsSync(join(root, SKILL_FILES[0]![0])))])];
}
