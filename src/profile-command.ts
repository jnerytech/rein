/**
 * `rein profile list|add|edit|key|remove|use|import|test` (ADR 0018, sections 5c, 7 and 7b). Every question goes through a
 * `Prompter`, asked only when the input and the output are both a terminal: with none, `add`, `key`, `remove` and `import` change
 * nothing (an agent that runs commands has no terminal) and `edit` changes only what its flags name. The key is asked in a hidden
 * field and is never an argument, a variable of the environment, a message, a record or part of a printed command.
 */
import { basename, join, resolve } from 'node:path';
import { LocalizedError, UsageError } from './args.js';
import { ENV_PROFILE, FAMILIES, gitChecks, isProfileName, keyNameOf, originOf, readEnvProfiles, describeNote, valueProblem, type EnvProfiles, type Family, type Profile, type Suffix } from './env-profile.js';
import { checksModes, unprotectedPlace } from './file-place.js';
import { checkoutRoot } from './locations.js';
import type { MenuTexts } from './menu-texts.js';
import { acceptProfile, saveProfile } from './project-answers.js';
import { brokenKeys, cleanSource, readSource, sameOrigin, wholeProfile, type SourceProfile } from './profile-import.js';
import type { Prompter } from './profile-prompts.js';
import { userProfileFile } from './profile-session.js';
import { type Send } from './gateway-call.js';
import { runProfileTest } from './profile-test.js';
import { addToExclude, fieldProblems, ProfileWriteRefused, writeProfile, type ProfileFields, type ProfileTarget } from './profile-write.js';
import { shWord } from './team/lead-settings.js';

export interface ProfileIo {
  cwd: string;
  env: NodeJS.ProcessEnv;
  texts: MenuTexts;
  say: (line: string) => void;
  /** Standard input and output are both a terminal. Without it nothing is asked. */
  terminal: boolean;
  prompter?: Prompter;
  send?: Send;
  timeoutMs?: number;
}

type KeyMode = 'helper' | 'token';
type ToolSearch = 'on' | 'off';
type Api = 'anthropic' | 'openai';

/** The flags of `add` and `edit`: the answers they give are not asked. */
export interface ProfileFlags {
  url?: string;
  models: Partial<Record<Family, string>>;
  defaultFamily?: Family;
  toolSearch?: ToolSearch;
  keyMode?: KeyMode;
  api?: Api;
  thinking?: ToolSearch;
  where?: 'user' | 'project';
  name?: string;
  as?: string;
  overwrite: boolean;
}

export interface ProfileArgs {
  sub: string;
  positional: string[];
  flags: ProfileFlags;
}

const SUBCOMMANDS = ['list', 'add', 'edit', 'key', 'remove', 'use', 'import', 'test'];

/** The words after `rein profile`. Anything unknown is a usage error. */
export function parseProfileArgs(argv: string[]): ProfileArgs {
  const [sub, ...rest] = argv;
  if (!sub || !SUBCOMMANDS.includes(sub)) throw new UsageError(`Usage: rein profile <${SUBCOMMANDS.join('|')}> (see rein profile --help).`);
  const flags: ProfileFlags = { models: {}, overwrite: false };
  const positional: string[] = [];
  const value = (index: number, flag: string): { value: string; used: number } => {
    const token = rest[index]!;
    if (token.startsWith(`${flag}=`)) return { value: token.slice(flag.length + 1), used: 0 };
    const next = rest[index + 1];
    if (next === undefined || next.startsWith('--')) throw new UsageError(`${flag} needs a value.`);
    return { value: next, used: 1 };
  };
  const oneOf = <T extends string>(flag: string, given: string, allowed: readonly T[]): T => {
    if (!allowed.includes(given as T)) throw new UsageError(`${flag} must be one of: ${allowed.join(', ')}.`);
    return given as T;
  };
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]!;
    const flag = token.startsWith('--') ? token.split('=')[0]! : undefined;
    if (!flag) {
      positional.push(token);
      continue;
    }
    if (flag === '--overwrite') {
      flags.overwrite = true;
      continue;
    }
    const taken = value(i, flag);
    i += taken.used;
    const given = taken.value;
    const family = FAMILIES.find((candidate) => `--${candidate}` === flag);
    if (family) flags.models[family] = given;
    else if (flag === '--url') flags.url = given;
    else if (flag === '--default') flags.defaultFamily = oneOf(flag, given, FAMILIES);
    else if (flag === '--tool-search') flags.toolSearch = oneOf(flag, given, ['on', 'off'] as const);
    else if (flag === '--key-mode') flags.keyMode = oneOf(flag, given, ['helper', 'token'] as const);
    else if (flag === '--api') flags.api = oneOf(flag, given, ['anthropic', 'openai'] as const);
    else if (flag === '--thinking') flags.thinking = oneOf(flag, given, ['on', 'off'] as const);
    else if (flag === '--in') flags.where = oneOf(flag, given, ['user', 'project'] as const);
    else if (flag === '--name') flags.name = given;
    else if (flag === '--as') flags.as = given;
    else throw new UsageError(`Unknown option ${flag} (see rein profile --help).`);
  }
  return { sub, positional, flags };
}

