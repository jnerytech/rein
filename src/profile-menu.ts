/**
 * The screens of the menu for profiles (ADR 0018, section 11): the list of profiles, a new one, edit, remove, use, test, and the
 * import from a `.env`, and the profile steps of a solo session, of a team and of `rein team add`. Nothing here writes a profile: each
 * screen runs the same function as the command (`profile-command.ts`), so the menu and the command write the same file for the same
 * answers. Esc goes back one question; the questions of a flow are asked again from the saved answers, so nothing is written before
 * the last question. The key is asked in a hidden field only, and every "Same on the command line" line is built without it.
 */
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { multiselect, password, select, text, confirm, log } from '@clack/prompts';
import { LocalizedError, RefusedError } from './errors.js';
import { chooseProfile, isProfileName, readEnvProfiles, type EnvProfiles, type Profile } from './env-profile.js';
import { askStep, BACK, walk, type Step } from './prompts.js';
import { checkoutRoot } from './locations.js';
import type { Send } from './gateway-call.js';
import type { MenuTexts } from './menu-texts.js';
import { fileNotes, importEach, importProfiles, addProfile, editProfile, removeProfile, testProfile, useNoProfile, useProfile, type ProfileFlags, type ProfileIo } from './profile-command.js';
import { readSource } from './profile-import.js';
import type { Prompter } from './profile-prompts.js';
import { userProfileFile } from './profile-session.js';
import type { TeamProfileChoice } from './project.js';
import { savedProfile, teamProfileChoice } from './project-answers.js';
import type { ProfileFlags as TeamProfileFlags } from './team/profiles.js';
import { shWord } from './claude-settings.js';

/** What the screens ask the terminal: each answer, or `BACK` for Esc. The one place that touches clack here, so tests drive the rest without a terminal. */
export interface Screen {
  select<T extends string>(message: string, options: Array<{ value: T; label: string; hint?: string; disabled?: boolean }>, initial?: T): Promise<T | typeof BACK>;
  text(message: string, options?: { initial?: string; validate?: (value: string) => string | undefined }): Promise<string>;
  confirm(message: string, initial: boolean): Promise<boolean | typeof BACK>;
  password(message: string, options?: { validate?: (value: string) => string | undefined }): Promise<string>;
  multiselect<T extends string>(message: string, options: Array<{ value: T; label: string; hint?: string }>, initial: T[]): Promise<T[] | typeof BACK>;
  /** A line shown above the next question. */
  say(line: string): void;
}

export function clackScreen(texts: MenuTexts): Screen {
  return {
    select: (message, options, initial) => askStep(select<string>({ message, options: options as never, ...(initial !== undefined ? { initialValue: initial } : {}) }), texts) as never,
    text: (message, options = {}) =>
      askStep(text({ message, ...(options.initial !== undefined ? { initialValue: options.initial } : {}), ...(options.validate ? { validate: (value) => options.validate!(value ?? '') } : {}) }), texts).then((value) => (value === BACK ? BACK : String(value))),
    confirm: (message, initial) => askStep(confirm({ message, initialValue: initial, active: texts.yes, inactive: texts.no }), texts),
    password: (message, options = {}) =>
      askStep(password({ message, mask: '*', ...(options.validate ? { validate: (value) => options.validate!(value ?? '') } : {}) }), texts).then((value) => (value === BACK ? BACK : String(value))),
    multiselect: (message, options, initial) => askStep(multiselect<string>({ message, options: options as never, initialValues: initial, required: true }), texts) as never,
    say: (line) => log.message(line),
  };
}

/** Esc on the first question of a flow: the screen that opened it comes back. */
class FlowBack extends Error {
  override name = 'FlowBack';
}

/** Esc on a later question: the one before it is asked again. */
class Rewind extends Error {
  override name = 'Rewind';
}

/** How Esc is read after the first question: it goes one question back, or answers no (for questions asked after something was written). */
type EscPolicy = 'rewind' | 'no' | ((message: string) => boolean);

/**
 * Runs `flow` (the function of a command) with a `Prompter` made of the screen. Esc on a question throws out of the flow and the flow is
 * run again, its answers given back until the question before; that question is asked again, starting on what was answered. The command
 * writes only after its last question, so the runs before that write nothing. `'back'`: Esc on the first question.
 */
