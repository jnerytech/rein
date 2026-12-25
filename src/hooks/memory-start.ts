/**
 * What the script rein installs in a repository runs, for a `claude` opened without rein (ADR 0026, section 4): prints
 * the facts this machine accepted, which go to the session's context. `node memory-start.js <project>`. It writes nothing,
 * and whatever fails it prints nothing: the session goes on.
 */
import { randomBytes } from 'node:crypto';
import { loadedFacts } from '../memory/accepted.js';
import { lookupProject, notesFolder } from '../project.js';

try {
  const cwd = process.argv[2] ?? process.cwd();
  const { key } = lookupProject(cwd);
  process.stdout.write(loadedFacts(notesFolder({ cwd, options: {} }), key, randomBytes(3).toString('hex')));
} catch {
  // Nothing to say is better than an error in the session.
}