/** The place the commands work in: the repository's top folder and the user's file. */
function placeOf(io: ProfileIo): { root: string; userFile: string } {
  return { root: checkoutRoot(io.cwd), userFile: userProfileFile(io.env) };
}

function targetOf(io: ProfileIo, where: 'user' | 'project'): ProfileTarget {
  const { root, userFile } = placeOf(io);
  return where === 'user' ? { file: userFile, where, root } : { file: join(root, '.env.local'), where, root };
}

function readProfiles(io: ProfileIo) {
  const { root, userFile } = placeOf(io);
  return readEnvProfiles({ root, userFile });
}

function need<T>(value: T | undefined, why: string): T {
  if (value === undefined) throw new UsageError(why);
  return value;
}

function prompterOf(io: ProfileIo, refusal: (t: MenuTexts) => string, message: string): Prompter {
  if (!io.terminal || !io.prompter) throw new LocalizedError(message, refusal);
  return io.prompter;
}

function nameOf(io: ProfileIo, given: string | undefined): string {
  const name = need(given, 'A profile name is needed.');
  if (name === ENV_PROFILE) throw new LocalizedError('The unnamed profile is edited by hand.', (t) => t.profileCmd.envByHand);
  if (!isProfileName(name)) throw new LocalizedError(`${name} is not a profile name.`, (t) => t.profileCmd.badName(name));
  return name;
}

function knownProfile(io: ProfileIo, name: string): Profile {
  const read = readProfiles(io);
  const profile = read.profiles.find((candidate) => candidate.name === name);
  if (!profile) throw new LocalizedError(`No profile named ${name}.`, (t) => t.profileSession.unknown(name, read.profiles.map((p) => p.name)));
  return profile;
}

/** What the questions of `add` and `edit` end with. */
export interface Answers {
  url: string;
  models: Partial<Record<Family, string>>;
  defaultFamily?: Family;
  toolSearch?: ToolSearch;
  /** `helper` with `openai`: the key never goes to `claude` in that mode, and no line is written. */
  keyMode: KeyMode;
  api: Api;
  /** Only with `openai`. */
  thinking?: ToolSearch;
}

/** A message about a value the user gave that the reader would refuse; the value itself is never in it. */
function validate(t: MenuTexts, suffix: Suffix, value: string): string | undefined {
  const problem = valueProblem(suffix, value);
  return problem ? t.profileCmd.valueWhy[problem] : undefined;
}

/**
 * The questions of the profile's table (ADR 0018, item 11) in order, but not the name, the place or the key: the address, the
 * which API the gateway speaks (and, for `openai`, whether the model reasons), the
 * model name of each family, the default model, tool search and the key mode (not for `openai`). A question that `given` already answers is not
 * asked. `initial` is where an edit starts. Exported for the menu.
 */
