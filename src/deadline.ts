/**
 * How long the programs rein asks may still take while it answers a query of `rein mcp` (ADR 0020): a named pipe in a
 * repository, or a tmux server that is stopped, must not hold the server for ever. Outside a query there is no limit.
 */
let end: number | undefined;
let cut = false;

/** From now on, what was started with `timeLeft` ends `ms` from now; without `ms`, no limit. */
export function answerWithin(ms?: number): void {
  end = ms === undefined ? undefined : Date.now() + ms;
  cut = false;
}

/** The `timeout` of a program started now, at least 1 ms; undefined without a limit. */
export function timeLeft(): number | undefined {
  return end === undefined ? undefined : Math.max(1, end - Date.now());
}

/** Told how each program ended. The clock alone does not do: a timer may end one a millisecond before its time. */
export function ended(error: unknown): void {
  if (end !== undefined && (error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') cut = true;
}

/** Whether what the query asked of git or tmux is missing an answer, or would be. */
export const isOutOfTime = (): boolean => cut || (end !== undefined && Date.now() >= end);
