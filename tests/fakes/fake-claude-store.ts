import type { ClaudeStore, LiveSession, SavedSession } from '../../src/claude-store.js';

/** In-memory `ClaudeStore`: open sessions by name, saved transcripts by folder, trusted folders. */
export class FakeClaudeStore implements ClaudeStore {
  /** Open sessions: name → status (`idle`, `busy`…). */
  readonly live = new Map<string, string>();
  readonly saved: (SavedSession & { cwd: string })[] = [];
  /** Folders whose trust prompt was not accepted; any other counts as trusted. */
  readonly untrusted = new Set<string>();

  /** Test helper: a transcript named `name` in `cwd`, last changed at `updatedAt`. */
  save(cwd: string, name: string, id: string, updatedAt: Date): void {
    this.saved.push({ cwd, name, id, updatedAt });
  }

  liveSessions(): LiveSession[] {
    return [...this.live].map(([name, status], i) => ({ id: `live-${i}`, name, status, pid: 1000 + i, cwd: '/' }));
  }

  savedSessions(cwd: string): SavedSession[] {
    return this.saved
      .filter((s) => s.cwd === cwd)
      .map(({ id, name, updatedAt }) => ({ id, name, updatedAt }))
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  findSaved(cwd: string, name: string, since?: Date): SavedSession | undefined {
    if (this.live.has(name)) return undefined;
    return this.savedSessions(cwd).find((s) => s.name === name && (!since || s.updatedAt >= since));
  }

  liveState(name: string): string | undefined {
    return this.live.get(name);
  }

  liveStates(): Map<string, string> {
    return new Map(this.live);
  }

  isTrusted(cwd: string): boolean {
    return !this.untrusted.has(cwd);
  }
}
