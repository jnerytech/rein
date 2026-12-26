// Pure: copied into the hub plugin (ADR 0001). What a session process records about itself, one
// file per session, next to the run record: `<stateDir>/<run>/sessions/<session>.json`. Each file
// has one writer (the session's own process) and is written whole, with no lock.

import type { SessionContext } from './context-digest.js';

/** The version rein writes; raised only for a change an older reader would misread. */
export const SESSION_SCHEMA_VERSION = 1;

export interface SessionRecord {
  schemaVersion: number;
  session: string;
  /** When the session's current process started (ISO). */
  startedAt: string;
  /** Its `--autocompact`: what REIN_AUTOCOMPACT gave (tokens such as "256000" or "1M"), or 'off'. */
  autocompact: string;
  /** The project context it started with; absent in records from before rein 0.23. */
  context?: SessionContext;
  /** It can work with a member on another program: it started with that prompt, the lead with the hub too (ADR 0021, section 1). */
  otherPrograms?: true;
}

export function sessionRecordPath(stateDir: string, run: string, session: string): string {
  return `${stateDir}/${run}/sessions/${session}.json`;
}

/**
 * A session record of any version, known fields only; `undefined` when it is not one (the reader
 * then falls back to the run record's fields).
 */
export function parseSessionRecord(raw: unknown): SessionRecord | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const version = r.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return undefined;
  if (typeof r.session !== 'string' || typeof r.startedAt !== 'string' || typeof r.autocompact !== 'string') return undefined;
  const context = parseContext(r.context);
  const otherPrograms = r.otherPrograms === true ? { otherPrograms: true as const } : {};
  return { schemaVersion: version, session: r.session, startedAt: r.startedAt, autocompact: r.autocompact, ...(context ? { context } : {}), ...otherPrograms };
}

function parseContext(raw: unknown): SessionContext | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { files, digest } = raw as Record<string, unknown>;
  if (typeof digest !== 'string' || !Array.isArray(files) || !files.every((file) => typeof file === 'string')) return undefined;
  return { files: files as string[], digest };
}

const SCALE: Record<string, number> = { k: 1000, m: 1_000_000 };

/**
 * Tokens from an auto-compact setting: a number, "256000", "256k" or "1M"; 'off' for off,
 * `undefined` for absent or unreadable.
 */
export function parseAutocompact(value: unknown): number | 'off' | undefined {
  if (typeof value === 'number') return value > 0 ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const v = value.trim().toLowerCase();
  if (v === 'off' || v === 'false' || v === 'none') return 'off';
  const m = /^(\d+(?:\.\d+)?)\s*([km]?)$/.exec(v);
  if (!m) return undefined;
  const n = Number(m[1]) * (SCALE[m[2]!] ?? 1);
  return n > 0 ? Math.round(n) : undefined;
}
