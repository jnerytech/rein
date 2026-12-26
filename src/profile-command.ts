/**
 * `rein profile list|add|edit|key|remove|use|import|test` (ADR 0018, sections 5c, 7 and 7b). Every question goes through a
 * `Prompter`, asked only when the input and the output are both a terminal: with none, `add`, `key`, `remove` and `import` change
 * nothing (an agent that runs commands has no terminal) and `edit` changes only what its flags name. The key is asked in a hidden
 * field and is never an argument, a variable of the environment, a message, a record or part of a printed command.
 */
import { basename, join, resolve } from 'node:path';
import { LocalizedError, UsageError } from './errors.js';
import { ENV_PROFILE, FAMILIES, gitChecks, chooseProfile, choiceFile, isProfileName, keyNameOf, originOf, readEnvProfiles, describeNote, valueProblem, type EnvProfiles, type Family, type Profile, type Suffix } from './env-profile.js';
import { checksModes, unprotectedPlace } from './file-place.js';
import { checkoutRoot } from './locations.js';
import type { MenuTexts } from './menu-texts.js';
import { insideSession } from './connection.js';
import { acceptProfile, savedProfile, saveProfile } from './project-answers.js';
import { profileUsers } from './profile-users.js';
import { brokenKeys, cleanSource, leftInSource, readSource, sameOrigin, wholeProfile, type SourceProfile } from './profile-import.js';
import type { Prompter } from './profile-prompts.js';
import { soloAccount, userProfileFile } from './profile-session.js';
import { usage } from './say.js';
import { nameAndHost } from './shared/run-record.js';
import { type Send } from './gateway-call.js';
import { runProfileTest } from './profile-test.js';
import { addToExclude, fieldProblems, ProfileWriteRefused, writeProfile, type ProfileFields, type ProfileTarget } from './profile-write.js';
import { shWord } from './claude-settings.js';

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
  /** `rein profile use --none`. */
  none?: boolean;
}

export interface ProfileArgs {
  sub: string;
  positional: string[];
  flags: ProfileFlags;
}

const SUBCOMMANDS = ['list', 'add', 'edit', 'key', 'remove', 'use', 'import', 'test'];

function oneOf<T extends string>(flag: string, given: string, allowed: readonly T[]): T {
  if (!allowed.includes(given as T)) throw usage((t) => t.contextErrors.oneOf(flag, allowed.join(', ')));
  return given as T;
}

/** The value of the option at `index`, written `--flag=value` or as the next word. */
function flagValue(words: readonly string[], index: number, flag: string): { value: string; used: number } {
  const token = words[index]!;
  if (token.startsWith(`${flag}=`)) return { value: token.slice(flag.length + 1), used: 0 };
  const next = words[index + 1];
  if (next === undefined || next.startsWith('--')) throw usage((t) => t.contextErrors.flagValue(flag));
  return { value: next, used: 1 };
}

/** The options that take a value, besides one per model family, each with where the value goes. */
const PROFILE_FLAGS = new Map<string, (flags: ProfileFlags, given: string, flag: string) => void>([
  ['--url', (flags, given) => (flags.url = given)],
  ['--default', (flags, given, flag) => (flags.defaultFamily = oneOf(flag, given, FAMILIES))],
  ['--tool-search', (flags, given, flag) => (flags.toolSearch = oneOf(flag, given, ['on', 'off'] as const))],
  ['--key-mode', (flags, given, flag) => (flags.keyMode = oneOf(flag, given, ['helper', 'token'] as const))],
  ['--api', (flags, given, flag) => (flags.api = oneOf(flag, given, ['anthropic', 'openai'] as const))],
  ['--thinking', (flags, given, flag) => (flags.thinking = oneOf(flag, given, ['on', 'off'] as const))],
  ['--in', (flags, given, flag) => (flags.where = oneOf(flag, given, ['user', 'project'] as const))],
  ['--name', (flags, given) => (flags.name = given)],
  ['--as', (flags, given) => (flags.as = given)],
]);