export async function runFlow(screen: Screen, flow: (prompter: Prompter) => Promise<void>, escape: EscPolicy = 'rewind'): Promise<'done' | 'back'> {
  const answers: unknown[] = [];
  /** The last answer to each question, by place and words, so a question asked again starts on it. */
  const before = new Map<number, { message: string; answer: unknown }>();
  for (;;) {
    let at = 0;
    const ask = async <T>(message: string, fallback: unknown, put: (initial: unknown) => Promise<T | typeof BACK>, secret = false): Promise<T> => {
      const index = at++;
      if (index < answers.length) return answers[index] as T;
      const old = before.get(index);
      const answer = await put(old?.message === message ? old.answer : fallback);
      if (answer === BACK) {
        // A function names the questions asked after the write: Esc there says no, and the flow is not run again.
        if (typeof escape === 'function' ? escape(message) : escape === 'no' && index > 0) return false as T;
        if (index === 0) throw new FlowBack();
        answers.length = index - 1;
        throw new Rewind();
      }
      answers.push(answer);
      // A key is never kept to start a question again: it lives in `answers` only, which Esc cuts back.
      if (!secret) before.set(index, { message, answer });
      return answer;
    };
    const prompter: Prompter = {
      text: (message, options = {}) => ask<string>(message, options.initial, (initial) => screen.text(message, { ...options, ...(initial !== undefined ? { initial: String(initial) } : {}) })),
      select: (message, options, initial) => ask(message, initial, (start) => screen.select(message, options, start as never)) as never,
      confirm: (message, initial) => ask<boolean>(message, initial, (start) => screen.confirm(message, start as boolean)),
      password: (message, options) => ask<string>(message, undefined, () => screen.password(message, options), true),
    };
    try {
      await flow(prompter);
      return 'done';
    } catch (err) {
      if (err instanceof Rewind) continue;
      if (err instanceof FlowBack) return 'back';
      throw err;
    }
  }
}

/** Where the menu looks and writes, and what it says. */
export interface MenuIo {
  cwd: string;
  env: NodeJS.ProcessEnv;
  texts: MenuTexts;
  screen: Screen;
  send?: Send;
  timeoutMs?: number;
}

const ioOf = (menu: MenuIo, prompter?: Prompter): ProfileIo => ({
  cwd: menu.cwd,
  env: menu.env,
  texts: menu.texts,
  say: (line) => menu.screen.say(line),
  terminal: true,
  ...(prompter ? { prompter } : {}),
  ...(menu.send ? { send: menu.send } : {}),
  ...(menu.timeoutMs ? { timeoutMs: menu.timeoutMs } : {}),
});

const noFlags = (): ProfileFlags => ({ models: {}, overwrite: false });

const readProfiles = (menu: MenuIo): EnvProfiles => readEnvProfiles({ root: checkoutRoot(menu.cwd), userFile: userProfileFile(menu.env) });

/** The equivalent line: words that are not the key. */
const same = (menu: MenuIo, ...words: string[]): void => menu.screen.say(menu.texts.profileMenu.same(words.map((word, index) => (index < 3 ? word : shWord(word))).join(' ')));

/** A profile's place in words: the user's file, or the project's file. */
const whereOf = (t: MenuTexts, profile: Profile): string => (profile.source === 'user' ? t.profileCmd.whereUser : basename(profile.file));

/** The reason a profile has a problem, in a line. */
const problemOf = (t: MenuTexts, profile: Profile): string | undefined => (profile.problems.length ? profile.problems.map((note) => t.envProfile.notes[note.code](note)).join('; ') : undefined);

/** A refusal of a flow (a bad value, a file that is not safe to write, a tracked key) is shown with the words of the command, and the menu goes on. */
async function attempt(menu: MenuIo, work: () => unknown): Promise<void> {
  try {
    await work();
  } catch (err) {
    if (err instanceof LocalizedError) menu.screen.say(err.localized(menu.texts));
    else if (err instanceof RefusedError) menu.screen.say(err.message);
    else throw err;
  }
}

/** The files of this repository's top folder that have `REIN_` keys: the ones to offer for an import. */
export function envFilesWithKeys(root: string): string[] {
  let names: string[];
  try {
    names = readdirSync(root).filter((name) => name === '.env' || name.startsWith('.env.'));
  } catch {
    return [];
  }
  return names.filter((name) => {
    try {
      const file = join(root, name);
      const stat = lstatSync(file);
      return stat.isFile() && stat.size <= 65536 && /^(?:(?![\n\r\u2028\u2029])\s)*(export\s+)?REIN_/m.test(readFileSync(file, 'utf8'));
    } catch {
      return false;
    }
  });
}

type Action = 'edit' | 'use' | 'test' | 'remove';