export async function askFields(prompter: Prompter, texts: MenuTexts, initial: Partial<Answers>, given: Partial<Answers>): Promise<Answers> {
  const t = texts.profileCmd;
  const url = given.url ?? (await prompter.text(t.qUrl, { ...(initial.url ? { initial: initial.url } : {}), validate: (value) => validate(texts, 'GATEWAY_URL', value) }));
  const api = given.api ?? (await prompter.select<Api>(t.qApi, [{ value: 'anthropic', label: t.apiAnthropic }, { value: 'openai', label: t.apiOpenai }], initial.api ?? 'anthropic'));
  if (api === 'openai' && given.keyMode !== undefined) throw new LocalizedError('The key mode is for the Anthropic API.', () => t.keyModeNeedsAnthropic);
  if (api !== 'openai' && given.thinking !== undefined) throw new LocalizedError('Thinking is for the OpenAI API.', () => t.thinkingNeedsOpenai);
  const thinking = api === 'openai' ? (given.thinking ?? (await prompter.select<ToolSearch>(t.qThinking, [{ value: 'off', label: t.thinkingOff }, { value: 'on', label: t.thinkingOn }], initial.thinking ?? 'off'))) : undefined;
  const models: Partial<Record<Family, string>> = { ...given.models };
  for (const family of FAMILIES) {
    if (given.models?.[family] !== undefined) continue;
    const answer = await prompter.text(t.qModel(family), { ...(initial.models?.[family] ? { initial: initial.models[family] } : {}), validate: (value) => (value === '' ? undefined : validate(texts, `MODEL_${family.toUpperCase()}` as Suffix, value)) });
    if (answer !== '') models[family] = answer;
  }
  for (const family of FAMILIES) if (models[family] === '') delete models[family];
  const named = FAMILIES.filter((family) => models[family]);
  let defaultFamily = given.defaultFamily;
  if (defaultFamily === undefined && named.length) {
    const picked = await prompter.select<string>(t.qDefault, [{ value: 'none', label: t.none }, ...named.map((family) => ({ value: family as string, label: family }))], initial.defaultFamily && named.includes(initial.defaultFamily) ? initial.defaultFamily : 'none');
    if (picked !== 'none') defaultFamily = picked as Family;
  }
  let toolSearch = given.toolSearch;
  if (toolSearch === undefined) {
    const picked = await prompter.select<string>(t.qToolSearch, [{ value: 'none', label: t.none }, { value: 'on', label: 'on' }, { value: 'off', label: 'off' }], initial.toolSearch ?? 'none');
    if (picked !== 'none') toolSearch = picked as ToolSearch;
  }
  const keyMode: KeyMode = api === 'openai' ? 'helper' : (given.keyMode ?? (await prompter.select<KeyMode>(t.qKeyMode, [{ value: 'helper', label: t.keyModeHelper }, { value: 'token', label: t.keyModeToken }], initial.keyMode ?? 'helper')));
  return { url, models, ...(defaultFamily ? { defaultFamily } : {}), ...(toolSearch ? { toolSearch } : {}), keyMode, api, ...(thinking ? { thinking } : {}) };
}

/** The fields of a write from answers: what is not answered is taken out of the file. */
function fieldsOf(answers: Answers): ProfileFields {
  const models: Partial<Record<Family, string | null>> = {};
  for (const family of FAMILIES) models[family] = answers.models[family] ?? null;
  return { url: answers.url, models, defaultFamily: answers.defaultFamily ?? null, toolSearch: answers.toolSearch ?? null, keyMode: answers.keyMode, api: answers.api, thinking: answers.thinking ?? null };
}

/** The key of the hidden field: printable ASCII, as the reader wants. */
async function askKey(prompter: Prompter, texts: MenuTexts, question: string): Promise<string> {
  return prompter.password(question, { validate: (value) => (value === '' ? texts.profileCmd.keyEmpty : validate(texts, 'GATEWAY_KEY', value)) });
}

/** The command that does what `add` just did, without the key: it is never part of a command. */
export function equivalentCommand(name: string, answers: Answers, where: 'user' | 'project'): string {
  const words = ['rein', 'profile', 'add', name, '--url', answers.url];
  if (answers.api === 'openai') words.push('--api', 'openai', '--thinking', answers.thinking ?? 'off');
  for (const family of FAMILIES) if (answers.models[family]) words.push(`--${family}`, answers.models[family]!);
  if (answers.defaultFamily) words.push('--default', answers.defaultFamily);
  if (answers.toolSearch) words.push('--tool-search', answers.toolSearch);
  if (answers.api !== 'openai') words.push('--key-mode', answers.keyMode);
  words.push('--in', where);
  return words.map((word, index) => (index < 4 ? word : shWord(word))).join(' ');
}

