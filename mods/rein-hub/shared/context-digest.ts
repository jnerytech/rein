// Generated from src/shared by npm run sync:hub. Do not edit.
// Pure: copied into the hub plugin (ADR 0001). Which project context a session started with, so
// `rein team status` and the hub can tell when its files have changed since (ADR 0003, section 4).

/** A bigger file is no context (ADR 0003, section 5). */
export const MAX_CONTEXT_FILE_BYTES = 64 * 1024;

/** The `context` field of a session record. */
export interface SessionContext {
  /** Every file the session could take context from, in reading order, those not there yet included. */
  files: string[];
  /** `contextDigest` of the ones it did. */
  digest: string;
}

/** What a context file with this content gives a session: the text trimmed, or nothing. */
export function contextText(content: string): string | undefined {
  const text = content.trim();
  // No argument can carry a NUL byte.
  return text && !text.includes('\0') ? text : undefined;
}

/** A fingerprint of the files a session takes, by path and text: FNV-1a, enough to notice a change. */
export function contextDigest(files: readonly { path: string; text: string }[]): string {
  let hash = 0x811c9dc5;
  for (const { path, text } of files) {
    // Neither a path nor a context text has a NUL, so no two lists read the same.
    const part = `${path}\0${text}\0`;
    for (let i = 0; i < part.length; i++) hash = Math.imul(hash ^ part.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