/** What can be done with one profile: one action, then the list is shown again (with the profile marked when this project uses it). */
async function profileScreen(menu: MenuIo, name: string): Promise<void> {
  const t = menu.texts.profileMenu;
  if (!readProfiles(menu).profiles.some((p) => p.name === name)) return;
  const picked = await menu.screen.select<Action>(
    t.what(name),
    [
      { value: 'edit', label: t.edit },
      { value: 'use', label: t.use },
      { value: 'test', label: t.test },
      { value: 'remove', label: t.remove },
    ],
    'edit',
  );
  if (picked === BACK) return;
  if (picked === 'edit') {
    same(menu, 'rein', 'profile', 'edit', name);
    await attempt(menu, () => runFlow(menu.screen, (prompter) => editProfile(ioOf(menu, prompter), name, noFlags())));
  } else if (picked === 'use') {
    same(menu, 'rein', 'profile', 'use', name);
    await attempt(menu, () => useProfile(ioOf(menu), name));
  } else if (picked === 'test') {
    same(menu, 'rein', 'profile', 'test', name);
    await attempt(menu, () => testProfile(ioOf(menu), name));
  } else {
    same(menu, 'rein', 'profile', 'remove', name);
    await attempt(menu, () => runFlow(menu.screen, (prompter) => removeProfile(ioOf(menu, prompter), name)));
  }
}

/** "Import from a .env": which file, which profiles, a name for each that has none, and then the questions of `rein profile import`. */
async function importScreen(menu: MenuIo): Promise<void> {
  const t = menu.texts.profileMenu;
  const root = checkoutRoot(menu.cwd);
  const PATH = '\u0000path';
  let file = '';
  let chosen: string[] = [];
  let source: Extract<ReturnType<typeof readSource>, { profiles: unknown }> | undefined;
  const names = new Map<string, string>();
  const pathOf = (): string => resolve(root, file);
  same(menu, 'rein', 'profile', 'import', '<file>', '[--name <profile>]', '[--as <name>]');

  const fileStep: Step = async () => {
    const found = envFilesWithKeys(root);
    let picked: string = PATH;
    if (found.length) {
      picked = await menu.screen.select<string>(t.whichFile, [...found.map((name) => ({ value: name, label: name })), { value: PATH, label: t.typePath }], found[0]);
      if (picked === BACK) return 'back';
    }
    if (picked === PATH) {
      const typed = await menu.screen.text(t.pathQ, { validate: (value) => (value.trim() ? undefined : t.pathEmpty) });
      if (typed === BACK) return 'back';
      file = typed.trim();
    } else file = picked;
    const read = readSource(pathOf(), menu.env);
    if ('refused' in read) {
      // Said with the command's words, then the file is asked again.
      const never: Prompter = { text: async () => '', select: async (_m, options) => options[0]!.value, confirm: async () => false, password: async () => '' };
      await attempt(menu, () => importProfiles(ioOf(menu, never), pathOf(), noFlags()));
      return 'back';
    }
    source = read;
    return 'next';
  };

  const profilesStep: Step = async () => {
    if (!source) return 'back';
    if (!source.profiles.length) {
      menu.screen.say(menu.texts.profileCmd.nothingToCopy(file));
      return 'back';
    }
    const picked = await menu.screen.multiselect<string>(
      t.whichProfiles,
      source.profiles.map((profile) => ({ value: profile.name, label: profile.name === 'env' ? t.unnamed : profile.name })),
      chosen.length ? chosen : source.profiles.map((profile) => profile.name),
    );
    if (picked === BACK) return 'back';
    chosen = picked;
    return 'next';
  };

  /** A profile whose name the user's file cannot take gets one here (the command's `--as`). */
  const namesStep: Step = async () => {
    if (chosen.every((name) => isProfileName(name))) return 'skip';
    for (const name of chosen) {
      if (isProfileName(name)) continue;
      const typed = await menu.screen.text(t.nameFor(name === 'env' ? t.unnamed : name), { ...(names.has(name) ? { initial: names.get(name) } : {}), validate: (value) => (isProfileName(value) ? undefined : menu.texts.profileCmd.badName(value)) });
      if (typed === BACK) return 'back';
      names.set(name, typed);
    }
    return 'next';
  };

  const copyStep: Step = async () => {
    const whole = source!.profiles.length === chosen.length && chosen.every((name) => isProfileName(name));
    const outcome = await runFlow(
      menu.screen,
      async (prompter) => {
        const io = ioOf(menu, prompter);
        const path = pathOf();
        if (whole) return importProfiles(io, path, noFlags());
        return importEach(io, path, chosen.map((name) => ({ ...noFlags(), name, ...(names.has(name) ? { as: names.get(name) } : {}) })));
      },
      // Questions after the first are asked once things were copied: Esc there says no.
      'no',
    );
    return outcome === 'back' ? 'back' : 'next';
  };

  await attempt(menu, () => walk([fileStep, profilesStep, namesStep, copyStep]));
}