function checkConsistent(answers: Answers, t: MenuTexts): void {
  if (answers.defaultFamily && !answers.models[answers.defaultFamily]) {
    const family = answers.defaultFamily;
    throw new LocalizedError('The default model has no model name.', () => t.profileCmd.defaultNeedsModel(family));
  }
}

/** `rein profile add`: all the questions, a summary, "Save?", the write, and the offer to test. Exported for the menu. */
export async function addProfile(io: ProfileIo, given: string | undefined, flags: ProfileFlags): Promise<void> {
  const t = io.texts.profileCmd;
  const prompter = prompterOf(io, (x) => x.profileCmd.noTerminalAdd, 'add needs a terminal.');
  const read = readProfiles(io);
  const name = given !== undefined ? nameOf(io, given) : await prompter.text(t.qName, { validate: (value) => (isProfileName(value) ? undefined : t.badName(value)) });
  if (read.profiles.some((profile) => profile.name === name)) throw new LocalizedError(`Profile ${name} exists.`, (x) => x.profileCmd.exists(name));
  const answers = await askFields(prompter, io.texts, {}, { ...(flags.url ? { url: flags.url } : {}), models: flags.models, ...(flags.defaultFamily ? { defaultFamily: flags.defaultFamily } : {}), ...(flags.toolSearch ? { toolSearch: flags.toolSearch } : {}), ...(flags.keyMode ? { keyMode: flags.keyMode } : {}), ...(flags.api ? { api: flags.api } : {}), ...(flags.thinking ? { thinking: flags.thinking } : {}) });
  checkConsistent(answers, io.texts);
  const where = flags.where ?? (await prompter.select<'user' | 'project'>(t.qWhere, [{ value: 'user', label: t.whereUser }, { value: 'project', label: t.whereProject }], 'user'));
  // Said before the key is typed: on native Windows a project outside the user folder has nothing to keep it.
  if (where === 'project' && !checksModes()) {
    const { file } = targetOf(io, where);
    if (unprotectedPlace(file)) io.say(describeNote({ code: 'outside-home', file }, io.texts.envProfile));
  }
  const key = await askKey(prompter, io.texts, t.qKey);
  const target = targetOf(io, where);
  let exclude = false;
  if (where === 'project') {
    const checked = gitChecks({ root: target.root }, '.env.local', target.file);
    if (checked.refuse) throw new ProfileWriteRefused({ why: 'git', note: checked.refuse });
    if (checked.warnings.some((note) => note.code === 'not-ignored')) exclude = await prompter.confirm(t.qExclude, true);
  }
  for (const line of t.summary(name, answers.url, FAMILIES.filter((family) => answers.models[family]).map((family) => `${family}=${answers.models[family]}`), answers.defaultFamily ?? '', answers.toolSearch ?? '', answers.api === 'openai' ? '' : answers.keyMode, target.file, checksModes() ? '600' : '', answers.api, answers.thinking ?? '')) io.say(line);
  if (!(await prompter.confirm(t.qSave, true))) {
    io.say(t.notSaved);
    return;
  }
  writeProfile(target, name, { ...fieldsOf(answers), key });
  if (where === 'project') {
    acceptProfile(io.cwd, { profile: name, origin: originText(answers.url)!, file: '.env.local', via: 'address' }, io.env);
    if (exclude && addToExclude(target.root, '.env.local') === 'refused') io.say(t.excludeRefused);
  }
  io.say(t.saved(name, target.file));
  io.say(t.equivalent(equivalentCommand(name, answers, where)));
  if (await prompter.confirm(t.qTest, false)) await testProfile(io, name);
}

function originText(url: string): string | undefined {
  return originOf(url)?.text;
}

/** `rein profile test`: exported for the menu, and what answers "Test the models now?" after `add` (an `openai` profile goes through the translator, ADR 0019, section 8). */
export async function testProfile(io: ProfileIo, name: string): Promise<boolean> {
  const { root, userFile } = placeOf(io);
  return runProfileTest({ cwd: io.cwd, root, env: io.env, name, userFile, texts: io.texts, say: io.say, ...(io.send ? { send: io.send } : {}), ...(io.timeoutMs ? { timeoutMs: io.timeoutMs } : {}) });
}

