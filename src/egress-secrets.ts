/**
 * The values of the project's own `.env` that must not reach a model when the curator (ADR 0026) or the document
 * translator (ADR 0034) sends a text. The same values the vault (ADR 0037) withholds from a session: read on this
 * machine, never printed. A text that holds one, as it is or URL-encoded, is left out as a key is. A nameless
 * high-entropy token that is not a `.env` value is not guessed at here: that would drop whole documents for nothing
 * (the gap is noted in ADR 0026 and ADR 0034).
 */
import { KEYS } from './fs-util.js';
import { readSecrets } from './secret-entries.js';
import { soughtIn } from './secret-env.js';

/** The `.env` values to keep out, as they are and URL-encoded; empty when the project has no `.env` or it cannot be read. */
export function envSecretValues(cwd: string): string[] {
  const out = new Set<string>();
  for (const { name, value, also } of readSecrets(cwd).entries)
    for (const one of [value, ...also])
      for (const part of soughtIn(name, one, KEYS)) {
        out.add(part);
        try {
          out.add(encodeURIComponent(part));
        } catch {
          // A lone surrogate cannot be encoded: the value as it is covers it.
        }
      }
  return [...out];
}