function setFlag(flags: ProfileFlags, flag: string, given: string): void {
  const family = FAMILIES.find((candidate) => `--${candidate}` === flag);
  if (family) {
    flags.models[family] = given;
    return;
  }
  const set = PROFILE_FLAGS.get(flag);
  if (!set) throw usage((t) => t.contextErrors.profileOption(flag));
  set(flags, given, flag);
}

/** The words after `rein profile`. Anything unknown is a usage error. */
export function parseProfileArgs(argv: string[]): ProfileArgs {
  const [sub, ...rest] = argv;
  if (!sub || !SUBCOMMANDS.includes(sub)) throw new UsageError(`Usage: rein profile <${SUBCOMMANDS.join('|')}> (see rein profile --help).`);
  const flags: ProfileFlags = { models: {}, overwrite: false };
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]!;
    const flag = token.startsWith('--') ? token.split('=')[0]! : undefined;
    if (!flag) positional.push(token);
    else if (flag === '--overwrite') flags.overwrite = true;
    else if (token === '--none' && sub === 'use') flags.none = true;
    else {
      const taken = flagValue(rest, i, flag);
      i += taken.used;
      setFlag(flags, flag, taken.value);
    }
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

function need<T>(value: T | undefined, why: 'profileName' | 'importFile'): T {
  if (value === undefined) throw usage((t) => t.contextErrors[why]);
  return value;
}

function prompterOf(io: ProfileIo, refusal: (t: MenuTexts) => string, message: string): Prompter {
  if (!io.terminal || !io.prompter) throw new LocalizedError(message, refusal);
  return io.prompter;
}

