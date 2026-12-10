import { UsageError } from '../../src/args.js';
import type { RunStore } from '../../src/team/ports.js';
import type { TeamRun } from '../../src/team/registry.js';

/** In-memory `RunStore`: records are copied in and out, as a file would be. */
export class FakeRunStore implements RunStore {
  readonly records = new Map<string, TeamRun>();
  /** Ids passed to `remove`, in order. */
  readonly removed: string[] = [];

  /** Test helper: puts a record as if a rein (of any version) had written it. */
  put(run: TeamRun): void {
    this.records.set(run.run, structuredClone(run));
  }

  claim(run: TeamRun): boolean {
    if (this.records.has(run.run)) return false;
    this.put(run);
    return true;
  }

  read(id: string): TeamRun {
    const run = this.records.get(id);
    if (!run) throw new UsageError(`No team run "${id}". See rein team list.`);
    return structuredClone(run);
  }

  update<T>(id: string, change: (run: TeamRun) => T): { run: TeamRun; result: T } {
    const run = this.read(id);
    const result = change(run);
    this.put(run);
    return { run, result };
  }

  remove(id: string): void {
    this.removed.push(id);
    this.records.delete(id);
  }

  list(): TeamRun[] {
    return [...this.records.values()].map((r) => structuredClone(r)).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
}
