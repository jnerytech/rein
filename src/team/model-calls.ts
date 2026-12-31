/**
 * The model-call limit of a turn, in a team (ADR 0014): the hook in every session's `--settings`, the limits file the
 * hook reads, `rein team calls` to see and change the limit (the one function that writes `options.modelCalls`, where
 * a Claude Code session, or a command with no terminal, is refused when it would loosen the limit), the lines of
 * `rein team status`, and the lead's process, which copies who went over the stop into the record and says so once in its pane.
 */
import { recordedTexts, recordedLang } from '../menu-language.js';
import { turnsDir } from '../run-paths.js';
import { lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { byCode } from '../by-code.js';
import { RefusedError } from '../errors.js';
import { insideSession } from '../connection.js';
import { replaceFile, safeRead, writeNewFile } from '../fs-util.js';
import { normalizeLang } from '../lang.js';
import type { Words } from '../message.js';
import {
  cleanOver,
  limitsOf,
  parseModelCalls,
  ModelCallsError,
  modelCallsLoosening,
  type ModelCallsLimits,
  type ModelCallsOver,
} from '../shared/model-calls.js';
import { COUNTER_PREFIX, LIMITS_FILE, readCounter } from '../hooks/model-calls-guard.js';
import { denyRules, scriptHook } from '../claude-settings.js';
import type { TeamPorts } from './ports.js';
import { displayInPane, paneOf } from './quota-watch.js';
import type { TeamRun } from './registry.js';
import { usage } from '../say.js';

export { turnsDir } from '../run-paths.js';

/** The limits the run's record means: the defaults when it says nothing, `undefined` for off. */
export const modelCallsOf = (run: TeamRun): ModelCallsLimits | undefined => limitsOf(run.options.modelCalls);

/**
 * Makes the limits file say what `limits` say. Written by `rename`, only when it differs and only into a real folder:
 * the hook reads it at every batch (and uses the defaults while the file is missing). A failure leaves the old file, which the hook still reads.
 */
export function writeLimits(run: string, env: NodeJS.ProcessEnv, limits: ModelCallsLimits | undefined): void {
  const dir = turnsDir(run, env);
  const want = JSON.stringify(limits ?? { off: true });
  const tmp = join(dir, `.${LIMITS_FILE}.${process.pid}.tmp`);
  try {
    const read = safeRead(join(dir, LIMITS_FILE));
    if ('text' in read && read.text === want) return;
    const folder = lstatSync(dir, { throwIfNoEntry: false });
    if (folder === undefined) mkdirSync(dir, { recursive: true, mode: 0o700 });
    else if (!folder.isDirectory()) return;
    rmSync(tmp, { force: true });
    writeNewFile(tmp, want, 0o600);
    replaceFile(tmp, join(dir, LIMITS_FILE));
  } catch {
    // The hook goes on with the file it has, or with the defaults.
    try {
      rmSync(tmp, { force: true });
    } catch {
      // Not a file of rein's; nothing to clean.
    }
  }
}

/**
 * The `--settings` piece that makes a session count its model calls: the hook, with its paths on the command line, and
 * deny rules on the files no session may write (the counters and the limits). A member is also denied `rein team calls`.
 * Every session gets the hook, with or without a limit: the limits file (see `writeLimits`) says `off`, so a limit turned on
 * later reaches sessions that are already open. Nothing is written here: building a command line writes no file.
 */
export function modelCallsSettings(run: TeamRun, member: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): object {
  const dir = turnsDir(run.run, env);
  const script = fileURLToPath(new URL('../hooks/model-calls-guard.js', import.meta.url));
  const commands = ['Bash(rein team calls*)', 'PowerShell(rein team calls*)'];
  return {
    hooks: { PostToolBatch: [{ hooks: [scriptHook([script, dir, member], { platform })] }] },
    permissions: { deny: [...denyRules('Edit', dir, '/**'), ...(member === 'lead' ? [] : commands)] },
  };
}

/** The limit the record should hold after `text`; throws, with nothing written, when the change is not to be made. */
function changedModelCalls(current: TeamRun, text: string, confined: boolean): NonNullable<TeamRun['options']['modelCalls']> {
  const before = modelCallsOf(current);
  let next;
  try {
    next = parseModelCalls(text, before);
  } catch (err) {
    if (err instanceof ModelCallsError) throw usage((t) => err.said(t.problems.modelCalls));
    throw err;
  }
  const kind = modelCallsLoosening(before, limitsOf(next));
  const t = recordedTexts(current.options).modelCalls;
  if (kind !== undefined && confined) throw new RefusedError(t.refused(t.loosens[kind]));
  return next;
}

/**
 * Writes `options.modelCalls` of a running team, under the run's lock. A change that loosens the limit (a higher number, or off) is refused inside
 * a Claude Code session and with no terminal to answer in; one that keeps or tightens it works anywhere.
 */
export function setModelCalls(run: TeamRun, text: string, ports: TeamPorts): TeamRun {
  const t = recordedTexts(run.options).modelCalls;
  const confined = insideSession(ports.env) || ports.ask === undefined;
  // Said before the lock too: a session that cannot write the record must hear why, not that it cannot write.
  if (confined) changedModelCalls(run, text, confined);
  const { run: latest } = ports.runs.update(run.run, (current) => {
    const next = changedModelCalls(current, text, confined);
    current.options.modelCalls = next;
    writeLimits(run.run, ports.env, limitsOf(next));
  });
  ports.out.show({ mark: 'done', title: t.changed(run.run), text: [t.counts] });
  return latest;
}

/** The sessions whose counter says they passed the stop, from the counters in the run's folder. Files that are not counters are ignored. */
export function overNow(run: TeamRun, env: NodeJS.ProcessEnv): ModelCallsOver {
  const dir = turnsDir(run.run, env);
  const out: ModelCallsOver = {};
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const file of names.toSorted(byCode)) {
    if (!file.startsWith(COUNTER_PREFIX) || !file.endsWith('.json')) continue;
    const name = file.slice(COUNTER_PREFIX.length, -'.json'.length);
    const counter = readCounter(dir, name);
    if (counter?.over !== undefined || counter?.paused) Object.assign(out, cleanOver({ [name]: { at: counter.over ?? 0, ...(counter.paused ? { paused: true } : {}) } }));
  }
  return out;
}