function flagFields(flags: ProfileFlags): ProfileFields {
  const fields: ProfileFields = {};
  if (flags.url !== undefined) fields.url = flags.url;
  if (Object.keys(flags.models).length) fields.models = { ...flags.models };
  if (flags.defaultFamily) fields.defaultFamily = flags.defaultFamily;
  if (flags.toolSearch) fields.toolSearch = flags.toolSearch;
  if (flags.keyMode) fields.keyMode = flags.keyMode;
  if (flags.api) fields.api = flags.api;
  if (flags.thinking) fields.thinking = flags.thinking;
  return fields;
}

/** Refuses a value the reader would refuse, naming the key and the reason, never the value. */
function refuseBadValues(name: string, fields: ProfileFields, t: MenuTexts): void {
  const problem = fieldProblems(fields)[0];
  if (problem) throw new LocalizedError(`A value is not accepted: ${problem.suffix}.`, () => t.profileCmd.badValue(keyNameOf(name, problem.suffix), t.profileCmd.valueWhy[problem.code]));
}

/** `rein profile edit`: what the flags name, or in a terminal without flags the questions, starting on what the profile has now. */
export async function editProfile(io: ProfileIo, given: string | undefined, flags: ProfileFlags): Promise<void> {
  const t = io.texts.profileCmd;
  const name = nameOf(io, given);
  const profile = knownProfile(io, name);
  const target = targetOf(io, profile.source);
  const fields = flagFields(flags);
  if (Object.keys(fields).length) {
    refuseBadValues(name, fields, io.texts);
    // The two names of one API only: the line of the other is taken out when the API changes, and a flag that does not fit is refused.
    const api = flags.api ?? profile.api;
    if (api === 'openai') {
      if (flags.keyMode) throw new LocalizedError('The key mode is for the Anthropic API.', (x) => x.profileCmd.keyModeNeedsAnthropic);
      if (flags.api) fields.keyMode = 'helper';
    } else {
      if (flags.thinking) throw new LocalizedError('Thinking is for the OpenAI API.', (x) => x.profileCmd.thinkingNeedsOpenai);
      if (flags.api && profile.thinking) fields.thinking = null;
    }
    const models = { ...profile.models, ...Object.fromEntries(Object.entries(flags.models)) } as Partial<Record<Family, string>>;
    const family = flags.defaultFamily ?? profile.defaultFamily;
    if (family && !models[family]) throw new LocalizedError('The default model has no model name.', (x) => x.profileCmd.defaultNeedsModel(family));
    // A new address decides where the key goes: that is asked, in a terminal, and refused without one.
    const newOrigin = typeof fields.url === 'string' ? originOf(fields.url)?.text : undefined;
    if (newOrigin !== undefined && newOrigin !== profile.origin?.text) {
      if (!io.terminal || !io.prompter) throw new LocalizedError('A new address needs a terminal.', (x) => x.profileCmd.noTerminalUrl);
      if (!(await io.prompter.confirm(t.qNewAddress(name, newOrigin, profile.origin?.text ?? ''), false))) {
        io.say(t.nothingChanged);
        return;
      }
    }
    writeProfile({ ...target, file: profile.file }, name, fields);
    io.say(t.edited(name, profile.file));
    if (fields.url !== undefined && profile.source === 'project') io.say(t.willAsk);
    return;
  }
  const prompter = io.terminal ? io.prompter : undefined;
  if (!prompter) {
    io.say(t.nothingToChange);
    return;
  }
  const answers = await askFields(prompter, io.texts, { ...(profile.url ? { url: profile.url } : {}), models: profile.models, ...(profile.defaultFamily ? { defaultFamily: profile.defaultFamily } : {}), ...(profile.toolSearch ? { toolSearch: profile.toolSearch } : {}), keyMode: profile.keyMode, api: profile.api, ...(profile.thinking ? { thinking: profile.thinking } : {}) }, {});
  checkConsistent(answers, io.texts);
  if (profile.url !== answers.url && originText(answers.url) !== profile.origin?.text && !(await prompter.confirm(t.qNewAddress(name, originText(answers.url) ?? '', profile.origin?.text ?? ''), false))) {
    io.say(t.nothingChanged);
    return;
  }
  const replace = await prompter.select<'keep' | 'replace'>(t.qKeyKeep, [{ value: 'keep', label: t.keyKeep }, { value: 'replace', label: t.keyReplace }], 'keep');
  const key = replace === 'replace' ? await askKey(prompter, io.texts, t.qKey) : undefined;
  writeProfile({ ...target, file: profile.file }, name, { ...fieldsOf(answers), ...(key !== undefined ? { key } : {}) });
  io.say(t.edited(name, profile.file));
  if (profile.source === 'project' && profile.url !== answers.url) io.say(t.willAsk);
}

