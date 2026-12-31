/**
 * A team's quota limit, first delivery (ADR 0013): the meter in each session's `--settings`, the notes at
 * the start, `rein team quota` to see and change the limit, and the one function that writes `options.quota`
 * of a running team. That function is where the rule lives that a Claude Code session, or a command with
 * no terminal to answer in, cannot loosen a limit: the menu and a saved team file reach the record through
 * it too, so none of them goes around the rule.
 */
import { recordedTexts, recordedLang } from '../menu-language.js';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isAbsolute, join } from 'node:path';
import { RefusedError, UsageError } from '../errors.js';
import { insideSession } from '../connection.js';
import { safeRead, writeJsonAtomic } from '../fs-util.js';
import { matchLang, normalizeLang } from '../lang.js';
import { reinStateDir } from '../locations.js';
import { textsFor, type MenuTexts } from '../menu-texts.js';
import type { Row, Words } from '../message.js';
import { pathFolders } from '../program-path.js';
import { accountLabel, sessionAccount, sessionCostKnown } from '../shared/run-record.js';
import {
  applyQuotaChange,
  cleanState,
  DEFAULT_MAX_RESUMES,
  DEFAULT_MAX_WAIT_HOURS,
  DEFAULT_RESUME,
  dollars,
  isHeld,
  levelFor,
  levelRank,
  notWokenNow,
  loosening,
  marginsFor,
  normalizeQuota,
  QUOTA_WINDOWS,
  quotaLevel,
  type Sum,
  QuotaError,
  refuseIdleMargins,
  sumSpend,
  thresholds,
  usdOf,
  usdSteps,
  type QuotaChange,
  type QuotaOptions,
  type QuotaState,
} from '../shared/quota.js';
import { denyRules, scriptHook, shWord } from '../claude-settings.js';
import type { TeamPorts } from './ports.js';
import { amountStopped, checkpointsDir, flagFile, quotaDir, readCheckpoint, readMeters, readSpendFiles, showsAmount, sumOf, uncountedOf, writeFlag } from './quota-files.js';
import { latestReset, resumeVerdict } from './quota-verdict.js';
import { GUARD_ENV } from '../hooks/quota-guard.js';
import { activeMembers, refuseOlder, type TeamRun } from './registry.js';
import { refused, usage } from '../say.js';

/** How often a session's status line runs while the session is idle, in seconds. */
const REFRESH_SECONDS = 30;

/** The run's quota options when they are usable; undefined for none, or for a record that holds nonsense. */
export function quotaOf(run: TeamRun): QuotaOptions | undefined {
  if (run.options.quota === undefined) return undefined;
  try {
    return normalizeQuota(run.options.quota);
  } catch {
    return undefined;
  }
}

/** There once a quota limit was set on this machine, for any team: the start then no longer says how to set one. */
const limitSetFile = (env: NodeJS.ProcessEnv): string => join(reinStateDir(env), 'quota-limit-set.json');

/** Keeps that a limit was set. Nothing stops over it: at worst, the start says once more how to set one. */
export function rememberLimit(ports: Pick<TeamPorts, 'env' | 'now'>): void {
  const file = limitSetFile(ports.env);
  if (existsSync(file)) return;
  try {
    writeJsonAtomic(file, { at: ports.now().toISOString() });
  } catch {
    // Said again at the next start.
  }
}

/**
 * How to set a limit, for a new team with none set, by what its lead spends: a share of a claude.ai plan, or the dollars of an
 * Anthropic API key. Undefined once a limit was ever set here, and for any other account: a gateway or a cloud provider has no
 * plan to measure and may have other prices, and a profile or a token does not say what it is paid by.
 */
export function limitHint(run: TeamRun, env: NodeJS.ProcessEnv): { say: string; commands: string[] } | undefined {
  if (run.options.quota !== undefined || existsSync(limitSetFile(env))) return undefined;
  const words = recordedTexts(run.options).quota;
  const account = sessionAccount(run, run.options.gateway);
  if (account === 'claude.ai') return { say: words.howToLimit, commands: ['rein team quota --limit 5h=80'] };
  return account === accountLabel({ host: '', source: 'apiKeyHelper' }) ? { say: words.howToLimitUsd, commands: ['rein team quota --limit usd=20'] } : undefined;
}

