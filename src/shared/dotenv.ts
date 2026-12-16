// A small part of dotenv, for the profile files (ADR 0018, section 1). Copied into the hub plugin (ADR 0001)
// and imported by the helper that reads the key, so it has no dependency and no `node:` module: reading a file
// is `src/dotenv-file.ts`. An error says the line number and
// what is wrong, never the text of the line: the line may hold a key.
export interface DotenvEntry {
  name: string;
  value: string;
  /** 1-based. */
  line: number;
}

/** What is wrong with a line. */
export type DotenvProblem = 'no-equals' | 'bad-name' | 'unterminated-quote' | 'nul';

export interface DotenvError {
  line: number;
  problem: DotenvProblem;
  /** The line (after `export `) starts with `REIN_`: only these matter to rein; the rest of a file is the application's own. */
  rein: boolean;
}

export interface Dotenv {
  /** In file order; a name set twice appears twice, the last one is the one that counts. */
  entries: DotenvEntry[];
  errors: DotenvError[];
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Reads `NAME=value` lines. An optional `export `, whole-line `#` comments, values bare or in single or double
 * quotes. A quoted value is everything between the first quote and the last character of the line, which must be
 * the same quote: no escapes, so a value may hold the other quote or the same one inside. No `${...}` expansion,
 * no continuation line, and `#` after a value is part of it. A byte order mark and `\r\n` are fine.
 */
export function parseDotenv(text: string): Dotenv {
  const entries: DotenvEntry[] = [];
  const errors: DotenvError[] = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = index + 1;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const body = trimmed.replace(/^export\s+/, '');
    const rein = body.startsWith('REIN_');
    const fail = (problem: DotenvProblem): void => {
      errors.push({ line, problem, rein });
    };
    const eq = body.indexOf('=');
    if (eq < 0) return fail('no-equals');
    const name = body.slice(0, eq).trim();
    if (!NAME.test(name)) return fail('bad-name');
    let value = body.slice(eq + 1).trim();
    const quote = value[0];
    if (quote === '"' || quote === "'") {
      if (value.length < 2 || !value.endsWith(quote)) return fail('unterminated-quote');
      value = value.slice(1, -1);
    }
    if (value.includes('\0')) return fail('nul');
    entries.push({ name, value, line });
  });
  return { entries, errors };
}

/** `value` as one line of a file that `parseDotenv` reads back as the same value, or `undefined` when no line can hold it. */
export function formatDotenvValue(value: string): string | undefined {
  if (/[\r\n\0]/.test(value)) return undefined;
  return `'${value}'`;
}