function nameOf(io: ProfileIo, given: string | undefined): string {
  const name = need(given, 'profileName');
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

/** The model name of each family `given` has none for; an empty answer names none. */
async function askModels(prompter: Prompter, texts: MenuTexts, initial: Partial<Answers>, given: Partial<Answers>): Promise<Partial<Record<Family, string>>> {
  const models: Partial<Record<Family, string>> = { ...given.models };
  for (const family of FAMILIES) {
    if (given.models?.[family] !== undefined) continue;
    const answer = await prompter.text(texts.profileCmd.qModel(family), { ...(initial.models?.[family] ? { initial: initial.models[family] } : {}), validate: (value) => (value === '' ? undefined : validate(texts, `MODEL_${family.toUpperCase()}` as Suffix, value)) });
    if (answer !== '') models[family] = answer;
  }
  for (const family of FAMILIES) if (models[family] === '') delete models[family];
  return models;
}

/** The default model, among the families that have a name. */
async function askDefaultFamily(prompter: Prompter, texts: MenuTexts, models: Partial<Record<Family, string>>, initial: Family | undefined): Promise<Family | undefined> {
  const t = texts.profileCmd;
  const named = FAMILIES.filter((family) => models[family]);
  if (!named.length) return undefined;
  const picked = await prompter.select<string>(t.qDefault, [{ value: 'none', label: t.none }, ...named.map((family) => ({ value: family as string, label: family }))], initial && named.includes(initial) ? initial : 'none');
  return picked === 'none' ? undefined : (picked as Family);
}

/** Whether the model reasons; `undefined` leaves that to the server, and no line says anything about it. */
async function askThinking(prompter: Prompter, texts: MenuTexts, initial: ToolSearch | undefined): Promise<ToolSearch | undefined> {
  const t = texts.profileCmd;
  const picked = await prompter.select<string>(t.qThinking, [{ value: 'none', label: t.thinkingServer }, { value: 'off', label: t.thinkingOff }, { value: 'on', label: t.thinkingOn }], initial ?? 'none');
  return picked === 'none' ? undefined : (picked as ToolSearch);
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
  const thinking = api === 'openai' ? (given.thinking ?? (await askThinking(prompter, texts, initial.thinking))) : undefined;
  const models = await askModels(prompter, texts, initial, given);
  const defaultFamily = given.defaultFamily ?? (await askDefaultFamily(prompter, texts, models, initial.defaultFamily));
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
  if (answers.api === 'openai') words.push('--api', 'openai');
  if (answers.thinking) words.push('--thinking', answers.thinking);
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
  const answers = await askFields(prompter, io.texts, {}, answeredBy(flags));
  checkConsistent(answers, io.texts);
  const where = flags.where ?? (await prompter.select<'user' | 'project'>(t.qWhere, [{ value: 'user', label: t.whereUser }, { value: 'project', label: t.whereProject }], 'user'));
  // Said before the key is typed: on native Windows a project outside the user folder has nothing to keep it.
  if (where === 'project' && !checksModes()) {
    const { file } = targetOf(io, where);
    if (unprotectedPlace(file)) io.say(describeNote({ code: 'outside-home', file }, io.texts.envProfile));
  }
  const key = await askKey(prompter, io.texts, t.qKey);
  const target = targetOf(io, where);
  const exclude = where === 'project' && (await askExclude(io, prompter, target));
  summarize(io, name, answers, target);
  if (!(await prompter.confirm(t.qSave, true))) {
    io.say(t.notSaved);
    return;
  }
  writeProfile(target, name, { ...fieldsOf(answers), key });
  if (where === 'project') acceptInProject(io, name, answers.url, target.root, exclude);
  io.say(t.saved(name, target.file));
  io.say(t.equivalent(equivalentCommand(name, answers, where)));
  if (await prompter.confirm(t.qTest, false)) await testProfile(io, name);
}

/** The questions of `add` that its options already answer. */
function answeredBy(flags: ProfileFlags): Partial<Answers> {
  return { ...(flags.url ? { url: flags.url } : {}), models: flags.models, ...(flags.defaultFamily ? { defaultFamily: flags.defaultFamily } : {}), ...(flags.toolSearch ? { toolSearch: flags.toolSearch } : {}), ...(flags.keyMode ? { keyMode: flags.keyMode } : {}), ...(flags.api ? { api: flags.api } : {}), ...(flags.thinking ? { thinking: flags.thinking } : {}) };
}

/** A project's file must be one git will not carry: refused when git would, and offered an exclude when it does not ignore it. */
async function askExclude(io: ProfileIo, prompter: Prompter, target: ProfileTarget): Promise<boolean> {
  const checked = gitChecks({ root: target.root }, '.env.local', target.file);
  if (checked.refuse) throw new ProfileWriteRefused({ why: 'git', note: checked.refuse });
  if (!checked.warnings.some((note) => note.code === 'not-ignored')) return false;
  return prompter.confirm(io.texts.profileCmd.qExclude, true);
}

/** What `add` is about to write, without the key. */
function summarize(io: ProfileIo, name: string, answers: Answers, target: ProfileTarget): void {
  const named = FAMILIES.filter((family) => answers.models[family]).map((family) => `${family}=${answers.models[family]}`);
  const keyMode = answers.api === 'openai' ? '' : answers.keyMode;
  const lines = io.texts.profileCmd.summary({
    name,
    url: answers.url,
    models: named,
    family: answers.defaultFamily ?? '',
    search: answers.toolSearch ?? '',
    mode: keyMode,
    file: target.file,
    fileMode: checksModes() ? '600' : '',
    api: answers.api,
    thinking: answers.thinking ?? '',
  });
  for (const line of lines) io.say(line);
}

/** The user just typed this address: it is accepted for the project, and its file left out of git when asked. */
function acceptInProject(io: ProfileIo, name: string, url: string, root: string, exclude: boolean): void {
  acceptProfile(io.cwd, { profile: name, origin: originText(url)!, file: '.env.local', via: 'address' }, io.env);
  if (exclude && addToExclude(root, '.env.local') === 'refused') io.say(io.texts.profileCmd.excludeRefused);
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

/** Where `edit` writes: the profile it read, and the file it is in. */
interface Edited {
  io: ProfileIo;
  name: string;
  profile: Profile;
  target: ProfileTarget;
}

/** The two names of one API only: the line of the other is taken out when the API changes, and a flag that does not fit is refused. */
function fitApi(fields: ProfileFields, flags: ProfileFlags, profile: Profile): void {
  if ((flags.api ?? profile.api) === 'openai') {
    if (flags.keyMode) throw new LocalizedError('The key mode is for the Anthropic API.', (x) => x.profileCmd.keyModeNeedsAnthropic);
    if (flags.api) fields.keyMode = 'helper';
    return;
  }
  if (flags.thinking) throw new LocalizedError('Thinking is for the OpenAI API.', (x) => x.profileCmd.thinkingNeedsOpenai);
  if (flags.api && profile.thinking) fields.thinking = null;
}

/** What the options of `edit` name, written after the checks. */
async function editByFlags({ io, name, profile, target }: Edited, flags: ProfileFlags, fields: ProfileFields): Promise<void> {
  const t = io.texts.profileCmd;
  refuseBadValues(name, fields, io.texts);
  fitApi(fields, flags, profile);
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
}

/** What an edit by questions starts on: what the profile has now. */
function currentAnswers(profile: Profile): Partial<Answers> {
  return { ...(profile.url ? { url: profile.url } : {}), models: profile.models, ...(profile.defaultFamily ? { defaultFamily: profile.defaultFamily } : {}), ...(profile.toolSearch ? { toolSearch: profile.toolSearch } : {}), keyMode: profile.keyMode, api: profile.api, ...(profile.thinking ? { thinking: profile.thinking } : {}) };
}

/** The questions of `edit`, and the key kept or replaced. */
async function editByQuestions({ io, name, profile, target }: Edited, prompter: Prompter): Promise<void> {
  const t = io.texts.profileCmd;
  const answers = await askFields(prompter, io.texts, currentAnswers(profile), {});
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

/** `rein profile edit`: what the flags name, or in a terminal without flags the questions, starting on what the profile has now. */
export async function editProfile(io: ProfileIo, given: string | undefined, flags: ProfileFlags): Promise<void> {
  const name = nameOf(io, given);
  const profile = knownProfile(io, name);
  const edited: Edited = { io, name, profile, target: targetOf(io, profile.source) };
  const fields = flagFields(flags);
  if (Object.keys(fields).length) return editByFlags(edited, flags, fields);
  const prompter = io.terminal ? io.prompter : undefined;
  if (!prompter) {
    io.say(io.texts.profileCmd.nothingToChange);
    return;
  }
  return editByQuestions(edited, prompter);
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

/** `rein profile remove <name>`: only that profile's lines go. Who uses it is said before the question, and what they can do after it. */
export async function removeProfile(io: ProfileIo, given: string | undefined): Promise<void> {
  const t = io.texts.profileCmd;
  const name = nameOf(io, given);
  const prompter = prompterOf(io, (x) => x.profileCmd.noTerminalRemove, 'remove needs a terminal.');
  const profile = knownProfile(io, name);
  const { projects, teams } = profileUsers(name, io.env, profile.source === 'project' ? placeOf(io).root : undefined);
  const inUse = projects.length + teams.length > 0;
  // Without the project's own, the user's profile of the same name is the one its sessions find.
  const next = profile.source === 'project' ? readEnvProfiles({ ...placeOf(io), onlyUserFile: true }).profiles.find((other) => other.name === name) : undefined;
  if (next) io.say(t.sameNameNext(name, next.origin?.text ?? ''));
  else if (inUse) io.say(t.inUseBy(name, projects, teams));
  if (!(await prompter.confirm(t.qRemove(name, profile.file), false))) {
    io.say(t.notRemoved);
    return;
  }
  writeProfile({ ...targetOf(io, profile.source), file: profile.file }, name, 'remove');
  io.say(t.removed(name, profile.file));
  if (inUse && !next) io.say(t.afterRemoval(name));
}

/**
 * `rein profile use --none`: this project has no profile saved any more, and the account its sessions go back to is named. Like the
 * other choices of account, a person makes it: inside a session it is refused.
 */
export function useNoProfile(io: ProfileIo): void {
  const t = io.texts.profileCmd;
  refuseInSession(io, 'rein profile use --none');
  if (savedProfile(io.cwd, io.env) !== undefined) saveProfile(io.cwd, undefined, io.env);
  const read = readProfiles(io);
  const next = chooseProfile(read);
  if ('unknown' in next) {
    io.say(t.usingNone(undefined));
    io.say(io.texts.profileSession.unknownInFile(next.unknown, choiceFile(read), next.known));
    return;
  }
  const profile = read.profiles.find((candidate) => candidate.name === next.name);
  io.say(t.usingNone(profile ? t.account(nameAndHost(profile.name, profile.origin?.text)) : (soloAccount(undefined, [], io.env) ?? t.ownAccount)));
}

/** Stops a change of the account a project's sessions use, asked from inside a session: a person makes it. */
function refuseInSession(io: ProfileIo, command: string): void {
  if (insideSession(io.env)) throw new LocalizedError('Inside a session the account is not changed.', (t) => t.profileCmd.notInSession(command));
}

/** `rein profile use <name>`: the profile this project's sessions use. */
export function useProfile(io: ProfileIo, given: string | undefined): void {
  refuseInSession(io, `rein profile use ${given ?? '<name>'}`);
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

type Source = Exclude<ReturnType<typeof readSource>, { refused: unknown }>;

/** The profiles of a source file that are to be copied, each with the name it gets. */
interface Copied {
  profile: SourceProfile;
  dest: string;
}

/** What of the file the options pick, under which names. Refuses when there is nothing, or a name cannot be used. */
function pickProfiles(source: Source, flags: ProfileFlags, path: string): Copied[] {
  const chosen: SourceProfile[] = flags.name ? source.profiles.filter((profile) => profile.name === flags.name) : source.profiles;
  if (flags.name && !chosen.length) throw new LocalizedError('No such profile in the file.', (x) => x.profileCmd.notInFile(flags.name!));
  if (!chosen.length) throw new LocalizedError('Nothing to copy.', (x) => x.profileCmd.nothingToCopy(path));
  if (flags.as && chosen.length > 1) throw new LocalizedError('--as names one profile.', (x) => x.profileCmd.asNeedsOne);
  const destinations = chosen.map((profile) => ({ profile, dest: flags.as ?? profile.name }));
  for (const { profile, dest } of destinations) {
    if (!isProfileName(dest)) throw new LocalizedError(`Profile ${profile.name} needs --as.`, (x) => x.profileCmd.needsAs(profile.name === 'env' ? '' : profile.name, dest));
  }
  return destinations;
}

/** Says what is left out of the file and why, and returns the profiles that can be copied. */
function readyToCopy(io: ProfileIo, source: Source, destinations: Copied[], path: string): Copied[] {
  const t = io.texts.profileCmd;
  for (const note of source.warnings) io.say(describeNote(note, io.texts.envProfile));
  for (const name of source.ignored) io.say(t.ignored(name));
  const ready: Copied[] = [];
  for (const entry of destinations) {
    const broken = brokenKeys(entry.profile, entry.dest);
    if (broken.length) io.say(t.broken(entry.dest, broken));
    else ready.push(entry);
  }
  if (!ready.length) throw new LocalizedError('Nothing to copy.', (x) => x.profileCmd.nothingToCopy(path));
  return ready;
}

/** Shows where each profile sends the key and asks once for all of them. */
async function confirmImport(io: ProfileIo, prompter: Prompter, source: Source, ready: Copied[]): Promise<boolean> {
  const t = io.texts.profileCmd;
  const origins = ready.map(({ profile }) => originText(profile.values.get('GATEWAY_URL')!) ?? '');
  for (const { profile, dest } of ready) io.say(t.importRow(dest, originText(profile.values.get('GATEWAY_URL')!) ?? '', profile.values.has('GATEWAY_KEY')));
  if (!source.inRepository) io.say(t.outsideRepository);
  if (await prompter.confirm(t.qImport([...new Set(origins)]), false)) return true;
  io.say(t.notImported);
  return false;
}

/** Writes the profiles in the user's file, asking before one replaces another; returns the source names written. */
async function copyProfiles(io: ProfileIo, prompter: Prompter, ready: Copied[], overwrite: boolean): Promise<string[]> {
  const t = io.texts.profileCmd;
  const target = targetOf(io, 'user');
  const existing = readEnvProfiles({ root: target.root, userFile: target.file, onlyUserFile: true }).profiles;
  const imported: string[] = [];
  for (const { profile, dest } of ready) {
    const old = existing.find((candidate) => candidate.name === dest);
    const url = profile.values.get('GATEWAY_URL')!;
    if (old) {
      const same = sameOrigin(old.url, url);
      if (!(overwrite && same) && !(await prompter.confirm(t.qOverwrite(dest, old.origin?.text ?? '', originText(url) ?? '', !same), false))) {
        io.say(t.skipped(dest));
        continue;
      }
    }
    writeProfile(target, dest, wholeProfile(profile.values));
    imported.push(profile.name);
    io.say(t.imported(dest, target.file));
  }
  return imported;
}

/** The source still holds the keys: offers to take out of it what was copied, and says what stays. */
async function offerCleaning(io: ProfileIo, prompter: Prompter, source: Source, path: string, imported: string[]): Promise<void> {
  const t = io.texts.profileCmd;
  io.say(t.deleteWarning);
  // A settings.json is never edited or deleted: rewriting JSON would lose the rest of it.
  if (source.kind === 'json') {
    io.say(t.settingsKept(path));
    return;
  }
  const { names, lines } = leftInSource(source, imported);
  if (await prompter.confirm(t.qDeleteSource(path, names, lines), false)) {
    const done = cleanSource(path, source, imported);
    io.say(t.cleaned(path, done));
  }
}

/** `rein profile import <file>`: see the header of `profile-import.ts`. */
export async function importProfiles(io: ProfileIo, file: string | undefined, flags: ProfileFlags): Promise<void> {
  return importEach(io, file, [flags]);
}

/**
 * One import after another from the same file, for the menu, which gives each profile its name. What was copied is offered to be taken
 * out of the file once, after the last one: before it, the file still has what the others need.
 */
export async function importEach(io: ProfileIo, file: string | undefined, each: readonly ProfileFlags[]): Promise<void> {
  const path = resolve(io.cwd, need(file, 'importFile'));
  const prompter = prompterOf(io, (x) => x.profileCmd.noTerminalImport, 'import needs a terminal.');
  const source = readSource(path);
  if ('refused' in source) {
    const refused = source.refused;
    const note = source.note;
    throw new LocalizedError(`The file is not used: ${refused}.`, (x) => (note ? x.envProfile.notes[note.code](note) : x.profileCmd.sourceRefused(refused, path)));
  }
  const imported: string[] = [];
  for (const flags of each) {
    let ready: Copied[];
    try {
      ready = readyToCopy(io, source, pickProfiles(source, flags, path), path);
    } catch (err) {
      // One of several that cannot be copied does not hold back the others.
      if (each.length === 1 || !(err instanceof LocalizedError)) throw err;
      io.say(err.localized(io.texts));
      continue;
    }
    if (await confirmImport(io, prompter, source, ready)) imported.push(...(await copyProfiles(io, prompter, ready, flags.overwrite)));
  }
  if (imported.length) await offerCleaning(io, prompter, source, path, imported);
}

/** Runs `rein profile ...`. */
export async function runProfile(argv: string[], io: ProfileIo): Promise<void> {
  if (argv.length === 0 || argv.includes('-h') || argv.includes('--help')) {
    for (const line of io.texts.profileCmd.usage) io.say(line);
    return;
  }
  const { sub, positional, flags } = parseProfileArgs(argv);
  const [first, ...more] = positional;
  if (more.length) throw usage((t) => t.contextErrors.profileTooMany(sub));
  switch (sub) {
    case 'list':
      if (first) throw usage((t) => t.contextErrors.profileList);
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
      if (!flags.none) return useProfile(io, first);
      if (first) throw usage((t) => t.contextErrors.profileUse);
      return useNoProfile(io);
    case 'import':
      return importProfiles(io, first, flags);
    case 'test':
      if (!(await testProfile(io, nameOf(io, first)))) process.exitCode = 1;
      return;
  }
}