/** Where the meter keeps its calibration samples: in rein's state folder, numbers only. */
export function samplesFile(env: NodeJS.ProcessEnv): string {
  return join(reinStateDir(env), 'quota-samples.jsonl');
}

/**
 * A status line has no form without a shell, so on Windows this one reads the same in Git Bash and in PowerShell:
 * `node` with no path (PowerShell would only print a quoted one), every other word in single quotes, which both take
 * as it is, and none empty, because Windows PowerShell 5.1 drops an empty word. A quote ends a word in one of them,
 * PowerShell takes the typographic ones too, and no line is written for such a path: the team does not run unmetered.
 */
function windowsLine(words: readonly string[], lang: string): string {
  const bad = words.find((word) => /['\u2018-\u201b\p{Cc}]/u.test(word));
  if (bad !== undefined) {
    const shown = bad.replaceAll(/\p{Cc}/gu, (char) => String.raw`\x${char.codePointAt(0)!.toString(16).padStart(2, '0')}`);
    throw new UsageError(textsFor(lang).quota.unquotable(shown));
  }
  return ['node', ...words.map((word) => `'${word || '-'}'`)].join(' ');
}

/**
 * The line to say when, on Windows, `PATH` has no `node`: the meter's status line names it with no path (`windowsLine`),
 * so nothing would be measured and the limit never reached. Undefined elsewhere, and without a limit.
 */
export function nodeMissing(run: TeamRun, ports: Pick<TeamPorts, 'env' | 'platform'>): string | undefined {
  if ((ports.platform ?? process.platform) !== 'win32' || !quotaOf(run)) return undefined;
  // `isAbsolute` of this system, not only a Windows path: the tests pass the platform in.
  const hasNode = pathFolders(ports.env, isAbsolute).some((folder) => existsSync(join(folder, 'node.exe')));
  return hasNode ? undefined : recordedTexts(run.options).quota.noNode;
}

/**
 * The `--settings` that make a session measure the quota: its status line is the meter, run every
 * `REFRESH_SECONDS` seconds. The command line has absolute paths and the limits, no environment variable
 * and nothing of the account. Undefined without a limit: a team without one gets no status line, no file and no setting.
 */
export function meterSettings(run: TeamRun, member: string, ports: Pick<TeamPorts, 'env' | 'platform'>): object | undefined {
  const quota = quotaOf(run);
  if (!quota) return undefined;
  const script = fileURLToPath(new URL('../hooks/quota-meter.js', import.meta.url));
  const limits = QUOTA_WINDOWS.filter((window) => quota.limits[window] !== undefined).map((window) => `${window}=${quota.limits[window]}`);
  const platform = ports.platform ?? process.platform;
  const words = [script, quotaDir(run.run, ports.env), member, limits.join(','), run.options.profile?.dir ?? '', samplesFile(ports.env)];
  // Only a team with a ceiling in dollars keeps what its sessions cost.
  if (quota.usd !== undefined) {
    const { gateway } = (member === 'lead' ? run.lead : run.members.find((one) => one.name === member)) ?? {};
    words.push(sessionCostKnown(run, gateway) ? 'usd' : 'unpriced');
  }
  // Last, and only for Portuguese: the line is in English without it.
  if (matchLang(run.options.lang, ['en', 'pt-BR']) === 'pt-BR') words.push(...(quota.usd === undefined ? [''] : []), 'pt-BR');
  const command = platform === 'win32' ? windowsLine(words, run.options.lang) : [process.execPath, ...words].map(shWord).join(' ');
  return { statusLine: { type: 'command', command, refreshInterval: REFRESH_SECONDS }, ...guardSettings(run, member, ports.env, platform, quota.usd !== undefined) };
}

/**
 * What keeps a session inside the stop level (ADR 0013, decision 5): the `PostToolBatch` hook that reads the flag file,
 * with its paths on the command line and in `env` (where a project's own settings cannot change them), and deny rules on
 * the files no session may write: the flag, the meter files, the spend files of a team with a ceiling in dollars and the
 * watchers' and hook's folders, one by one. The checkpoint folder stays writable. A member is also denied `rein team
 * quota`, and suggests no next prompt.
 */
function guardSettings(run: TeamRun, member: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform, spend: boolean): object {
  const script = fileURLToPath(new URL('../hooks/quota-guard.js', import.meta.url));
  const dir = quotaDir(run.run, env);
  const values = { flag: flagFile(run.run, env), member, checkpoint: join(checkpointsDir(run.run, env), `${member}.md`) };
  // The hook fails open, as the flag it reads does: it is no guard (which would stop a team for a missing file).
  const hook = scriptHook([script, values.flag, values.member, values.checkpoint], { platform });
  const commands = ['Bash(rein team quota*)', 'PowerShell(rein team quota*)'];
  const files = ['/*.json', '/watch/**', '/seen/**', ...(spend ? ['/spend/**'] : [])];
  return {
    hooks: { PostToolBatch: [{ hooks: [hook] }] },
    env: { [GUARD_ENV.flag]: values.flag, [GUARD_ENV.member]: values.member, [GUARD_ENV.checkpoint]: values.checkpoint },
    ...(member === 'lead' ? {} : { promptSuggestionEnabled: false }),
    permissions: { deny: [...denyRules('Edit', values.flag), ...files.flatMap((below) => denyRules('Edit', dir, below)), ...(member === 'lead' ? [] : commands)] },
  };
}

/** Whether the project's own settings set a status line, which `--settings` replaces while the limit is on. */
export function projectHasStatusLine(cwd: string, repoOnly = false): boolean {
  // An isolated session reads no `settings.local.json` (ADR 0028).
  return (repoOnly ? ['settings.json'] : ['settings.json', 'settings.local.json']).some((name) => {
    const read = safeRead(join(cwd, '.claude', name), 256 * 1024);
    if (!('text' in read)) return false;
    try {
      return (JSON.parse(read.text.replace(/^\uFEFF/, '')) as { statusLine?: unknown } | null)?.statusLine !== undefined;
    } catch {
      return false;
    }
  });
}

const limitsText = (quota: QuotaOptions): string =>
  [...QUOTA_WINDOWS.filter((w) => quota.limits[w] !== undefined).map((w) => `${w} ${quota.limits[w]}%`), ...(quota.usd === undefined ? [] : [dollars(quota.usd)])].join(', ');

/** Whether every session of the team runs on a claude.ai plan, where nothing is paid by the token. */
const onPlanOnly = (run: TeamRun): boolean =>
  activeMembers(run).every((member) => member.program === undefined) &&
  [run.lead, ...activeMembers(run)].every((one) => sessionAccount(run, one.gateway ?? run.options.gateway) === 'claude.ai');

/**
 * What the start says before the sessions open, whether the limit came from the command line or from a
 * saved team's file (which a repository can hold): the limits that count, what a limit in dollars is, and that the
 * project's status line is off.
 */
export function quotaNotes(run: TeamRun): string[] {
  const quota = quotaOf(run);
  if (!quota) return [];
  const t = recordedTexts(run.options).quota;
  const targets = [...QUOTA_WINDOWS.filter((w) => quota.limits[w] !== undefined), ...(quota.usd === undefined ? [] : ['usd' as const])];
  const margins = targets.map((target) => marginsFor(quota, target).join(','));
  const money = onPlanOnly(run) ? t.usdOnPlan : t.usdEstimate;
  return [
    // Resuming is of a window that resets: money alone has none.
    t.limitLine(limitsText(quota), [...new Set(margins)].join(' / '), Object.keys(quota.limits).length ? (quota.resume ?? DEFAULT_RESUME) : ''),
    ...(quota.usd === undefined ? [] : [money]),
    ...(projectHasStatusLine(run.cwd, run.options.repoOnly) ? [t.projectStatusLine] : []),
  ];
}

/** What the team's sessions cost, for a quota with a ceiling; nothing is read without one. */
const spentNow = (run: TeamRun, quota: QuotaOptions, ports: Pick<TeamPorts, 'env' | 'now'>): Sum => {
  if (quota.usd === undefined) return { spent: 0 };
  const read = readSpendFiles(quotaDir(run.run, ports.env));
  return sumOf(read, stillSilent(run, read.files, ports));
};

/** Those the last look saw with no amount, or one that stopped, that have shown none since. */
const stillSilent = (run: TeamRun, files: ReturnType<typeof readSpendFiles>['files'], ports: Pick<TeamPorts, 'env' | 'now'>): string[] => {
  const active = new Set(['lead', ...activeMembers(run).map((member) => member.name)]);
  const dir = quotaDir(run.run, ports.env);
  // One whose amount stopped stays, removed or not: what it did not show is still missing.
  return (cleanState(run.quotaState)?.noAmount ?? []).filter((name) => (active.has(name) && !showsAmount(files, name)) || amountStopped(files, dir, name, ports.now().getTime()));
};

/** ` · count incomplete: a, b` while the sum does not have all of what the team spends; empty when it does. */
function incomplete(run: TeamRun, ports: Pick<TeamPorts, 'env' | 'now'>): string {
  const read = readSpendFiles(quotaDir(run.run, ports.env));
  const names = uncountedOf(run, read, stillSilent(run, read.files, ports)).map((one) => one.member);
  return names.length ? recordedTexts(run.options).quota.countIncomplete(names.join(', ')) : '';
}

/**
 * The state `--continue` leaves: from the stop level, every window must be below its checkpoint line (the new limits
 * count), and the held windows are cleared; from the checkpoint levels the team stays `checkpointed`. Either way
 * `wakeAt` makes each member's process wake its own session. A refusal names the window that is still too high.
 */
function continuedState(current: TeamRun, quota: QuotaOptions, ports: TeamPorts): QuotaState {
  const t = recordedTexts(current.options).quota;
  const held = cleanState(current.quotaState);
  if (!held || (held.level !== 'checkpoint' && held.level !== 'checkpointed' && held.level !== 'stopped')) throw new UsageError(t.continueNothing(current.run));
  const now = ports.now().getTime();
  if (held.level !== 'stopped') return { ...held, level: 'checkpointed', wakeAt: now };
  const fresh = quotaLevel(quota, readMeters(quotaDir(current.run, ports.env)).readings, now, undefined, {}, spentNow(current, quota, ports));
  // Money first: it has no reset to wait for.
  const money = fresh.windows.usd;
  if (money?.pct !== undefined && money.pct >= thresholds(money.limit, money.margins)[1]) {
    const [spent, ceiling, line] = [money.spent ?? 0, money.ceiling, usdSteps(money.ceiling, money.margins)[1]].map(dollars) as [string, string, string];
    throw usage((words) => words.quota.continueAboveUsd(spent, ceiling, line));
  }
  for (const window of QUOTA_WINDOWS) {
    const seen = fresh.windows[window];
    if (seen?.pct === undefined) continue;
    const line = thresholds(seen.limit, seen.margins)[1];
    if (seen.pct >= line) throw new UsageError(t.continueAbove(window, Math.round(seen.pct), line));
  }
  return { ...fresh, since: now, wakeAt: now, ...(held.pane ? { pane: held.pane } : {}), ...(held.toldPartial ? { toldPartial: held.toldPartial } : {}) };
}

/** Refuses a new ceiling in dollars that what the team has spent is already at: it would stop the team at once. */
function refuseSpent(current: TeamRun, change: QuotaChange, next: QuotaOptions | undefined, ports: Pick<TeamPorts, 'env' | 'now'>): void {
  if (change.limits?.usd === undefined || next?.usd === undefined || next.usd === usdOf(current.options.quota)) return;
  const { spent } = spentNow(current, next, ports);
  const margins = marginsFor(next, 'usd');
  if (levelFor(Math.min(100, (spent / next.usd) * 100), 100, margins) !== 'stopped') return;
  const ceiling = next.usd;
  throw usage((t) => t.quota.usdAlreadySpent(dollars(spent), dollars(ceiling), dollars(usdSteps(ceiling, margins)[2])));
}

/**
 * What the answer to a change of a held team says of what comes next: that the members go on, when nothing holds it
 * under the new limits, or that a new ceiling in dollars still leaves it held. Nothing for a team the user stopped.
 */
function whatComes(current: TeamRun, change: QuotaChange, next: QuotaOptions | undefined, ports: Pick<TeamPorts, 'env' | 'now'>): string | undefined {
  const held = cleanState(current.quotaState);
  const moves = change.limits ?? change.margins ?? change.windowMargins;
  if (!moves || change.continue || current.stoppedAt || !held || !isHeld(held.level)) return undefined;
  const t = recordedTexts(current.options).quota;
  if (!next) return t.goOn;
  const after = quotaLevel(next, readMeters(quotaDir(current.run, ports.env)).readings, ports.now().getTime(), held, {}, spentNow(current, next, ports));
  if (!isHeld(after.level)) return t.goOn;
  const money = after.windows.usd;
  return change.limits?.usd !== undefined && money && isHeld(money.level) ? t.usdStillHeld(dollars(money.spent ?? 0), dollars(money.ceiling)) : undefined;
}

/**
 * Writes `options.quota` of a running team, under the run's lock. A change that loosens the limit is
 * refused inside a Claude Code session and with no terminal to answer in; a change that keeps or tightens
 * it works anywhere. The old value is read under the lock, so two commands at once cannot go around the check.
 */
export function setQuota(run: TeamRun, change: QuotaChange, ports: TeamPorts): TeamRun {
  refuseOlder(run);
  const t = recordedTexts(run.options).quota;
  const confined = insideSession(ports.env) || ports.ask === undefined;
  let measured = false;
  let continued = false;
  let comes: string | undefined;
  // Said before the lock too: a session that cannot write the record must hear why, not that it cannot write.
  if (confined) changedQuota(run, change, confined);
  const { run: latest } = ports.runs.update(run.run, (current) => {
    const before = current.options.quota;
    const next = changedQuota(current, change, confined);
    refuseSpent(current, change, next, ports);
    comes = whatComes(current, change, next, ports);
    // A limit whose status line cannot be written would stop every later resume: refused here, with nothing written.
    if (next) meterSettings({ ...current, options: { ...current.options, quota: next } }, 'lead', ports);
    // Under the lock, with the new limits: what `--continue` makes of the state, or why it cannot.
    const resumed = next && change.continue ? continuedState(current, next, ports) : undefined;
    if (next === undefined) removeQuota(current, ports);
    else current.options.quota = next;
    if (resumed) {
      // The flag too, now: a woken member must not meet the old level at its first tool batch.
      writeFlag(run.run, ports.env, resumed, cleanState(current.quotaState));
      current.quotaState = resumed;
      continued = true;
    }
    // The user acted (`--continue`, a new limit or margins, `--resume`): the automatic resumes are counted from zero again.
    const acted = change.continue || change.limits || change.margins || change.windowMargins || change.resume !== undefined;
    // Only a person at a terminal does this: from a session, a change that keeps the limit would undo the brake.
    if (acted && !confined && current.quotaState) {
      const { resumes: _count, blocked: _why, ...rest } = current.quotaState;
      current.quotaState = rest;
    }
    // What a session costs is kept from its start on, as its windows are.
    measured = next !== undefined && (before === undefined || (next.usd !== undefined && usdOf(before) === undefined));
  });
  const quota = quotaOf(latest);
  if (quota) rememberLimit(ports);
  const said = [...(continued ? [t.continued(run.run)] : []), ...(!continued || Object.keys(change).length > 1 ? [quota ? t.changed(run.run) : t.off(run.run)] : []), ...(comes ? [comes] : [])];
  ports.out.show({
    mark: 'done',
    title: said[0]!,
    text: said.slice(1),
    next: measured ? [{ say: t.restart, commands: [`rein team refresh --all --run ${run.run}`] }, { say: t.restartLead, commands: [`rein team resume ${run.run}`] }] : [],
  });
  return latest;
}

/** The limit the record should hold after `change`; throws, with nothing written, when the change is not to be made. */
function changedQuota(current: TeamRun, change: QuotaChange, confined: boolean): QuotaOptions | undefined {
  const t = recordedTexts(current.options).quota;
  const before = current.options.quota;
  const prior = before === undefined ? undefined : quotaOf(current);
  let next: QuotaOptions | undefined;
  try {
    next = applyQuotaChange(prior, change);
    if (next) refuseIdleMargins(change.windowMargins, next);
  } catch (err) {
    if (err instanceof QuotaError) throw usage((t) => err.said(t.problems.quota));
    throw err;
  }
  if (before === undefined && next === undefined && !change.off) throw usage((t) => t.commandErrors.noQuotaLimit(current.run));
  // A record that holds nonsense cannot be compared: from a session, it is not changed either.
  const compared = prior === undefined ? 'off' : loosening(prior, next);
  const kind = before === undefined ? undefined : compared;
  if (kind !== undefined && confined) throw new RefusedError(t.refused(t.loosens[kind]));
  // A held level stays only under the limit and margins it was reached under: a change of either, a tighter one too,
  // lets the next look drop it and wake the team (ADR 0013, decision 7).
  const moves = change.limits ?? change.margins ?? change.windowMargins;
  if (moves && confined && isHeld(cleanState(current.quotaState)?.level ?? 'ok')) throw refused((t) => t.quota.refusedHeld);
  if (change.continue && confined) throw new RefusedError(t.refused(t.loosens.continue));
  return next;
}

/**
 * Off frees a held team like `--continue`: the flag says `ok` now, and the members are woken. Without it
 * the hook would go on blocking every turn of a team that has no limit.
 */
function removeQuota(current: TeamRun, ports: TeamPorts): void {
  delete current.options.quota;
  const held = cleanState(current.quotaState);
  const now = ports.now().getTime();
  const free: QuotaState = { level: 'ok', windows: {}, since: now, ...(held && isHeld(held.level) ? { wakeAt: now } : {}), ...(held?.pane ? { pane: held.pane } : {}) };
  writeFlag(current.run, ports.env, free, held);
  current.quotaState = free;
}

/** What the readings and the record say together: the record's level when it is higher (it knows `checkpointed`). */
function shownState(run: TeamRun, quota: QuotaOptions, ports: Pick<TeamPorts, 'env' | 'now'>): QuotaState {
  const recorded = cleanState(run.quotaState);
  const state = quotaLevel(quota, readMeters(quotaDir(run.run, ports.env)).readings, ports.now().getTime(), recorded, {}, spentNow(run, quota, ports));
  return recorded && levelRank(recorded.level) > levelRank(state.level) ? { ...state, level: recorded.level } : state;
}

/**
 * Why a held team is still held: the condition a watcher recorded or, once its window has reset and none did, the
 * condition that fails now, else that no process resumed it. Nothing for a team the user stopped.
 */
function stillHeld(run: TeamRun, quota: QuotaOptions, now: number): string | undefined {
  const t = recordedTexts(run.options).quota;
  const recorded = cleanState(run.quotaState);
  if (recorded?.blocked) return t.blockedWhy[recorded.blocked];
  if (run.stoppedAt || !recorded || !isHeld(recorded.level)) return undefined;
  const reset = latestReset(recorded);
  if (reset === undefined || reset > now) return undefined;
  const verdict = resumeVerdict(recorded, quota, now);
  if (!verdict.go) return t.blockedWhy[verdict.reason];
  // The watchers look every 15 s: in the first minute after the reset, none is late.
  return now - reset < 60_000 ? undefined : t.notResumed(run.run, new Date(reset).toLocaleString(normalizeLang(recordedLang(run.options))));
}

const sentenceOf = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;

/** The level in words. With window limits and no reading of any, rein does not know that the team is within them. */
function levelWords(state: QuotaState, t: MenuTexts['quota']): string {
  return isUnmeasured(state) ? t.notMeasured : t.levels[state.level];
}

function isUnmeasured(state: QuotaState): boolean {
  const windows = QUOTA_WINDOWS.flatMap((w) => state.windows[w] ?? []);
  return state.level === 'ok' && windows.length > 0 && windows.every((seen) => seen.pct === undefined);
}

/** The quota limit in one sentence, for `rein team status`; a pipe gets `quota: 5h 62/80 · 7d 31/60 (warning)`. Undefined without a limit. */
export function quotaStatus(run: TeamRun, ports: Pick<TeamPorts, 'env' | 'now'>): Words | undefined {
  const quota = quotaOf(run);
  if (!quota) return undefined;
  const t = recordedTexts(run.options).quota;
  const state = shownState(run, quota, ports);
  const windows = QUOTA_WINDOWS.flatMap((w) => (state.windows[w] ? [{ w, ...state.windows[w] }] : []));
  const cells = windows.map(({ w, pct, limit }) => `${w} ${pct === undefined ? '–' : Math.round(pct)}/${limit}`);
  const said = windows.map(({ w, pct, limit }) => t.windowShown(w, pct === undefined ? undefined : Math.round(pct), limit));
  const money = state.windows.usd;
  // `+`: not all of what the team spends is in the sum.
  if (money) {
    const spent = `${dollars(money.spent ?? 0)}${money.partial ? '+' : ''}`;
    cells.push(`${spent}/${dollars(money.ceiling)}`);
    said.push(t.usdShown(spent, dollars(money.ceiling)));
  }
  const recorded = cleanState(run.quotaState);
  const more = [
    money ? incomplete(run, ports) : '',
    stillHeld(run, quota, ports.now().getTime()) ?? '',
    ...notWokenNow(recorded).map(([name, entry]) => t.notWokenLine(name, t.notWokenWhy[entry.reason], new Date(entry.at).toLocaleTimeString(normalizeLang(recordedLang(run.options))))),
  ].filter(Boolean);
  const level = levelWords(state, t);
  return {
    // With no reading, the windows say so themselves: a level would say it twice.
    shown: [t.statusShown(said.join(', '), isUnmeasured(state) ? undefined : level), ...more.map(sentenceOf)].join(' '),
    piped: [`quota: ${cells.join(' · ')} (${level})`, ...more].join(' · '),
  };
}

/** A row for each window, and one for the dollars: its share, its limit, its level and its reset. */
function quotaRows(run: TeamRun, state: QuotaState): Row[] {
  const t = recordedTexts(run.options).quota;
  const rows: Row[] = [];
  for (const window of QUOTA_WINDOWS) {
    const seen = state.windows[window];
    if (!seen) continue;
    const now = seen.pct === undefined ? t.noReading : t.used(Math.round(seen.pct * 10) / 10);
    const resets = seen.resetsAt === undefined ? [] : [t.resets(new Date(seen.resetsAt).toLocaleString(normalizeLang(recordedLang(run.options))))];
    // A window with no reading has no level to show: its second cell says why.
    const level = seen.pct === undefined && seen.level === 'ok' ? '' : t.levels[seen.level];
    rows.push({ cells: [window, now, t.limit(`${seen.limit}%`), ...(level || resets.length > 0 ? [level] : []), ...resets] });
  }
  const money = state.windows.usd;
  if (money) rows.push({ cells: [t.dollars, t.spent(`${dollars(money.spent ?? 0)}${money.partial ? '+' : ''}`), t.limit(dollars(money.ceiling)), t.levels[money.level]] });
  return rows;
}

/** At what share, or sum, of each limit the warning, the checkpoint and the stop come. */
function stepsText(run: TeamRun, state: QuotaState): string[] {
  const t = recordedTexts(run.options).quota;
  const percent = QUOTA_WINDOWS.flatMap((window) => {
    const seen = state.windows[window];
    if (!seen) return [];
    const [warn, checkpoint, stop] = thresholds(seen.limit, seen.margins).map((one) => `${one}%`) as [string, string, string];
    return [t.steps(window, warn, checkpoint, stop)];
  });
  const money = state.windows.usd;
  if (!money) return percent;
  const [warn, checkpoint, stop] = usdSteps(money.ceiling, money.margins).map(dollars) as [string, string, string];
  return [...percent, t.steps(t.dollars, warn, checkpoint, stop)];
}

type Unread = ReturnType<typeof readSpendFiles>['problems'];

const unreadText = (problems: Unread, t: MenuTexts['quota']): string[] => problems.map(({ file, why }) => t.ignored(file, t.unreadable[why === 'invalid' ? 'invalid' : why]));

/** Who is not all in the sum, one line each and why. */
function leftOutText(run: TeamRun, ports: TeamPorts): { text: string[]; problems: Unread } {
  const t = recordedTexts(run.options).quota;
  const { files, problems } = readSpendFiles(quotaDir(run.run, ports.env));
  const missing = incomplete(run, ports);
  const text = missing ? [sentenceOf(missing)] : [];
  // One with no amount after a turn is said so, whatever its file holds.
  const silent = new Set(stillSilent(run, files, ports));
  // One that showed an amount is here because it stopped.
  const noneFrom = (name: string): string => t.notCountedWhy[showsAmount(files, name) ? 'stale' : 'silent'];
  for (const name of silent) text.push(t.notCounted(name, noneFrom(name)));
  for (const { member, why } of sumSpend(files).left) if (why !== 'unknown' || !silent.has(member)) text.push(t.notCounted(member, t.notCountedWhy[why]));
  for (const { member, spend } of files) if (spend.full) text.push(t.notCounted(member, t.notCountedWhy.full));
  const kept = new Set([...files.map((one) => `${one.member}.json`), ...problems.map((one) => one.file)]);
  for (const name of ['lead', ...activeMembers(run).map((member) => member.name)]) {
    if (!kept.has(`${name}.json`) && !silent.has(name)) text.push(t.notCounted(name, t.notCountedWhy.none));
  }
  return { text, problems };
}

/** What the lead and each member wrote when the checkpoint level came: shown here, never given to a model. */
function checkpointsText(run: TeamRun, level: QuotaState['level'], ports: TeamPorts): string[] {
  if (level !== 'checkpoint' && level !== 'checkpointed' && level !== 'stopped') return [];
  const t = recordedTexts(run.options).quota;
  return ['lead', ...activeMembers(run).map((member) => member.name)].flatMap((name) => {
    const note = readCheckpoint(run.run, ports.env, name);
    return note ? [t.checkpointLine(name, note.text)] : [];
  });
}

/** `rein team quota <run>` without a change: each limit with its share, level and steps, what holds the team, and the files it ignored. */
export function showQuota(run: TeamRun, ports: TeamPorts): void {
  const lang = normalizeLang(recordedLang(run.options));
  const t = recordedTexts(run.options).quota;
  const quota = quotaOf(run);
  if (!quota) {
    ports.out.show({ title: t.noLimit(run.run), next: [{ say: t.setOne, commands: [`rein team quota ${run.run} --limit 5h=80`] }] });
    return;
  }
  const meters = readMeters(quotaDir(run.run, ports.env));
  const state = shownState(run, quota, ports);
  const recorded = cleanState(run.quotaState);
  const hasWindows = Object.keys(quota.limits).length > 0;
  const leftOut = state.windows.usd ? leftOutText(run, ports) : { text: [], problems: [] };
  const why = stillHeld(run, quota, ports.now().getTime());
  const maxResumes = quota.maxResumes ?? DEFAULT_MAX_RESUMES;
  const mode = quota.resume ?? DEFAULT_RESUME;
  // Money has no reset: only a higher limit frees a team it holds.
  const canContinue = isHeld(state.level) && !(state.windows.usd && isHeld(state.windows.usd.level));
  ports.out.show({
    title: t.header(run.run, levelWords(state, t)),
    rows: quotaRows(run, state),
    text: [
      ...stepsText(run, state),
      ...leftOut.text,
      ...(recorded?.since === undefined ? [] : [t.state(t.levels[state.level], new Date(recorded.since).toLocaleString(lang))]),
      ...checkpointsText(run, state.level, ports),
      ...(hasWindows ? [t.options(mode, maxResumes, quota.maxWaitHours ?? DEFAULT_MAX_WAIT_HOURS)] : []),
      ...(recorded && (recorded.resumes ?? 0) > 0 ? [t.resumesLine(recorded.resumes!, maxResumes)] : []),
      ...(why ? [t.heldBecause(why)] : []),
      ...notWokenNow(recorded).map(([name, entry]) => `${t.notWokenLine(name, t.notWokenWhy[entry.reason], new Date(entry.at).toLocaleString(lang))}.`),
      // With money alone there is no window to read.
      ...(hasWindows && !meters.readings.some((r) => r.fiveHour ?? r.sevenDay) ? [t.noReadings] : []),
    ],
    next: canContinue ? [{ say: t.toGoOn, commands: [`rein team quota ${run.run} --continue`] }] : [],
  });
  const wrong = [...(recorded?.tampered ? [t.tampered] : []), ...unreadText([...leftOut.problems, ...meters.problems], t)];
  if (wrong.length) ports.out.show({ mark: 'attention', title: t.filesWrong, text: wrong });
}
