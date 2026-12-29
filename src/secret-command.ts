/**
 * `rein secret` (ADR 0037): a session uses a password of the project's `.env` without seeing it. Alone it says whether
 * sessions are kept from the file; `on` and `off` change that; `list`, `add` and `run` work either way. What these
 * commands say holds names, never a value or its length.
 */
import { join } from 'node:path';
import { takeValue } from './args.js';
import { hooksBlock } from './claude-settings.js';
import { claudeConfigDir } from './claude-store.js';
import { insideSession } from './connection.js';
import { checkoutRoot } from './locations.js';
import type { MenuTexts } from './menu-texts.js';
import { badLine } from './say.js';
import { SECRET_WORD, secretParts } from './secret-env.js';
import { isReinName, readSecrets, SECRET_FILES, secretsByName, type FileEntry, type Secrets } from './secret-entries.js';
import { addSecret, refusal } from './secret-file.js';
import type { Hidden } from './secret-mask.js';
import { runHidden, startOf, type Ports } from './secret-run.js';
import { secretsOn, setSecrets } from './secret-switch.js';
import { showMessage } from './terminal.js';

/** Under this a value is in too much ordinary output to be hidden, when nothing names it; named, `LEAST_NAMED`. */
const LEAST = 8;
const LEAST_NAMED = 4;

const USAGE = {
  list: 'Usage: rein secret list',
  add: 'Usage: rein secret add <NAME> [--for "<why>"]',
  run: 'Usage: rein secret run <NAME>... -- <command>, or rein secret run --all -- <command>',
} as const;

export interface SecretContext {
  cwd: string;
  env: NodeJS.ProcessEnv;
  texts: MenuTexts;
  /** Whether a person types and reads: `off` takes one. */
  terminal?: boolean;
  ports?: Ports;
}

/** Whether sessions are kept from the files, and whether a setting of Claude Code leaves them without the guard. */
function state({ cwd, env, texts }: SecretContext): void {
  const t = texts.secret;
  const on = secretsOn(env);
  const block = on ? hooksBlock(claudeConfigDir(env), checkoutRoot(cwd)) : undefined;
  showMessage({
    title: on ? t.stateOn : t.stateOff,
    text: [on ? t.promise : '', t.nextStart, block ? t.hooksOff(block.kind, block.file) : ''],
    next: [{ say: on ? t.turnOff : t.turnOn, commands: [on ? 'rein secret off' : 'rein secret on'] }],
  });
}

/** `off` is a person's to say, at a terminal of theirs: not a session's, which would open the files to itself. */
function turn(on: boolean, argv: readonly string[], context: SecretContext): void {
  if (argv.length) throw badLine(`Usage: rein secret ${on ? 'on' : 'off'}`);
  if (!on && (!context.terminal || insideSession(context.env))) throw refusal((t) => t.secret.onlyPerson());
  setSecrets(context.env, on);
  state(context);
}

/** The files rein did not read, said before what is missing because of it. */
function sayUnread({ unread }: Secrets, t: MenuTexts['secret']): void {
  for (const { file, why } of unread) showMessage(t.unread(file, t.why[why]));
}

function list(argv: readonly string[], { cwd, texts }: SecretContext): void {
  if (argv.length) throw badLine(USAGE.list);
  const t = texts.secret;
  const secrets = readSecrets(cwd);
  sayUnread(secrets, t);
  const names = [...secretsByName(secrets)];
  if (!names.length) return showMessage(t.none(join(secrets.root, SECRET_FILES[0])));
  showMessage({ title: t.names(secrets.root), rows: names.map(([name, { value }]) => ({ cells: [name, value ? t.set : t.empty] })) });
}

function parseAdd(argv: readonly string[]): { name: string; purpose?: string } {
  let name: string | undefined;
  let purpose: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === '--for' || token.startsWith('--for=')) {
      const { value, used } = takeValue([...argv], i, '--for');
      purpose = value;
      i += used;
    } else if (name === undefined && !token.startsWith('-')) name = token;
    else throw badLine(USAGE.add);
  }
  if (name === undefined) throw badLine(USAGE.add);
  return { name, ...(purpose !== undefined ? { purpose } : {}) };
}

function add(argv: readonly string[], { cwd, env, texts }: SecretContext): void {
  const { name, purpose } = parseAdd(argv);
  const { added, file, line, set } = addSecret(cwd, env, name, purpose);
  showMessage(added ? texts.secret.added(name, file, line) : texts.secret.there(name, file, line, set));
}