/** "Profiles" on the start menu: the list, a new profile, the import, and one profile's screen. */
export async function profilesMenu(menu: MenuIo): Promise<void> {
  const t = menu.texts.profileMenu;
  const NEW = '\u0000new';
  const IMPORT = '\u0000import';
  const NONE = '\u0000none';
  let at: string | undefined;
  for (;;) {
    const read = readProfiles(menu);
    const inUse = savedProfile(menu.cwd, menu.env);
    for (const line of fileNotes(read, menu.texts)) menu.screen.say(line);
    const picked = await menu.screen.select<string>(
      t.title,
      [
        ...read.profiles.map((profile) => {
          const problem = problemOf(menu.texts, profile);
          const mark = profile.name === inUse ? ` · ${t.inUse}` : '';
          return {
            value: profile.name,
            label: `${profile.name} · ${profile.origin?.text ?? ''} · ${whereOf(menu.texts, profile)}${mark}`,
            ...(problem ? { hint: `${menu.texts.profileCmd.hasProblem} ${problem}` } : {}),
          };
        }),
        { value: NEW, label: t.newProfile },
        { value: IMPORT, label: t.importFrom },
        ...(inUse ? [{ value: NONE, label: t.useNone(inUse) }] : []),
      ],
      at ?? (read.profiles.length ? read.profiles[0]!.name : NEW),
    );
    if (picked === BACK) return;
    at = picked;
    if (picked === NEW) {
      same(menu, 'rein', 'profile', 'add', '[<name>]');
      await attempt(menu, () => runFlow(menu.screen, (prompter) => addProfile(ioOf(menu, prompter), undefined, noFlags()), (message) => message === menu.texts.profileCmd.qTest));
    } else if (picked === IMPORT) await importScreen(menu);
    else if (picked === NONE) {
      same(menu, 'rein', 'profile', 'use', '--none');
      await attempt(menu, () => useNoProfile(ioOf(menu)));
      at = undefined;
    }
    else await profileScreen(menu, picked);
  }
}

/** Every profile the files have, in their order (one with a problem is listed and `profileLabel` disables it), and the one the files give. */
export function sessionProfiles(cwd: string, env: NodeJS.ProcessEnv): { read: EnvProfiles; profiles: Profile[]; first: string | undefined } {
  const read = readEnvProfiles({ root: checkoutRoot(cwd), userFile: userProfileFile(env) });
  const chosen = chooseProfile(read, { saved: savedProfile(cwd, env) });
  return { read, profiles: read.profiles, first: 'name' in chosen && chosen.name !== undefined ? chosen.name : undefined };
}

/** The label of a profile in a list of choices, with where it sends the key. */
export function profileLabel(t: MenuTexts, profile: Profile): { label: string; hint?: string; disabled: boolean } {
  const problem = problemOf(t, profile);
  return { label: `${profile.name} · ${profile.origin?.text ?? ''}`, ...(problem ? { hint: `${t.profileCmd.hasProblem} ${problem}` } : {}), disabled: problem !== undefined };
}

/** What the team steps ask for and keep: the team's default (`NONE`: no profile), and a profile for each member that is not the team's. */
export interface TeamPick {
  /** A profile name, `NO_PROFILE` for none, undefined while it is not asked. */
  team?: string;
  byMember: Record<string, string>;
}

export const NO_PROFILE = '\u0000none';
const SAME = '\u0000same';

/** The pick that starts a team's screens: what the user kept for it before, in the private record. */
export function teamPickOf(cwd: string, team: string, env: NodeJS.ProcessEnv): TeamPick {
  const saved = teamProfileChoice(cwd, team, env);
  return { ...(saved.default ? { team: saved.default } : {}), byMember: saved.byMember };
}

/** `--profile` or `--no-env` of the team's own pick. */
function teamFlag(team: string | undefined) {
  if (team === NO_PROFILE) return { noEnv: true };
  return team === undefined ? {} : { name: team };
}

/** What a team start takes from a pick: `--profile`, `--no-env` and `--profiles`; nothing when the pick says nothing. */
export function teamPickFlags(pick: TeamPick): TeamProfileFlags | undefined {
  const members = Object.keys(pick.byMember).length ? pick.byMember : undefined;
  if (pick.team === undefined && !members) return undefined;
  return { ...teamFlag(pick.team), ...(members ? { members } : {}) };
}