/** `rein profile key <name>`: the key in a hidden field; the only way to set it after `add`. */
export async function replaceKey(io: ProfileIo, given: string | undefined): Promise<void> {
  const t = io.texts.profileCmd;
  const name = nameOf(io, given);
  const prompter = prompterOf(io, (x) => x.profileCmd.noTerminalKey, 'key needs a terminal.');
  const profile = knownProfile(io, name);
  const key = await askKey(prompter, io.texts, t.qKey);
  writeProfile({ ...targetOf(io, profile.source), file: profile.file }, name, { key });
  io.say(t.keySaved(name, profile.file));
}

/** `rein profile remove <name>`: only that profile's lines go. */
export async function removeProfile(io: ProfileIo, given: string | undefined): Promise<void> {
  const t = io.texts.profileCmd;
  const name = nameOf(io, given);
  const prompter = prompterOf(io, (x) => x.profileCmd.noTerminalRemove, 'remove needs a terminal.');
  const profile = knownProfile(io, name);
  if (!(await prompter.confirm(t.qRemove(name, profile.file), false))) {
    io.say(t.notRemoved);
    return;
  }
  writeProfile({ ...targetOf(io, profile.source), file: profile.file }, name, 'remove');
  io.say(t.removed(name, profile.file));
}

/** `rein profile use <name>`: the profile this project's sessions use. */
export function useProfile(io: ProfileIo, given: string | undefined): void {
  const name = nameOf(io, given);
  knownProfile(io, name);
  saveProfile(io.cwd, name, io.env);
  io.say(io.texts.profileCmd.using(name));
}

/** `rein profile list`: name, host and place, and the reason for a profile that has a problem. No key, no file content. */
export function listProfiles(io: ProfileIo): void {
  const t = io.texts.profileCmd;
  const read = readProfiles(io);
  if (!read.profiles.length) io.say(t.listNone);
  for (const profile of read.profiles) {
    const where = profile.source === 'user' ? t.whereUser : basename(profile.file);
    io.say(t.listRow(profile.name, profile.origin?.text ?? '', where, profile.api));
    for (const note of profile.problems) io.say(`  ${t.hasProblem} ${io.texts.envProfile.notes[note.code](note)}`);
  }
  for (const line of fileNotes(read, io.texts)) io.say(line);
}

/** Why the files give no profile, or not all of them: a file not read or refused, or a broken line. No value of a file. */
export const fileNotes = (read: EnvProfiles, texts: MenuTexts): string[] => [
  ...read.skipped.map((skipped) => texts.envProfile.skipped(skipped.file, skipped.why)),
  ...[...read.refused, ...read.errors].map((note) => describeNote(note, texts.envProfile)),
];

