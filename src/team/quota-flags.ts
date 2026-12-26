/**
 * The quota options of the command line (ADR 0013): `--quota`, `--quota-margins` and `--quota-resume`
 * of `rein team start`, and `--limit`, `--margins`, `--resume`, `--max-resumes`, `--max-wait-hours` and `--off`
 * of `rein team quota`, read into the one `QuotaChange` both apply.
 */
import { UsageError } from '../errors.js';
import { parseLimits, parseMargins, QuotaError, type QuotaChange } from '../shared/quota.js';

/** The text of each option as the person typed it; `margins` holds every `--margins` given. */
export interface QuotaFlags {
  limit?: string;
  margins: string[];
  resume?: string;
  maxResumes?: string;
  maxWaitHours?: string;
  off?: boolean;
  continue?: boolean;
}

function whole(text: string, flag: string): number {
  if (!/^\d{1,3}$/.test(text)) throw new UsageError(`${flag} is a whole number, not "${text}".`);
  return Number(text);
}

function resumeMode(text: string): 'auto' | 'manual' {
  if (text !== 'auto' && text !== 'manual') throw new UsageError(`--resume is auto or manual, not "${text}".`);
  return text;
}

/** Reads the text of the options into a change. Wrong text is a usage error that says what is wrong. */
export function quotaChange(flags: QuotaFlags, allowRemoval: boolean): QuotaChange {
  const change: QuotaChange = {};
  try {
    if (flags.limit !== undefined) change.limits = parseLimits(flags.limit, allowRemoval);
    for (const text of flags.margins) {
      const { window, margins } = parseMargins(text);
      if (window) change.windowMargins = { ...change.windowMargins, [window]: margins };
      else change.margins = margins;
    }
  } catch (err) {
    if (err instanceof QuotaError) throw new UsageError(err.message);
    throw err;
  }
  if (flags.resume !== undefined) change.resume = resumeMode(flags.resume);
  if (flags.maxResumes !== undefined) change.maxResumes = whole(flags.maxResumes, '--max-resumes');
  if (flags.maxWaitHours !== undefined) change.maxWaitHours = whole(flags.maxWaitHours, '--max-wait-hours');
  if (flags.off) change.off = true;
  if (flags.continue) change.continue = true;
  return change;
}
