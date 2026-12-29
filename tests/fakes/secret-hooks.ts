/** The hooks of a session's settings without the guard of `.env` (ADR 0037), which every persona session has. */
export function withoutSecretGuard(entries: unknown): unknown[] {
  return ((entries ?? []) as object[]).filter((entry) => !JSON.stringify(entry).includes('secret-guard'));
}