/** What of every line of the files is hidden: values of `LEAST` characters, and of the named ones from `LEAST_NAMED`. */
function hiddenOf(entries: readonly FileEntry[], named: ReadonlySet<string>): Hidden[] {
  // The named first: a value two names share is marked with the one that was asked for.
  const ordered = entries.toSorted((a, b) => Number(named.has(b.name)) - Number(named.has(a.name)));
  return ordered.flatMap(({ name, value, also }) => {
    const least = named.has(name) ? LEAST_NAMED : LEAST;
    return [value, ...also].flatMap(secretParts).filter((part) => [...part].length >= least).map((part) => ({ name, value: part }));
  });
}

interface RunLine {
  names: string[];
  all: boolean;
  words: string[];
}

function parseRun(argv: readonly string[]): RunLine {
  const dashes = argv.indexOf('--');
  const before = argv.slice(0, Math.max(0, dashes));
  const names = before.filter((word) => word !== '--all');
  const all = names.length < before.length;
  const words = argv.slice(dashes + 1);
  if (dashes < 0 || !words.length || (!all && !names.length) || names.some((name) => name.startsWith('-'))) throw badLine(USAGE.run);
  return { names, all, words };
}

/** Stops at a name that no command may be given, or that has no value. */
function requireValues(names: readonly string[], byName: ReadonlyMap<string, FileEntry>): void {
  const reins = names.find(isReinName);
  if (reins !== undefined) throw refusal((t) => t.secret.reinName(reins));
  const missing = names.filter((name) => !byName.has(name));
  if (missing.length) throw refusal((t) => t.secret.missing(missing));
  const empty = names.map((name) => byName.get(name)!).filter(({ value }) => !value);
  if (empty.length) throw refusal((t) => t.secret.notSet(empty.map(({ name, file, line }) => [name, file, line])));
}

/** Under `--all`: the names that say they are secret and are too short to be hidden unless named. A port says nothing. */
function openUnderAll(chosen: readonly FileEntry[], named: ReadonlySet<string>): string[] {
  const short = (value: string): boolean => [...value].length >= LEAST_NAMED && [...value].length < LEAST;
  return chosen.filter(({ name, value }) => !named.has(name) && short(value) && SECRET_WORD.test(name)).map(({ name }) => name);
}

async function run(argv: readonly string[], { cwd, env, texts, ports }: SecretContext): Promise<void> {
  const { names, all, words } = parseRun(argv);
  const t = texts.secret;
  const secrets = readSecrets(cwd);
  sayUnread(secrets, t);
  const byName = secretsByName(secrets);
  requireValues(names, byName);

  const chosen = all ? [...byName.values()].filter(({ value }) => value) : names.map((name) => byName.get(name)!);
  const child = { ...env, ...Object.fromEntries(chosen.map(({ name, value }) => [name, value])) };
  const start = startOf(words, child, env, cwd);
  const program = words[0]!;
  if (start === 'missing') {
    process.exitCode = 127;
    return showMessage({ mark: 'failed', title: t.notFound(program) });
  }
  if (start === 'argument') {
    process.exitCode = 2;
    return showMessage({ mark: 'failed', title: t.badArgument(program) });
  }
  for (const name of new Set(names)) if ([...byName.get(name)!.value].length < LEAST_NAMED) showMessage({ mark: 'attention', title: t.short(name) });
  const open = all ? openUnderAll(chosen, new Set(names)) : [];
  if (open.length) showMessage({ mark: 'attention', title: t.shortUnderAll(open) });
  const ended = await runHidden(start, hiddenOf(secrets.entries, new Set(names)), ports);
  process.exitCode = ended.code;
  if (ended.error) showMessage({ mark: 'failed', title: t.notRun(program, ended.error) });
  // As the command ended, so that whoever started rein reads the same.
  else if (ended.signal && process.platform !== 'win32') process.kill(process.pid, ended.signal);
}

export async function runSecret([word, ...argv]: readonly string[], context: SecretContext): Promise<void> {
  if (word === undefined) return state(context);
  if (word === 'on' || word === 'off') return turn(word === 'on', argv, context);
  if (word === 'list') return list(argv, context);
  if (word === 'add') return add(argv, context);
  if (word === 'run') return run(argv, context);
  throw badLine('Usage: rein secret [list | add | run | on | off]');
}