/** What a pick keeps in the private record (names only; never in the team's file). */
export function teamPickChoice(pick: TeamPick): TeamProfileChoice {
  return { ...(pick.team !== undefined && pick.team !== NO_PROFILE ? { default: pick.team } : {}), byMember: pick.byMember };
}

/** The command that starts a team the way the pick says: names only. */
export function teamEquivalent(pick: TeamPick, team: string): string {
  const flags = teamPickFlags(pick);
  const words = ['rein', 'team', 'start', team];
  if (flags?.name) words.push('--profile', flags.name);
  if (flags?.noEnv) words.push('--no-env');
  if (flags?.members) words.push('--profiles', Object.entries(flags.members).map(([who, name]) => `${who}=${name}`).join(','));
  return words.map((word, index) => (index < 4 ? word : shWord(word))).join(' ');
}

/** One line for the review of a team: the profiles it will use. */
export function teamPickState(t: MenuTexts, pick: TeamPick, first: string | undefined): string {
  const team = pick.team === NO_PROFILE ? t.profileMenu.noProfilesState : (pick.team ?? first ?? t.profileMenu.noProfilesState);
  const others = Object.entries(pick.byMember).map(([who, name]) => `${who}=${name}`);
  return t.profileMenu.profilesState([team, ...others].join(', '));
}

/**
 * The steps "Team profile" and "Profiles of the members" (ADR 0018, item 11): the pick changes only when a step is answered, so going back
 * leaves it as it was. Both skip when the files have no profile; the members' step skips with a single profile, since there is nothing else to pick.
 */
export function teamProfileSteps(menu: Pick<MenuIo, 'cwd' | 'env' | 'texts' | 'screen'>, pick: TeamPick, members: () => Array<{ name: string; persona: string }>, team: () => string): Step[] {
  const t = menu.texts.profileMenu;
  const usable = (): Profile[] => readProfiles(menu as MenuIo).profiles;
  const teamStep: Step = async () => {
    const profiles = usable();
    if (profiles.length === 0) return 'skip';
    const { first } = sessionProfiles(menu.cwd, menu.env);
    menu.screen.say(t.same(teamEquivalent({ ...pick, team: pick.team ?? first ?? NO_PROFILE }, team())));
    const picked = await menu.screen.select<string>(
      t.teamDefault,
      [...profiles.map((profile) => ({ value: profile.name, ...profileLabel(menu.texts, profile) })), { value: NO_PROFILE, label: t.teamNone }],
      pick.team ?? first ?? NO_PROFILE,
    );
    if (picked === BACK) return 'back';
    pick.team = picked;
    return 'next';
  };
  const membersStep: Step = async () => {
    const profiles = usable();
    const who = members();
    if (profiles.length < 2 || who.length === 0 || pick.team === NO_PROFILE) return 'skip';
    const { first } = sessionProfiles(menu.cwd, menu.env);
    const teamName = pick.team ?? first;
    menu.screen.say(t.same(`rein team start ${team()} --profiles <member>=<profile>,...`));
    const next: Record<string, string> = {};
    for (const member of who) {
      const picked = await menu.screen.select<string>(
        t.memberLine(`${member.name} (${member.persona})`),
        [{ value: SAME, label: t.sameAsTeam, ...(teamName ? { hint: t.sameAsTeamHint(teamName) } : {}) }, ...profiles.map((profile) => ({ value: profile.name, ...profileLabel(menu.texts, profile) }))],
        pick.byMember[member.name] ?? SAME,
      );
      if (picked === BACK) return 'back';
      if (picked !== SAME) next[member.name] = picked;
    }
    pick.byMember = next;
    return 'next';
  };
  return [teamStep, membersStep];
}

/** The profile of a new member of a running team, starting on the team's: a name, `undefined` for the team's (no flag), or `BACK`. Only asked with a choice to make. */
export async function askNewMemberProfile(menu: Pick<MenuIo, 'cwd' | 'env' | 'texts' | 'screen'>, teamProfile: string | undefined, persona: string): Promise<string | undefined> {
  const t = menu.texts.profileMenu;
  const profiles = readProfiles(menu as MenuIo).profiles;
  if (teamProfile === undefined || profiles.length < 2) return undefined;
  menu.screen.say(t.same(`rein team add ${persona} --profile <name>`));
  const picked = await menu.screen.select<string>(
    t.newMember,
    profiles.map((profile) => ({ value: profile.name, ...profileLabel(menu.texts, profile) })),
    profiles.some((profile) => profile.name === teamProfile) ? teamProfile : profiles[0]!.name,
  );
  if (picked === BACK) return BACK;
  return picked === teamProfile ? undefined : picked;
}
