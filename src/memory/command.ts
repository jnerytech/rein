/**
 * `rein memory` (ADR 0026): asks the user about the preferences that wait (section 2), and `status` says how many of the
 * project's notes with a subject are to check, and why (section 1).
 */
import { RefusedError, UsageError } from '../errors.js';
import { factRoot, listFacts, NOTES_PROBLEMS, notesProblem, UNSOURCED } from '../notes.js';
import { notesFolder } from '../project.js';
import { toCheck } from './checks.js';

const USAGE = 'Usage: rein memory [status]';

/** What `rein memory <argv>`, run in `cwd`, prints. */
export function runMemory(argv: readonly string[], cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): string {
  if (argv.length !== 1 || argv[0] !== 'status') throw new UsageError(USAGE);
  const folder = notesFolder({ cwd, options: {} }, env);
  const problem = notesProblem(folder);
  if (problem) throw new RefusedError(`rein reads no note in ${folder}: ${NOTES_PROBLEMS[problem]}.`);
  const facts = listFacts(folder);
  if (!facts.length) return `No note with a subject in ${folder}.`;
  const stale = toCheck(facts, factRoot(folder, cwd), now);
  const unchecked = facts.filter((fact) => !fact.check).length;
  const lines = facts.flatMap((fact) => {
    const why = stale.get(fact.name);
    return why ? [`- ${fact.name} (source: ${fact.source ?? UNSOURCED}): ${why}`] : [];
  });
  const count = `${facts.length} ${facts.length === 1 ? 'note' : 'notes'} with a subject in ${folder}: ${stale.size} to check, ${unchecked} with no check.`;
  return [count, ...lines].join('\n');
}
