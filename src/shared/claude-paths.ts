// Pure helpers for the files Claude Code writes. No Node imports: this folder is copied into the hub
// plugin (ADR 0001), so everything here must run anywhere.

/** Claude Code stores a project's transcripts under its cwd with every non-alphanumeric char turned into `-`. */
export function encodeProjectDir(cwd: string): string {
  return cwd.replaceAll(/[^a-zA-Z0-9]/g, '-');
}

/**
 * Start time of a process in clock ticks since boot: field 22 of its `stat` file. The command name
 * in field 2 may hold spaces and parentheses, so fields are counted after its last `)`.
 */
export function parseProcStart(stat: string): string | undefined {
  const close = stat.lastIndexOf(')');
  if (close === -1) return undefined;
  return stat.slice(close + 2).split(' ')[19];
}

/**
 * Whether `/proc/<pid>/stat` says the process is stopped by a signal (state `T`: `kill -STOP`, Ctrl+Z): it runs nothing
 * until it gets `SIGCONT`. A process that only waits, a debugger's stop (`t`) included, is not one.
 */
export function isStoppedStat(stat: string): boolean {
  const close = stat.lastIndexOf(')');
  return close !== -1 && stat.slice(close + 2).startsWith('T ');
}

/** Every `custom-title` of a transcript, in order. Partial or foreign lines are skipped. */
export function customTitles(jsonlText: string): string[] {
  const titles: string[] = [];
  for (const line of jsonlText.split('\n')) {
    if (!line.includes('"custom-title"')) continue;
    try {
      const entry = JSON.parse(line) as { type?: unknown; customTitle?: unknown };
      if (entry.type === 'custom-title' && typeof entry.customTitle === 'string') titles.push(entry.customTitle);
    } catch {
      // Partial line; ignore.
    }
  }
  return titles;
}

/** The name of a transcript: its last `custom-title` (a later /rename wins), if any. */
export function lastCustomTitle(jsonlText: string): string | undefined {
  return customTitles(jsonlText).at(-1);
}
