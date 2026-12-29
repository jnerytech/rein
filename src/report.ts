/**
 * `rein report` and `rein log` (ADR 0035). The report is one text file in the current folder, made of the versions in use
 * and of the log's lines, each checked again against what rein writes: a session with a shell may have written anything.
 * Nothing is sent.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { release } from 'node:os';
import { join } from 'node:path';
import { claudeBin } from './claude-bin.js';
import { claudeVersion } from './claude-cli.js';
import { plain, readPlain, writeJsonAtomic, writeNewFile } from './fs-util.js';
import { ALL_BYTES, checkedLine, DAY_FILE, KEPT_DAYS, logOn, logsDir, startFields } from './log.js';
import { MENU_TEXTS, type MenuTexts } from './menu-texts.js';
import { programPath } from './program-path.js';
import { version } from './version.js';
import { readUserConfig, userConfigFile } from './worktrees-choice.js';

export const REPORT_DAYS = 3;

export interface ReportContext {
  cwd: string;
  env: NodeJS.ProcessEnv;
  texts: MenuTexts['log'];
  out(line: string): void;
  now?: Date;
}

/** The version number in what `name` prints, and nothing else of it. */
function versionOf(name: string, flag: string, env: NodeJS.ProcessEnv): string {
  const program = programPath(name, env);
  if (program === undefined) return 'not found';
  const run = spawnSync(program, [flag], { encoding: 'utf8', timeout: 5_000 });
  return /\d+\.\d+(\.\d+)?[a-z]?/.exec(run.stdout ?? '')?.[0] ?? 'unknown';
}

function header(context: ReportContext, now: Date): string[] {
  const { env } = context;
  const terminal = startFields([], env);
  return [
    'rein report',
    `made: ${now.toISOString().slice(0, 19)}Z`,
    `rein: ${version()}`,
    `claude code: ${claudeVersion(claudeBin(), 10_000) ?? 'unknown'}`,
    `node: ${process.versions.node}`,
    `git: ${versionOf('git', '--version', env)}`,
    `tmux: ${versionOf('tmux', '-V', env)}`,
    `system: ${process.platform} ${process.arch} ${/^[\d.]+/.exec(release())?.[0] ?? ''}`.trimEnd(),
    `terminal: ${String(terminal.term)}, ${String(terminal.cols ?? '?')}x${String(terminal.rows ?? '?')}, in tmux: ${terminal.tmux ? 'yes' : 'no'}`,
  ];
}

/** A name of the catalogue that is there: any other word in its place is dropped. */
function known(line: Record<string, unknown>): Record<string, unknown> {
  if (typeof line.text !== 'string') return line;
  const [group = '', entry = ''] = line.text.split('.');
  const texts = MENU_TEXTS.en as unknown as Record<string, object>;
  if (Object.hasOwn(texts, group) && Object.hasOwn(texts[group]!, entry)) return line;
  const { text: _unknown, ...rest } = line;
  return rest;
}

interface Read {
  lines: string[];
  kinds: Map<string, number>;
  dropped: number;
  days: string[];
}

/** The log's lines of the last `days` days, checked one by one. */
function readLog(env: NodeJS.ProcessEnv, days: number, now: Date): Read {
  const read: Read = { lines: [], kinds: new Map(), dropped: 0, days: [] };
  const oldest = new Date(now.getTime() - (days - 1) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const dir = logsDir(env);
  let names: string[];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return read;
  }
  for (const name of names) {
    const day = DAY_FILE.exec(name)?.[1];
    if (day === undefined || day < oldest) continue;
    let text: string;
    try {
      text = readPlain(join(dir, name), ALL_BYTES).toString('utf8');
    } catch {
      continue;
    }
    read.days.push(day);
    for (const raw of text.split('\n')) {
      if (!raw) continue;
      let line: Record<string, unknown> | undefined;
      try {
        line = checkedLine(JSON.parse(raw));
      } catch {
        line = undefined;
      }
      if (line === undefined) {
        read.dropped++;
        continue;
      }
      const e = String(line.e);
      read.kinds.set(e, (read.kinds.get(e) ?? 0) + 1);
      read.lines.push(JSON.stringify(known(line)));
    }
  }
  return read;
}

/** Writes the report of the last `days` days in the current folder, never over a file, and says what is in it. */
export function runReport(days: number, context: ReportContext): void {
  const { texts, out, env } = context;
  const now = context.now ?? new Date();
  const log = readLog(env, Math.min(Math.max(days, 1), KEPT_DAYS), now);
  const file = join(context.cwd, `rein-report-${now.toISOString().slice(0, 19).replaceAll(/[-:]/g, '').replace('T', '-')}.txt`);
  const body = [...header(context, now), `log: ${logOn(env) ? 'on' : 'off'}`, `lines left out: ${log.dropped}`, '', ...log.lines, ''].join('\n');
  writeNewFile(file, body, 0o600);
  const kinds = [...log.kinds].map(([kind, count]) => `${kind} ${count}`).join(', ');
  out(texts.written);
  out(`  ${plain(file)}`);
  if (log.days.length) out(texts.days(log.days.join(', ')));
  out(texts.lines(log.lines.length, kinds));
  if (log.dropped) out(texts.dropped(log.dropped));
  out(texts.holds);
  out(texts.read);
  out(texts.public);
}

/** `rein log`, `rein log on` and `rein log off`: the choice is kept in rein's `config.json`, for every project. */
export function runLog(word: 'on' | 'off' | 'status', context: ReportContext): void {
  const { texts, out, env } = context;
  if (word !== 'status') {
    const old = readUserConfig(env);
    writeJsonAtomic(userConfigFile(env), { ...old, log: word === 'on' });
  }
  if (env.REIN_LOG === '0') out(texts.offByVariable);
  else if (!logOn(env)) out(texts.off);
  else {
    out(texts.on(plain(logsDir(env))));
    out(texts.holds);
    out(texts.kept(KEPT_DAYS, ALL_BYTES / (1024 * 1024)));
  }
}