/** `rein profile import <file>`: see the header of `profile-import.ts`. Exported for the menu. */
export async function importProfiles(io: ProfileIo, file: string | undefined, flags: ProfileFlags): Promise<void> {
  const t = io.texts.profileCmd;
  const path = resolve(io.cwd, need(file, 'import needs a file.'));
  const prompter = prompterOf(io, (x) => x.profileCmd.noTerminalImport, 'import needs a terminal.');
  const source = readSource(path);
  if ('refused' in source) {
    const refused = source.refused;
    const note = source.note;
    throw new LocalizedError(`The file is not used: ${refused}.`, (x) => (note ? x.envProfile.notes[note.code](note) : x.profileCmd.sourceRefused(refused, path)));
  }
  let chosen: SourceProfile[] = flags.name ? source.profiles.filter((profile) => profile.name === flags.name) : source.profiles;
  if (flags.name && !chosen.length) throw new LocalizedError('No such profile in the file.', (x) => x.profileCmd.notInFile(flags.name!));
  if (!chosen.length) throw new LocalizedError('Nothing to copy.', (x) => x.profileCmd.nothingToCopy(path));
  if (flags.as && chosen.length > 1) throw new LocalizedError('--as names one profile.', (x) => x.profileCmd.asNeedsOne);
  const destinations = chosen.map((profile) => ({ profile, dest: flags.as ?? profile.name }));
  for (const { profile, dest } of destinations) {
    if (!isProfileName(dest)) throw new LocalizedError(`Profile ${profile.name} needs --as.`, (x) => x.profileCmd.needsAs(profile.name === 'env' ? '' : profile.name, dest));
  }
  for (const note of source.warnings) io.say(describeNote(note, io.texts.envProfile));
  for (const name of source.ignored) io.say(t.ignored(name));
  const ready: typeof destinations = [];
  for (const entry of destinations) {
    const broken = brokenKeys(entry.profile, entry.dest);
    if (broken.length) io.say(t.broken(entry.dest, broken));
    else ready.push(entry);
  }
  if (!ready.length) throw new LocalizedError('Nothing to copy.', (x) => x.profileCmd.nothingToCopy(path));
  chosen = ready.map((entry) => entry.profile);
  const target = targetOf(io, 'user');
  const existing = readEnvProfiles({ root: target.root, userFile: target.file, onlyUserFile: true }).profiles;
  const origins = ready.map(({ profile }) => originText(profile.values.get('GATEWAY_URL')!) ?? '');
  for (const { profile, dest } of ready) io.say(t.importRow(dest, originText(profile.values.get('GATEWAY_URL')!) ?? '', profile.values.has('GATEWAY_KEY')));
  if (!source.inRepository) io.say(t.outsideRepository);
  if (!(await prompter.confirm(t.qImport([...new Set(origins)]), false))) {
    io.say(t.notImported);
    return;
  }
  const imported: string[] = [];
  for (const { profile, dest } of ready) {
    const old = existing.find((candidate) => candidate.name === dest);
    const url = profile.values.get('GATEWAY_URL')!;
    if (old) {
      const same = sameOrigin(old.url, url);
      if (!(flags.overwrite && same) && !(await prompter.confirm(t.qOverwrite(dest, old.origin?.text ?? '', originText(url) ?? '', !same), false))) {
        io.say(t.skipped(dest));
        continue;
      }
    }
    writeProfile(target, dest, wholeProfile(profile.values));
    imported.push(profile.name);
    io.say(t.imported(dest, target.file));
  }
  if (!imported.length) return;
  io.say(t.deleteWarning);
  // A settings.json is never edited or deleted: rewriting JSON would lose the rest of it.
  if (source.kind === 'json') {
    io.say(t.settingsKept(path));
    return;
  }
  const trim = source.hasOther;
  if (await prompter.confirm(t.qDeleteSource(path, trim), false)) {
    const done = cleanSource(path, source, imported);
    io.say(t.cleaned(path, done));
  }
}

/** Runs `rein profile ...`. */
export async function runProfile(argv: string[], io: ProfileIo): Promise<void> {
  if (argv.length === 0 || argv.includes('-h') || argv.includes('--help')) {
    for (const line of io.texts.profileCmd.usage) io.say(line);
    return;
  }
  const { sub, positional, flags } = parseProfileArgs(argv);
  const [first, ...more] = positional;
  if (more.length) throw new UsageError(`Too many arguments for rein profile ${sub}.`);
  switch (sub) {
    case 'list':
      if (first) throw new UsageError('rein profile list takes no argument.');
      return listProfiles(io);
    case 'add':
      return addProfile(io, first, flags);
    case 'edit':
      return editProfile(io, first, flags);
    case 'key':
      return replaceKey(io, first);
    case 'remove':
      return removeProfile(io, first);
    case 'use':
      return useProfile(io, first);
    case 'import':
      return importProfiles(io, first, flags);
    case 'test':
      if (!(await testProfile(io, nameOf(io, first)))) process.exitCode = 1;
      return;
  }
}