/** What `rein team status` and `rein team calls` say: the limit, and each session that passed the stop. */
export function modelCallsText(run: TeamRun, ports: Pick<TeamPorts, 'env'>): Words[] {
  const t = recordedTexts(run.options).modelCalls;
  const limits = modelCallsOf(run);
  const lines: Words[] = [limits ? { shown: t.limitShown(limits.warn, limits.stop), piped: t.limitLine(limits.warn, limits.stop) } : { shown: t.limitOffShown, piped: t.limitOff }];
  for (const [name, entry] of Object.entries(overNow(run, ports.env))) lines.push(t.overLine(name, new Date(entry.at).toLocaleTimeString(normalizeLang(recordedLang(run.options))), entry.paused === true));
  return lines;
}

/** `rein team calls` without a limit. */
export function showModelCalls(run: TeamRun, ports: TeamPorts): void {
  const [title = '', ...text] = modelCallsText(run, ports);
  const t = recordedTexts(run.options).modelCalls;
  ports.out.show({ title, text, next: [{ say: t.howToChange, commands: [`rein team calls ${run.run} --max-model-calls warn=80,stop=150`] }] });
}

/** Calls `say` for each stop and pause that `told` does not have yet, and notes it there. */
function forNewPasses(now: ReturnType<typeof overNow>, told: Set<string>, say: (name: string, kind: 'over' | 'paused') => void): void {
  for (const [name, entry] of Object.entries(now)) {
    for (const kind of ['over', 'paused'] as const) {
      if (kind === 'over' ? entry.at === 0 : entry.paused !== true) continue;
      // A pause is told once while it lasts, whatever the stop that began it; a stop, once per stop.
      const key = kind === 'paused' ? `${name}:paused` : `${name}:over:${entry.at}`;
      if (told.has(key)) continue;
      told.add(key);
      say(name, kind);
    }
  }
}

/**
 * The lead's tick: copies who passed the stop into the record (for the hub) when that changed, and says once per
 * pass, in the lead's own pane, which member did, and when a member was paused (the person must look). The first tick only learns
 * what is already there. A member's process does nothing here.
 */
export function modelCallsWatcher(runId: string, who: string, ports: TeamPorts, display: (pane: { socket: string; pane: string }, text: string) => void = displayInPane): (() => void) | undefined {
  if (who !== 'lead') return undefined;
  const told = new Set<string>();
  let first = true;
  return () => {
    try {
      const run = ports.runs.read(runId);
      const now = overNow(run, ports.env);
      const t = recordedTexts(run.options).modelCalls.notice;
      const pane = paneOf(ports.env);
      const limits = modelCallsOf(run);
      // The limits file is the lead's to keep: members read it at every batch.
      writeLimits(runId, ports.env, limits);
      forNewPasses(now, told, (name, kind) => {
        if (first || !pane || !limits) return;
        // The lead's own overflow is for the person, who is in that pane; a member's is for the lead too.
        const over = name === 'lead' ? t.leadOver(limits.stop) : t.memberOver(name, limits.stop);
        display(pane, kind === 'paused' ? t.paused(name) : over);
      });
      first = false;
      for (const key of told) if (key.endsWith(':paused') && !now[key.slice(0, -':paused'.length)]?.paused) told.delete(key);
      const recorded = JSON.stringify(cleanOver(run.modelCallsOver));
      if (recorded !== JSON.stringify(now)) {
        ports.runs.update(runId, (current) => {
          if (Object.keys(now).length > 0) current.modelCallsOver = now;
          else delete current.modelCallsOver;
        });
      }
    } catch {
      // A tick that fails says nothing: the next one reads again.
    }
  };
}
