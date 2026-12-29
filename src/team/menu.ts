import { multiselect, note, outro, select, text, type Option } from '../clack.js';
import { parseWindow, resolveWindow } from '../command.js';
import { menuLanguage, type MenuLanguage } from '../menu-language.js';
import { ask, askStep, BACK, choose, type Choice, waitStep, walk, wordKeyHints, type Step } from '../prompts.js';
import { tildePath } from '../file-place.js';
import { claudeBin } from '../launch.js';
import { home } from '../locations.js';
import type { MenuTexts } from '../menu-texts.js';
import { DEFAULT_LANG, DEFAULT_TIER, EFFORT_CHOICES, MODEL_CHOICES, NONE, PERMISSION_MODES, TIERS, type PermissionMode, type Tier } from '../options.js';
import {
  interfaceDescription,
  personaTuning,
  pickTuning,
  resolveVariant,
  tuningCell,
  type PersonaCatalog,
  CREATOR,
  inListedOrder,
  LEAD_PERSONA,
  type Tuning,
} from '../personas.js';
import { normalizeLang } from '../lang.js';
import { answerLanguage, askAnswerLanguage } from '../answer-language.js';
import { saidIn } from '../say.js';
import { cleanState, isHeld, normalizeQuota, withoutIdleMargins, parseLimits, QUOTA_WINDOWS, type QuotaOptions } from '../shared/quota.js';
import { setQuota } from './quota.js';
import { parseAutocompact } from '../shared/session-record.js';
import { isIgnored } from '../storage.js';
import {
  defaultTeamSource,
  isValidName,
  listedMember,
  listTeams,
  numberMembers,
  RESERVED_TEAM_NAMES,
  DEFAULT_DYNAMIC_MAX,
  saveTeam,
  suggestTeamNames,
  teamFromPersonas,
  userTeamDir,
  validateTeam,
  type SavedTeam,
  type TeamDef,
  type TeamSource,
} from './definition.js';
import { keepsWorktrees, memberQuestions, otherPrograms, type SessionChoice } from './menu-program.js';
import { usesOtherProgram } from './opencode/consent.js';
import { needsClaudeCode } from './program.js';
import { resumableHere, resumeHint, runLabels, runningHere, stoppedHere } from './commands.js';
import { isLeadUp } from './run-state.js';
import { changedTeam } from './edit.js';
import { describeTeamAccount } from './account.js';
import { startNotice } from './auto-check.js';
import { refusesPrompts } from './member.js';
import { suggestNamesWithClaude } from './names.js';
import { realPorts } from './ports.js';
import { clackScreen, sessionProfiles, teamPickChoice, teamPickFlags, teamPickOf, teamPickState, teamProfileSteps, type TeamPick } from '../profile-menu.js';
import { saveTeamProfileChoice } from '../project-answers.js';
import { ideasProfile, type ProfileFlags } from './profiles.js';
import { runFolderName } from '../place-rules.js';
import { worktreesFolder } from '../project-worktrees.js';
import { RefusedError } from '../errors.js';
import { homePath } from '../terminal.js';
import { worktreeBase, type WorktreeBase } from './workspace.js';
import { randomTeamName, takenTeamNames } from './random-name.js';
import { activeMembers, sessionNameFor, type TeamRun } from './registry.js';

export type MenuResult =
  | {
      kind: 'start';
      def: TeamDef;
      /** Team name for the run id (`<folder>-<name>-NN`). */
      name: string;
      confirmed: boolean;
      /** The saved team's file, when it is a project team. */
      projectFile?: string;
      /** The user turned `--repo-only` on in the menu: the team's file is not what asks for it (ADR 0028). */
      repoOnlyChosen?: boolean;
      /** The profiles the menu chose (`--profile`, `--no-env`, `--profiles`), when it chose any (ADR 0018, item 11). */
      profile?: ProfileFlags;
    }
  /** Bring back a team of this folder: nothing new is created, so there is no confirmation. */
  /** `tier`: the one picked on the way, when it is not the run's. */
  | { kind: 'resume'; run: TeamRun; tier?: Tier; context?: true }
  /** Go to the lead of a team that runs, which is up somewhere. */
  | { kind: 'goBack'; run: TeamRun }
  /** Esc on the first screen: the caller shows its own previous step (only when asked for). */
  | { kind: 'back' };

export interface TeamMenuOptions {
  /** Esc on the first screen returns to the caller's menu. */
  back?: boolean;
  /** The menu's language and the one teams start with (default: `menuLanguage()`). */
  language?: MenuLanguage;
}

/** Choices for the dynamic limit in the menu. */
const MAX_CHOICES = [2, 4, 6, 8, 10, 12];
const OTHER_NAME = '\u0000other';
const DRAW_NAME = '\u0000draw';
/** Auto-compact windows the menu offers; any other size can be typed. */
const WINDOW_CHOICES = ['200k', '256k', '400k', '500k', '1M', 'auto', 'off'];
const OTHER_WINDOW = '\u0000other';

/** Where a saved team lives, shown in its hint; the user's folder follows XDG_CONFIG_HOME. */
const sourceDir = (source: TeamSource): string => (source === 'project' ? '.rein/teams' : tildePath(userTeamDir(), home()));

/** Where a team was saved, saying so when `shared` and git leaves the file out: a team saved where it goes by default was not asked to be shared. */
function savedNote(t: MenuTexts, path: string, shared: boolean): string {
  return shared && isIgnored(path) ? `${path}\n${t.storage.onlyHere}` : path;
}

/**
 * Wraps at spaces to the width of a note's content. clack keeps the space it breaks a line at, so a
 * sentence it wraps itself starts the next line indented.
 */
function fold(text: string, width: number = (process.stdout.columns || 80) - 8): string {
  const parts = new RegExp(`(.{1,${width}})(?: |$)`, 'g');
  return text
    .split('\n')
    .map((line) => (line.length > width ? line.replace(parts, '$1\n').trimEnd() : line))
    .join('\n');
}

type Group = 'goBack' | 'resume' | 'saved' | 'build';

/** The teams the menu can offer: those saved, those of this folder that run, and the runs that can be resumed, the ones stopped on purpose last. */
interface Offered {
  saved: SavedTeam[];
  firstUsable: SavedTeam | undefined;
  running: TeamRun[];
  resumable: TeamRun[];
}

/** The row that goes back to what runs in this folder, which both menus offer first; none with nothing running. */
export function goBackRow(t: MenuTexts, running: readonly TeamRun[]): { label: string; hint?: string } | undefined {
  if (running.length === 0) return undefined;
  if (running.length > 1) return { label: t.team.goBackMany(running.length) };
  return { label: t.team.goBack(runLabels(running, t)[0]!), hint: t.team.goBackHint(activeMembers(running[0]!).length) };
}

/** The first question: resume a run, start a saved team or build one. `back` offers to leave the menu. */
async function askGroup(t: MenuTexts, { saved, firstUsable, running, resumable }: Offered, back: boolean | undefined): Promise<Group | typeof BACK> {
  const words = t.team;
  const groups: Choice<Group>[] = [];
  const goBack = goBackRow(t, running);
  if (goBack) groups.push({ value: 'goBack', ...goBack });
  if (resumable.length) {
    groups.push({ value: 'resume', label: words.resume, hint: words.resumeHint(resumable.length) });
  }
  // Shown even when none can start, so the invalid ones and their reasons stay reachable.
  if (saved.length) {
    groups.push({ value: 'saved', label: words.saved, hint: firstUsable ? saved.map((s) => s.name).join(', ') : words.noneCanStart });
  }
  groups.push({ value: 'build', label: words.build, hint: words.buildHint });
  const withoutRuns: Group = firstUsable ? 'saved' : 'build';
  wordKeyHints(t, back);
  // A team stopped on purpose is offered, but Enter alone does not reopen it.
  const withoutRunning: Group = resumable.some((run) => !run.stoppedAt) ? 'resume' : withoutRuns;
  const first = select<Group>({
    message: words.message,
    options: groups as Option<Group>[],
    initialValue: goBack ? 'goBack' : withoutRunning,
  });
  return back ? askStep(first, t) : ask(first, t);
}

type ResumeChoice = 'resume' | 'context' | 'tier' | 'continue';

/** `--continue` from the menu: a team held by its quota limit is freed at once (ADR 0013). */
function continueQuota(t: MenuTexts, run: TeamRun): void {
  try {
    // The menu is a terminal's own prompt, so a person answers here; a Claude Code session is still refused inside `setQuota`.
    const ports = realPorts();
    setQuota(run, { continue: true }, { ...ports, ask: ports.ask ?? (() => true) });
  } catch (err) {
    note(t.team.continueFailed(saidIn(err, t)), t.team.resume);
  }
}

function resumed(t: MenuTexts, run: TeamRun, { tier, context }: { tier: Tier | undefined; context: boolean }): MenuResult {
  outro(t.team.resuming(run.run));
  return { kind: 'resume', run, ...(tier !== undefined ? { tier } : {}), ...(context ? { context: true as const } : {}) };
}

/** The question's heading on the screen of a run to resume, which says when it reads its repository alone. */
function resumeHeading(t: MenuTexts, run: TeamRun, tier: string): string {
  const heading = t.team.resumeWith(run.run, tier);
  return run.options.repoOnly ? `${heading} (${t.team.repoOnly.toLocaleLowerCase()})` : heading;
}

/**
 * What to do with the run picked, until it is resumed. Nothing is written here: the tier goes to the resume, which
 * writes it after its questions. The quota's `--continue` is the one exception.
 */
async function askResume(t: MenuTexts, catalog: PersonaCatalog, run: TeamRun): Promise<MenuResult | typeof BACK> {
  const words = t.team;
  const was = run.options.tier ?? DEFAULT_TIER;
  let tier = was;
  for (;;) {
    const next = await choose<ResumeChoice>(
      t,
      resumeHeading(t, run, tier),
      [
        { value: 'resume', label: words.resumeChoice },
        { value: 'context', label: words.resumeContextChoice },
        { value: 'tier', label: words.changeTier },
        ...(run.options.quota && isHeld(cleanState(run.quotaState)?.level ?? 'ok') ? [{ value: 'continue' as const, label: words.continueChoice }] : []),
      ],
      'resume',
    );
    if (next === BACK) return BACK;
    if (next === 'resume' || next === 'context') return resumed(t, run, { tier: tier !== was ? tier : undefined, context: next === 'context' });
    if (next === 'continue') {
      continueQuota(t, run);
      continue;
    }
    const picked = await askTier(t, defOfRun(run), catalog, tier);
    if (picked !== BACK) tier = picked;
  }
}

async function resumeFromMenu(t: MenuTexts, catalog: PersonaCatalog, resumable: Offered['resumable']): Promise<MenuResult | typeof BACK> {
  for (;;) {
    const names = runLabels(resumable, t);
    const id = await choose(
      t,
      t.team.resume,
      resumable.map((r, i) => ({ value: r.run, label: names[i]!, hint: resumeHint(r, new Date(), realPorts(), t) })),
      resumable[0]!.run,
      10,
    );
    if (id === BACK) return BACK;
    const result = await askResume(t, catalog, resumable.find((r) => r.run === id)!);
    if (result !== BACK) return result;
  }
}

/**
 * Goes back to one of the teams that run, asking which where there are several. A lead that is closed is resumed as
 * the menu resumes a team; one that is up is left to `carryOutChoice`.
 */
export async function goBackFromMenu(t: MenuTexts, catalog: PersonaCatalog, running: readonly TeamRun[]): Promise<MenuResult | typeof BACK> {
  const ports = realPorts();
  for (;;) {
    let run = running[0]!;
    if (running.length > 1) {
      const names = runLabels(running, t);
      const id = await choose(
        t,
        t.launch.whichTeam,
        running.map((r, i) => ({ value: r.run, label: names[i]!, hint: t.team.goBackHint(activeMembers(r).length) })),
        run.run,
        10,
      );
      if (id === BACK) return BACK;
      run = running.find((r) => r.run === id)!;
    }
    if (isLeadUp(run, ports)) {
      outro(t.team.goBack(runLabels([run], t)[0]!));
      return { kind: 'goBack', run };
    }
    const result = await askResume(t, catalog, run);
    // Back from the resume: the list again, or with one team the question before it.
    if (result !== BACK || running.length === 1) return result;
  }
}

/** A saved team as the list shows it: where it is from, and who it has or why it cannot start. */
function savedOption(t: MenuTexts, team: SavedTeam): Choice<string> & { disabled: boolean } {
  const words = t.team;
  const members = (): string => [team.def!.dynamic ? words.dynamic : '', team.def!.members.map(listedMember).join(', ')].filter(Boolean).join(' · ');
  return {
    value: team.name,
    label: `${team.name} · ${words.sources[team.source]}`,
    hint: [sourceDir(team.source), team.error ? words.invalid(team.error) : members()].filter(Boolean).join(' · '),
    disabled: team.error !== undefined,
  };
}

/** The screen of one saved team, and what the user changes on it before it starts. */
interface SavedScreen {
  t: MenuTexts;
  catalog: PersonaCatalog;
  cwd: string;
  team: SavedTeam & { def: TeamDef };
  /** The team as it is to start. */
  def: TeamDef;
  /** The language as the screen first showed it: one given on the way in is not a change. */
  shownLang: string | undefined;
  pick: TeamPick;
  profileSteps: Step[];
  hasProfiles: boolean;
}

type SavedChoice = 'launch' | 'language' | 'tier' | 'worktrees' | 'repoOnly' | 'profiles' | 'cancel';

function openSaved(t: MenuTexts, catalog: PersonaCatalog, cwd: string, team: SavedScreen['team'], language: MenuLanguage): SavedScreen {
  const def: TeamDef = { ...team.def, members: numberMembers(team.def.members) };
  // As `rein team <name>` does, a language given on the way in wins over the team file's. A file that names none
  // leaves the answers in the language the person writes in.
  if (language.given) def.lang = normalizeLang(language.given);
  const pick = teamPickOf(cwd, team.name, process.env);
  // A profile is Claude Code's: one kept for a member from before it ran on another program is not used.
  for (const name of otherPrograms(def)) delete pick.byMember[name];
  const profileSteps = teamProfileSteps({ cwd, env: process.env, texts: t, screen: clackScreen(t) }, pick, () => onClaude(def), () => team.name);
  const hasProfiles = sessionProfiles(cwd, process.env).profiles.length > 0;
  return { t, catalog, cwd, team, def, shownLang: def.lang, pick, profileSteps, hasProfiles };
}

/** The team's file with what this screen changed, or undefined when nothing did. */
function editedTeam({ team, def, shownLang }: SavedScreen): TeamDef | undefined {
  const spoken = def.lang !== shownLang;
  const tier = (def.tier ?? DEFAULT_TIER) !== (team.def.tier ?? DEFAULT_TIER) ? def.tier : undefined;
  const worktrees = (def.worktrees !== false) !== (team.def.worktrees !== false) ? def.worktrees !== false : undefined;
  const repoOnly = Boolean(def.repoOnly) !== Boolean(team.def.repoOnly) ? Boolean(def.repoOnly) : undefined;
  if (!spoken && tier === undefined && worktrees === undefined && repoOnly === undefined) return undefined;
  const edited = changedTeam(team.def, { tier, worktrees });
  if (spoken && def.lang !== undefined) edited.lang = def.lang;
  if (spoken && def.lang === undefined) delete edited.lang;
  if (repoOnly === true) edited.repoOnly = true;
  if (repoOnly === false) delete edited.repoOnly;
  return edited;
}

/** Shows the team and asks what to do with it. */
function askSavedChoice({ t, catalog, cwd, team, def, pick, hasProfiles }: SavedScreen): Promise<SavedChoice | typeof BACK> {
  const words = t.team;
  const warnings = validateTeam(def, new Set(catalog.keys()), t.problems).concat(autoLines(t, def, { team: team.name, cwd, profile: teamPickFlags(pick) }));
  const shown = summary(t, def, cwd, `${runFolderName(cwd)}-${team.name}-NN`, warnings, catalog);
  const spoken = `\n${t.answers.summary(answerLanguage(t, def.lang))}`;
  const profiles = hasProfiles ? `\n${teamPickState(t, pick, sessionProfiles(cwd, process.env).first)}` : '';
  const inGit = 'base' in gitBase(cwd);
  const change = inGit ? `\n${t.summary.changeWorkplaceHow(words.changeWorkplace)}` : '';
  note(fold(`${shown}${spoken}${profiles}${change}`), t.summary.title);
  return choose<SavedChoice>(
    t,
    words.launch,
    [
      { value: 'launch', label: words.launchChoice },
      { value: 'language', label: t.answers.change },
      { value: 'tier', label: words.changeTier },
      ...(inGit ? [{ value: 'worktrees' as const, label: words.changeWorkplace, hint: def.worktrees === false ? words.worktreesOff : undefined }] : []),
      { value: 'repoOnly', label: words.repoOnly, hint: def.repoOnly ? words.repoOnlyOn : words.repoOnlyOff },
      ...(hasProfiles ? [{ value: 'profiles' as const, label: t.profileMenu.changeProfiles }] : []),
      { value: 'cancel', label: words.cancel, hint: words.cancelHint },
    ],
    'launch',
  );
}

async function changeSavedWorktrees(t: MenuTexts, def: TeamDef): Promise<void> {
  if (keepsWorktrees(t, def)) return;
  const on = await askWorktrees(t, def.worktrees !== false);
  if (on === true) delete def.worktrees;
  if (on === false) def.worktrees = false;
}

async function changeSavedLanguage(t: MenuTexts, def: TeamDef): Promise<void> {
  const picked = await askAnswerLanguage(t, def.lang);
  if (picked === undefined) delete def.lang;
  else if (picked !== BACK) def.lang = picked;
}

async function changeSaved({ t, catalog, def, pick, profileSteps }: SavedScreen, what: Exclude<SavedChoice, 'launch' | 'cancel'>): Promise<void> {
  if (what === 'language') {
    await changeSavedLanguage(t, def);
  } else if (what === 'tier') {
    const tier = await askTier(t, def, catalog, def.tier ?? DEFAULT_TIER);
    if (tier !== BACK) def.tier = tier;
  } else if (what === 'worktrees') {
    await changeSavedWorktrees(t, def);
  } else if (what === 'repoOnly') {
    const on = await askRepoOnly(t, def.repoOnly === true);
    if (on === true) def.repoOnly = true;
    if (on === false) delete def.repoOnly;
  } else {
    // Going back out of the steps leaves the pick as it was.
    const before = structuredClone(pick);
    if ((await walk(profileSteps)) === 'back') Object.assign(pick, before);
  }
}

/** The team's screen until the user launches or cancels it, and whether what they changed is to be saved. */
async function reviewSaved(screen: SavedScreen): Promise<{ decision: 'launch' | 'cancel'; after: SaveChoice } | typeof BACK> {
  for (;;) {
    const decision = await askSavedChoice(screen);
    if (decision === BACK) return BACK;
    if (decision !== 'launch' && decision !== 'cancel') {
      await changeSaved(screen, decision);
      continue;
    }
    if (!editedTeam(screen)) return { decision, after: 'none' };
    const answer = await askSave(screen.t, tildePath(screen.team.path, home()), decision === 'launch');
    // Back from the question: the team again, changes and all.
    if (answer !== BACK) return { decision, after: answer };
  }
}

/** Writes what is to be kept, and says what happens. */
function finishSaved(screen: SavedScreen, { decision, after }: { decision: 'launch' | 'cancel'; after: SaveChoice }): MenuResult {
  const { t, cwd, team, def, pick } = screen;
  const { name } = team;
  if (after === 'saveStart' || after === 'saveOnly') note(savedNote(t, saveTeam(name, editedTeam(screen)!, team.source, cwd), team.source === 'project'), t.team.savedTitle);
  const confirmed = decision === 'launch' && after !== 'saveOnly';
  outro(confirmed ? t.team.starting : t.team.notLaunched);
  const profile = teamPickFlags(pick);
  // The choices are written at the last step, in the private record of the project, never in the team's file.
  if (confirmed && profile) saveTeamProfileChoice(cwd, name, teamPickChoice(pick), process.env);
  // Turned on here, it is the user's own word, so the start does not ask again what the team's file would (ADR 0028).
  const chosen = def.repoOnly === true && team.def.repoOnly !== true;
  return {
    kind: 'start',
    def,
    name,
    confirmed,
    ...(profile ? { profile } : {}),
    ...(team.source === 'project' ? { projectFile: team.path } : {}),
    ...(chosen ? { repoOnlyChosen: true } : {}),
  };
}

async function savedFromMenu(t: MenuTexts, catalog: PersonaCatalog, cwd: string, { saved, firstUsable }: Offered, language: MenuLanguage): Promise<MenuResult | typeof BACK> {
  for (;;) {
    const name = await choose(t, t.team.saved, saved.map((team) => savedOption(t, team)), firstUsable?.name);
    if (name === BACK) return BACK;
    const team = saved.find((s) => s.name === name)!;
    // With none that can start, the cursor rests on a disabled team, and clack lets Enter take it.
    if (team.error !== undefined) continue;
    const screen = openSaved(t, catalog, cwd, team as SavedScreen['team'], language);
    const outcome = await reviewSaved(screen);
    if (outcome !== BACK) return finishSaved(screen, outcome);
  }
}

/**
 * Walks through picking or building a team: first what to do (resume, a saved team, a new one),
 * then that group's list. Esc goes one step back; on a first screen with nothing to go back to, it
 * throws `MenuCancelled`, as Ctrl+C does anywhere.
 * Shows no header: the caller opens with its own (`rein team`, or `rein` when reached from the main menu).
 */
export async function runTeamMenu(
  catalog: PersonaCatalog,
  cwd: string = process.cwd(),
  opts: TeamMenuOptions = {},
): Promise<MenuResult> {
  const language = opts.language ?? menuLanguage();
  const t = language.texts;
  // Teams that cannot start stay listed, disabled, with the reason.
  const saved = listTeams(cwd, undefined, new Set(catalog.keys()), t.problems);
  const offered: Offered = { saved, firstUsable: saved.find((t) => !t.error), running: runningHere(cwd), resumable: [...resumableHere(cwd), ...stoppedHere(cwd)] };

  for (;;) {
    const group = await askGroup(t, offered, opts.back);
    if (group === BACK) return { kind: 'back' };
    wordKeyHints(t, true);
    let result: MenuResult | typeof BACK;
    if (group === 'goBack') result = await goBackFromMenu(t, catalog, offered.running);
    else if (group === 'resume') result = await resumeFromMenu(t, catalog, offered.resumable);
    else if (group === 'saved') result = await savedFromMenu(t, catalog, cwd, offered, language);
    else result = await buildTeam(catalog, cwd, saved, language);
    if (result !== BACK) return result;
  }
}

/** The quota of what the user typed: its windows and its ceiling in dollars take the place of those there were. */
function typedQuota(text: string, current: QuotaOptions | undefined): QuotaOptions {
  const { usd, ...limits } = parseLimits(text);
  return withoutIdleMargins(normalizeQuota({ ...current, limits, usd: usd ?? undefined }));
}

/** The quota limit the user types, none for an empty answer; `BACK` leaves it as it was. */
async function askQuota(t: MenuTexts, current: QuotaOptions | undefined): Promise<QuotaOptions | undefined | typeof BACK> {
  const typed = await askStep(
    text({
      message: t.team.quotaFor,
      placeholder: '5h=80,7d=60,usd=20',
      ...(current ? { initialValue: quotaText(current) } : {}),
      validate: (input) => {
        try {
          if (input?.trim()) typedQuota(input.trim(), undefined);
          return undefined;
        } catch (err) {
          return t.team.badQuotaInput((err as Error).message);
        }
      },
    }),
    t,
  );
  if (typed === BACK) return BACK;
  return typed.trim() ? typedQuota(typed.trim(), current) : undefined;
}

/** What a persona declares for the team's language and cost tier; nothing for a persona that is not there. */
function declaredTuning(catalog: PersonaCatalog, persona: string, lang: string, tier: Tier | undefined): Tuning {
  const found = catalog.get(persona);
  return found ? personaTuning(found, lang, tier) : {};
}

/** The sessions a team starts with: the lead, then the members, each with what is set for it. */
function sessionsOf(def: TeamDef): { name: string; persona: string; program?: 'opencode'; model?: string; effort?: string; autocompact?: string }[] {
  return [{ name: 'lead', persona: LEAD_PERSONA, ...def.lead }, ...def.members];
}

/** The members a profile can be for. */
const onClaude = (def: TeamDef): TeamDef['members'] => numberMembers(def.members).filter((member) => member.program === undefined);

/** What each cost tier gives each session, resolved as createRun does: what is set for it wins in every tier. */
function tierTable(t: MenuTexts, def: TeamDef, catalog: PersonaCatalog): string {
  const lang = def.lang ?? DEFAULT_LANG;
  const team = { model: def.model, effort: def.effort };
  const rows = [
    [t.summary.columns.name, ...TIERS],
    ...sessionsOf(def).map((s) => [
      s.name,
      // The tier, and what is set for everyone, are Claude Code's.
      ...TIERS.map((tier) => s.program ??
        tuningCell(pickTuning({ model: s.model, effort: s.effort }, team, declaredTuning(catalog, s.persona, lang, tier))),
      ),
    ]),
  ];
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((row) => row[i]!.length)));
  const set = [def, ...sessionsOf(def).filter((s) => s.program === undefined)].some((s) => s.model ?? s.effort);
  return [
    ...rows.map((row) => row.map((cell, i) => cell.padEnd(widths[i]!)).join('  ').trimEnd()),
    ...(def.dynamic || set ? [''] : []),
    ...(def.dynamic ? [t.team.tierRecruits] : []),
    ...(set ? [t.team.tierExplicit] : []),
  ].join('\n');
}

/** A running team as the tier table reads a team: its sessions, with what was set by hand for each. */
function defOfRun(run: TeamRun): TeamDef {
  return {
    lead: { ...run.lead.pinned },
    members: activeMembers(run).map((m) => ({ name: m.name, persona: m.persona, ...(m.program ? { program: m.program.name, model: m.model } : m.pinned) })),
    lang: run.options.lang,
  };
}

/** The cost tier, under a table of what each one gives. */
async function askTier(t: MenuTexts, def: TeamDef, catalog: PersonaCatalog, current: Tier): Promise<Tier | typeof BACK> {
  note(tierTable(t, def, catalog), t.team.tierTable);
  return choose<Tier>(
    t,
    t.team.tier,
    TIERS.map((value) => ({ value, label: value, hint: value === DEFAULT_TIER ? t.team.tierDefault : undefined })),
    current,
  );
}

async function askRepoOnly(t: MenuTexts, current: boolean): Promise<boolean | typeof BACK> {
  return choose<boolean>(
    t,
    t.team.repoOnlyFor,
    [
      { value: false, label: t.team.repoOnlyNo },
      { value: true, label: t.team.repoOnlyYes },
    ],
    current,
  );
}

/** How every session of the team asks for permissions: the list a single session gets. */
async function askPermission(t: MenuTexts, current: PermissionMode): Promise<PermissionMode | typeof BACK> {
  return choose<PermissionMode>(
    t,
    t.session.permissions,
    PERMISSION_MODES.map((value) => ({ value, label: value, hint: t.session.permissionHints[value] })),
    current,
  );
}

async function askWorktrees(t: MenuTexts, current: boolean): Promise<boolean | typeof BACK> {
  return choose<boolean>(
    t,
    t.team.worktreesFor,
    [
      { value: true, label: t.team.worktreesOn, hint: t.team.worktreesOnHint },
      { value: false, label: t.team.worktreesOff, hint: t.team.worktreesOffHint },
    ],
    current,
  );
}

/** `5h=80,7d=60,usd=20`: the limits as the menu and the command line write them. */
const quotaText = (quota: QuotaOptions): string =>
  [...QUOTA_WINDOWS.filter((w) => quota.limits[w] !== undefined).map((w) => `${w}=${quota.limits[w]}`), ...(quota.usd === undefined ? [] : [`usd=${quota.usd}`])].join(',');

/** What to do with a saved team's changes; `none` while there is nothing to ask. */
type SaveChoice = 'saveStart' | 'startOnly' | 'saveOnly' | 'discard' | 'none';

/** Asked once, on the way out of a saved team that was changed (ADR 0010, section 4). */
async function askSave(t: MenuTexts, file: string, starting: boolean): Promise<SaveChoice | typeof BACK> {
  const words = t.team;
  const options: Choice<SaveChoice>[] = [
    ...(starting
      ? [
          { value: 'saveStart' as const, label: words.saveStart },
          { value: 'startOnly' as const, label: words.startOnly },
        ]
      : []),
    { value: 'saveOnly', label: words.saveOnly },
    ...(starting ? [] : [{ value: 'discard' as const, label: words.discardChanges }]),
  ];
  return choose<SaveChoice>(t, words.saveChanges(file), options, options[0]!.value);
}

/** How the sessions ask for permission. A member on another program has rein's own rules, whatever the mode (ADR 0021). */
function modeLine({ summary: words }: MenuTexts, { permission = 'yolo', members }: TeamDef): string {
  if (permission === 'yolo') return words.yolo;
  const mode = members.some((m) => m.program !== undefined) ? words.modeNotOpencode(permission) : words.mode(permission);
  return refusesPrompts(permission) ? `${mode} ${words.membersRefused}` : mode;
}

/** What the review says of auto mode when the sessions do not go straight to Anthropic; a settings file it cannot read stops the start itself. */
function autoLines(t: MenuTexts, def: TeamDef, place: Parameters<typeof startNotice>[1]): string[] {
  try {
    const notice = startNotice(def, place, process.env);
    return notice ? [notice.text(t)] : [];
  } catch {
    return [];
  }
}

/** The branch worktrees would be made from, or why the folder cannot have them. */
const gitBase = (cwd: string): WorktreeBase => worktreeBase(cwd, true, realPorts().git);

/** Where the members would work, in the words `rein team status` says it with, and why it cannot be chosen. */
function workplaceLines(t: MenuTexts, def: TeamDef, cwd: string): string[] {
  const base = gitBase(cwd);
  if (!('base' in base)) return [t.workplace.together(homePath(cwd), true), t.summary.noWorktrees[base.reason as Exclude<typeof base.reason, 'off'>]];
  if (def.worktrees === false) return [t.workplace.together(homePath(cwd), true)];
  let place: string;
  try {
    place = homePath(worktreesFolder(cwd, process.env).place);
  } catch (err) {
    if (!(err instanceof RefusedError)) throw err;
    return [saidIn(err, t)];
  }
  const needing = otherPrograms(def);
  return [t.workplace.apart(place, base.base, true), ...(needing.length ? [t.summary.worktreesNeeded(needing.join(', '))] : [])];
}

/** The team before it starts. The table's rows stay short enough for an 80-column terminal. */
function summary(t: MenuTexts, def: TeamDef, cwd: string, runPreview: string, warnings: string[], catalog: PersonaCatalog): string {
  const words = t.summary;
  let marked = false;
  // As createRun resolves it: the session's value, the team's, then the persona's (marked with *).
  const tuning = (s: ReturnType<typeof sessionsOf>[number]): string => {
    // Its model can be long, and nothing of the team's reaches it: it has a line of its own below.
    if (s.program) return s.program;
    const declared = declaredTuning(catalog, s.persona, def.lang ?? DEFAULT_LANG, def.tier);
    const field = (explicit: string | undefined, persona: string | undefined): string => {
      if (explicit) return explicit;
      if (!persona) return words.unset;
      marked = true;
      return `${persona}*`;
    };
    return `${field(s.model ?? def.model, declared.model)}·${field(s.effort ?? def.effort, declared.effort)}`;
  };
  const window = (own: string | undefined): string => resolveWindow(process.env, own, def.autocompact);
  const windowCell = (s: ReturnType<typeof sessionsOf>[number]): string => {
    if (s.program) return '–';
    return window(s.autocompact) === 'off' ? words.claudeWindow : shortWindow(window(s.autocompact));
  };
  const rows = [words.columns, ...sessionsOf(def).map((s) => ({ name: s.name, persona: s.persona, tuning: tuning(s), window: windowCell(s) }))];
  const width = (key: 'name' | 'persona' | 'tuning'): number => Math.max(...rows.map((r) => r[key].length));
  return [
    ...rows.map((r) => [r.name.padEnd(width('name')), r.persona.padEnd(width('persona')), r.tuning.padEnd(width('tuning')), r.window].join('  ')),
    '',
    words.tier(def.tier ?? DEFAULT_TIER),
    ...workplaceLines(t, def, cwd),
    ...(marked ? [words.personaMark] : []),
    ...def.members.filter((m) => m.program !== undefined).map((m) => words.onOpencode(m.name, [m.model, m.effort].filter(Boolean).join(' · '))),
    words.sessions(sessionNameFor(runPreview, words.namePlaceholder)),
    words.hosts,
    def.repoOnly ? words.repoOnly : words.notRepoOnly,
    ...(def.dynamic ? [dynamicSummary(t, def, window(def.dynamic.autocompact))] : []),
    modeLine(t, def),
    ...warnings,
  ].join('\n');
}

/** A resolved window as the menu writes it: 256000 as "256k", 1000000 as "1M"; "auto" and "off" as they are. */
function shortWindow(window: string): string {
  const tokens = parseAutocompact(window);
  if (typeof tokens !== 'number') return window;
  return tokens >= 1_000_000 ? `${tokens / 1_000_000}M` : `${tokens / 1000}k`;
}

function dynamicSummary(t: MenuTexts, def: TeamDef, window: string): string {
  const words = t.summary;
  const dynamic = def.dynamic!;
  const settings = [
    dynamic.model ?? def.model ?? words.recruitModel,
    dynamic.effort ?? def.effort ?? words.recruitEffort,
    window === 'off' ? words.recruitClaudeWindow : words.recruitWindow(shortWindow(window)),
  ].join(' · ');
  return [
    words.dynamic(dynamic.max ?? DEFAULT_DYNAMIC_MAX),
    words.recruits(dynamic.allow ? dynamic.allow.join(', ') : words.anyPersona, settings),
  ].join('\n');
}

/** The answers so far while building a team; `NONE` stands for "default". */
interface Draft {
  dynamic: boolean;
  members: string[];
  max: number;
  recruits: 'all' | 'some';
  allow: string[];
  /** What Claude answers in; absent: in the language the person writes in. */
  reply?: string;
  tier: Tier;
  /** Whether members that write code get a git worktree each (ADR 0005, section 8). */
  worktrees: boolean;
  /** Whether the team takes its context from its repository alone (ADR 0028). */
  repoOnly: boolean;
  permission: PermissionMode;
  /** The quota limit, when the user set one in the advanced options (ADR 0013). */
  quota?: QuotaOptions;
  /** Model, effort and window by who: 'everyone', 'lead', a member name or 'recruits'. */
  chosen: Record<string, SessionChoice>;
  name?: string;
  save: TeamSource | 'none';
}

/** What is set for `key`, as the advanced list shows it. */
function chosenHint(d: Draft, key: string): string | undefined {
  const { program, model, effort, autocompact } = d.chosen[key] ?? {};
  return [program, model, effort, autocompact && shortWindow(autocompact)].filter(Boolean).join(' · ') || undefined;
}

/** The definition the draft describes. */
function draftDef(d: Draft): TeamDef {
  const def = teamFromPersonas(d.members);
  if (d.reply !== undefined) def.lang = d.reply;
  def.tier = d.tier;
  if (!d.worktrees) def.worktrees = false;
  if (d.repoOnly) def.repoOnly = true;
  if (d.permission !== 'yolo') def.permission = d.permission;
  if (d.quota) def.quota = d.quota;
  if (d.dynamic) def.dynamic = { max: d.max, ...(d.recruits === 'some' ? { allow: [...d.allow] } : {}) };
  const set = (who: string): SessionChoice =>
    Object.fromEntries(Object.entries(d.chosen[who] ?? {}).filter(([, value]) => value !== NONE));
  Object.assign(def, set('everyone'));
  const lead = set('lead');
  if (Object.keys(lead).length) def.lead = lead;
  for (const member of def.members) Object.assign(member, set(member.name));
  // A recruit takes what is chosen for recruits, else for everyone, else its persona's or the defaults.
  if (def.dynamic) Object.assign(def.dynamic, set('recruits'));
  return def;
}

type Review = 'launch' | 'cancel' | 'kind' | 'members' | 'recruiting' | 'language' | 'tier' | 'workplace' | 'repoOnly' | 'advanced' | 'profiles' | 'name';

/**
 * Builds a new team step by step, then shows it for review: launch, change one part (only that
 * part is asked again) or cancel. `BACK` when the user goes back from the first step.
 */
async function buildTeam(
  catalog: PersonaCatalog,
  cwd: string,
  saved: SavedTeam[],
  language: MenuLanguage,
): Promise<MenuResult | typeof BACK> {
  const t = language.texts;
  const words = t.team;
  // A bad REIN_AUTOCOMPACT is refused here, before any question is answered.
  resolveWindow(process.env);
  const names = [...catalog.keys()];
  // The program is asked about only where the project already uses another one (ADR 0025).
  const otherProgram = usesOtherProgram(cwd, process.env);
  const variant = (persona: string, lang: string) => resolveVariant(catalog.get(persona)!, lang).variant;
  // The lead always leads, and the persona creator writes context with a person: members and recruits are the other personas.
  const personaOptions = () =>
    inListedOrder(names, (p) => p)
      .filter((p) => p !== LEAD_PERSONA && p !== CREATOR)
      .map((p) => {
        const found = variant(p, language.lang);
        const description = interfaceDescription(p, found, t.personaDescriptions);
        return { value: p, label: `${p}${t.personaSource[found.source]}`, hint: description || undefined };
      });
  /**
   * Picks personas. With `required`, asks again until one is picked: clack's own refusal is
   * always in English.
   */
  const pickPersonas = async (message: string, initialValues: string[], required: boolean): Promise<string[] | typeof BACK> => {
    let prompt = message;
    for (;;) {
      const picked = await askStep(
        multiselect<string>({ message: prompt, options: personaOptions(), initialValues, required: false, maxItems: 10 }),
        t,
      );
      if (picked === BACK || picked.length || !required) return picked;
      prompt = `${message}: ${words.pickOne}`;
    }
  };

  const d: Draft = {
    dynamic: false,
    members: [],
    max: DEFAULT_DYNAMIC_MAX,
    recruits: 'all',
    allow: [],
    reply: language.given === undefined ? undefined : normalizeLang(language.given),
    tier: DEFAULT_TIER,
    worktrees: true,
    repoOnly: false,
    permission: 'yolo',
    chosen: {},
    save: defaultTeamSource(cwd),
  };

  /** The language of rein's messages of the team and of its persona texts: the one chosen for the answers, else the menu's. */
  const textLang = (): string => d.reply ?? language.lang;

  const drawn = drawnName(cwd);
  // Claude's name ideas, asked for as soon as the members are known so they are ready by the name step.
  // A dynamic team's members are not known yet, so it has rein's own names only.
  let ideas: { key: string; names: Promise<string[]> } | undefined;
  // Looking at the folder can run `claude auth status`, which waits: it is asked once per language, not at each call.
  let account: { lang: string; pending: string | undefined } | undefined;
  const claudeNames = (): Promise<string[]> => {
    if (d.dynamic) return Promise.resolve([]);
    // They go to the account of the Claude Code folder, after the stops and the question of `rein team` (ADR 0012, section 10):
    // while one of them is still to come, rein's own ideas do.
    const lang = textLang();
    if (account?.lang !== lang) account = { lang, pending: describeTeamAccount(realPorts(), { kind: 'new', cwd, lang }) };
    if (account.pending !== undefined) return Promise.resolve([]);
    // They go where the team will (ADR 0018): the profile it would start with, found without a question; when that cannot be, rein's own ideas do.
    let profile;
    try {
      profile = ideasProfile(cwd, process.env, teamPickFlags(pick) ?? {}, t);
    } catch {
      return Promise.resolve([]);
    }
    const key = `${d.members.join(',')}|${profile?.name ?? ''}`;
    if (ideas?.key !== key) {
      ideas = {
        key,
        names: suggestNamesWithClaude(
          claudeBin(),
          { cwd, members: d.members.map((persona) => ({ persona, description: variant(persona, DEFAULT_LANG).description })) },
          undefined,
          profile,
        ),
      };
    }
    return ideas.names;
  };

  const maxChoices = (): number[] => {
    const choices = MAX_CHOICES.filter((n) => n >= d.members.length);
    return choices.length ? choices : [d.members.length];
  };

  const kindStep: Step = async () => {
    const kind = await choose<'fixed' | 'dynamic'>(
      t,
      words.build,
      [
        { value: 'fixed', label: words.fixed, hint: words.fixedHint },
        { value: 'dynamic', label: words.dynamicKind },
      ],
      d.dynamic ? 'dynamic' : 'fixed',
    );
    if (kind === BACK) return 'back';
    d.dynamic = kind === 'dynamic';
    return 'next';
  };

  const membersStep: Step = async () => {
    const picked = await pickPersonas(d.dynamic ? words.startingMembers : words.members, d.members, !d.dynamic);
    if (picked === BACK) return 'back';
    d.members = picked;
    void claudeNames();
    return 'next';
  };

  const maxStep: Step = async () => {
    if (!d.dynamic) return 'skip';
    const choices = maxChoices();
    const usual = choices.includes(DEFAULT_DYNAMIC_MAX) ? DEFAULT_DYNAMIC_MAX : choices[0];
    const max = await choose(
      t,
      words.max,
      choices.map((n) => ({ value: n, label: String(n), hint: n === DEFAULT_DYNAMIC_MAX ? words.maxDefault : undefined })),
      choices.includes(d.max) ? d.max : usual,
    );
    if (max === BACK) return 'back';
    d.max = max;
    return 'next';
  };
  /** The limit again, only when the starting members no longer fit under it. */
  const maxIfExceeded: Step = async (returning) => (d.dynamic && d.members.length > d.max ? maxStep(returning) : 'skip');

  const recruitsStep: Step = async () => {
    if (!d.dynamic) return 'skip';
    const which = await choose<'all' | 'some'>(
      t,
      words.recruits,
      [
        { value: 'all', label: words.anyPersona },
        { value: 'some', label: words.choosePersonas },
      ],
      d.recruits,
    );
    if (which === BACK) return 'back';
    d.recruits = which;
    return 'next';
  };

  const allowStep: Step = async () => {
    if (!d.dynamic || d.recruits !== 'some') return 'skip';
    const picked = await pickPersonas(words.allowed, d.allow, true);
    if (picked === BACK) return 'back';
    d.allow = picked;
    return 'next';
  };

  const replyStep: Step = async () => {
    const picked = await askAnswerLanguage(t, d.reply);
    if (picked === BACK) return 'back';
    d.reply = picked;
    return 'next';
  };

  /** What the NONE option of a model or effort question says, for `key`. */
  const unset = (key: string, field: 'model' | 'effort', persona: Tuning): string => {
    const everyone = d.chosen.everyone?.[field];
    if (key !== 'everyone' && everyone) return words.sameAsEveryone(everyone);
    // 'everyone' and recruits stand for several personas.
    return key === 'everyone' || key === 'recruits' ? words.eachPersonaDefault : t.defaultValue(persona[field]);
  };

  const tuningQuestion = (key: string, who: string, field: 'model' | 'effort', persona: Tuning = {}): Step => async () => {
    const choices = field === 'model' ? MODEL_CHOICES : EFFORT_CHOICES;
    const value = await choose(
      t,
      field === 'model' ? words.modelFor(who) : words.effortFor(who),
      choices.map((v) => ({ value: v, label: v === NONE ? unset(key, field, persona) : v })),
      d.chosen[key]?.[field] ?? NONE,
    );
    if (value === BACK) return 'back';
    d.chosen[key] = { ...d.chosen[key], [field]: value };
    return 'next';
  };

  const windowQuestion = (key: string, who: string): Step => async () => {
    const fallback = resolveWindow(process.env, key === 'everyone' ? undefined : d.chosen.everyone?.autocompact || undefined);
    const inherited = key === 'everyone' ? words.windowDefault(shortWindow(fallback)) : words.sameAsEveryone(shortWindow(fallback));
    const current = d.chosen[key]?.autocompact ?? NONE;
    // A size typed before stays in the list.
    const sizes = current === NONE || WINDOW_CHOICES.includes(current) ? WINDOW_CHOICES : [...WINDOW_CHOICES, current];
    const message = words.windowFor(who);
    for (;;) {
      let value = await choose(
        t,
        message,
        [
          { value: NONE, label: inherited },
          ...sizes.map((v) => ({ value: v, label: shortWindow(v), hint: v === 'off' ? words.windowOffHint : undefined })),
          { value: OTHER_WINDOW, label: words.otherWindow },
        ],
        current,
      );
      if (value === BACK) return 'back';
      if (value === OTHER_WINDOW) {
        const typed = await askStep(
          text({
            message,
            placeholder: '300k',
            validate: (input) => {
              try {
                parseWindow(input ?? '', who);
                return undefined;
              } catch {
                return words.badWindow((input ?? '').trim(), who);
              }
            },
          }),
          t,
        );
        // Back from the typed size: the list again.
        if (typed === BACK) continue;
        value = parseWindow(typed, who);
      }
      d.chosen[key] = { ...d.chosen[key], autocompact: value };
      return 'next';
    }
  };

  /** Asked in a git repository, unless a member needs worktrees: the summary says where they work either way. */
  const workplaceStep: Step = async () => {
    const def = draftDef(d);
    if (!('base' in gitBase(cwd)) || otherPrograms(def).length > 0) return 'skip';
    const on = await askWorktrees(t, d.worktrees);
    if (on === BACK) return 'back';
    d.worktrees = on;
    // What was chosen for a member no longer in the team would come back with it.
    if (!on) d.chosen = Object.fromEntries(Object.entries(d.chosen).filter(([, choice]) => choice.program === undefined));
    return 'next';
  };

  const tierStep: Step = async () => {
    const tier = await askTier(t, draftDef(d), catalog, d.tier);
    if (tier === BACK) return 'back';
    d.tier = tier;
    return 'next';
  };

  /**
   * The list of what advanced options can set, until "Done": the model, effort and window of
   * everyone, of each session and of recruits.
   */
  const advancedList = async (): Promise<'done' | 'back'> => {
    const entries = [
      { key: 'everyone', who: words.who.everyone, label: words.entry.everyone, persona: {} as Tuning },
      { key: 'lead', who: words.who.lead, label: words.entry.lead, persona: declaredTuning(catalog, LEAD_PERSONA, textLang(), d.tier) },
      ...teamFromPersonas(d.members).members.map((m) => ({
        key: m.name,
        who: m.name,
        label: m.name,
        persona: declaredTuning(catalog, m.persona, textLang(), d.tier),
      })),
      ...(d.dynamic ? [{ key: 'recruits', who: words.who.recruits, label: words.entry.recruits, persona: {} as Tuning }] : []),
    ];
    for (;;) {
      const picked = await choose<string>(
        t,
        words.setWhich,
        [
          { value: 'done', label: words.done },
          { value: 'permission', label: t.session.permissions, hint: d.permission },
          { value: 'quota', label: words.quotaEntry, hint: d.quota ? quotaText(d.quota) : undefined },
          ...entries.map(({ key, label }) => ({
            value: key,
            label,
            hint: chosenHint(d, key) ?? (key === 'everyone' ? words.everyoneHint : undefined),
          })),
        ],
        'done',
        10,
      );
      if (picked === BACK) return 'back';
      if (picked === 'done') return 'done';
      await editSetting(picked, entries);
    }
  };

  /** The questions of one session or group: a member's program first, where the project uses another. */
  const questionsOf = ({ key, who, persona }: { key: string; who: string; persona: Tuning }): Step[] => {
    const usual = [
      ...(['model', 'effort'] as const).map((field) => tuningQuestion(key, who, field, persona)),
      windowQuestion(key, who),
    ];
    const member = draftDef(d).members.find((m) => m.name === key);
    if (!otherProgram || member === undefined || needsClaudeCode(member.persona)) return usual;
    const set = (chosen: SessionChoice): void => {
      d.chosen[key] = chosen;
    };
    return memberQuestions(t, { who, get: () => d.chosen[key] ?? {}, set }, d.worktrees, usual);
  };

  /** One line of that list: the permission mode, the quota limit, or the program, model, effort and window of who it names. */
  const editSetting = async (picked: string, entries: { key: string; who: string; persona: Tuning }[]): Promise<void> => {
    if (picked === 'permission') {
      const mode = await askPermission(t, d.permission);
      if (mode !== BACK) d.permission = mode;
      return;
    }
    if (picked === 'quota') {
      const quota = await askQuota(t, d.quota);
      if (quota !== BACK) d.quota = quota;
      return;
    }
    const entry = entries.find((e) => e.key === picked)!;
    // Going back out of an entry leaves it as it was.
    const before = structuredClone(d.chosen);
    if ((await walk(questionsOf(entry))) === 'back') d.chosen = before;
    if (d.chosen[picked]?.program) delete pick.byMember[picked];
  };

  /** Closed unless the user opens it. */
  const advancedStep: Step = async () => {
    for (;;) {
      const open = await choose<'skip' | 'open'>(
        t,
        words.advanced,
        [
          { value: 'skip', label: words.skip },
          { value: 'open', label: words.open, hint: words.openHint },
        ],
        'skip',
      );
      if (open === BACK) return 'back';
      if (open === 'skip' || (await advancedList()) === 'done') return 'next';
    }
  };

  const nameStep: Step = async () => {
    const name = await chooseName(t, draftDef(d), saved, claudeNames(), drawn, d.name);
    if (name === BACK) return 'back';
    d.name = name;
    return 'next';
  };

  const saveStep: Step = async () => {
    const where = await choose<TeamSource | 'none'>(
      t,
      words.save(d.name!),
      [
        // The default comes first.
        ...(
          [
            { value: 'project', label: words.saveProject, hint: words.saveProjectHint },
            { value: 'user', label: words.saveUser, hint: words.saveUserHint(sourceDir('user')) },
          ] as const
        ).toSorted((a, b) => Number(b.value === d.save) - Number(a.value === d.save)),
        { value: 'none', label: words.saveNone, hint: words.saveNoneHint },
      ],
      d.save,
    );
    if (where === BACK) return 'back';
    d.save = where;
    return 'next';
  };

  const pick: TeamPick = { byMember: {} };
  const profileSteps = teamProfileSteps({ cwd, env: process.env, texts: t, screen: clackScreen(t) }, pick, () => onClaude(draftDef(d)), () => d.name ?? drawn.name);
  const hasProfiles = sessionProfiles(cwd, process.env).profiles.length > 0;

  const repoOnlyStep: Step = async () => {
    const on = await askRepoOnly(t, d.repoOnly);
    if (on === BACK) return 'back';
    d.repoOnly = on;
    return 'next';
  };

  /** What the review offers to change, each with the steps it asks again. */
  const changes = (): { value: Review; label: string; hint?: string; steps: Step[] }[] => [
    // The dynamic steps skip themselves when the team becomes fixed.
    { value: 'kind', label: words.changeKind, steps: [kindStep, membersStep, maxStep, recruitsStep, allowStep] },
    {
      value: 'members',
      label: d.dynamic ? words.changeStartingMembers : words.changeMembers,
      steps: [membersStep, maxIfExceeded],
    },
    ...(d.dynamic ? [{ value: 'recruiting' as const, label: words.changeRecruiting, steps: [maxStep, recruitsStep, allowStep] }] : []),
    { value: 'language', label: t.answers.change, steps: [replyStep] },
    { value: 'tier', label: words.changeTier, steps: [tierStep] },
    ...('base' in gitBase(cwd)
      ? [{ value: 'workplace' as const, label: words.changeWorkplace, steps: [async (returning: boolean) => (keepsWorktrees(t, draftDef(d)) ? 'next' : workplaceStep(returning))] }]
      : []),
    { value: 'repoOnly', label: words.repoOnly, hint: d.repoOnly ? words.repoOnlyOn : words.repoOnlyOff, steps: [repoOnlyStep] },
    {
      value: 'advanced',
      label: words.changeAdvanced,
      steps: [async () => ((await advancedList()) === 'done' ? 'next' : 'back')],
    },
    ...(hasProfiles ? [{ value: 'profiles' as const, label: t.profileMenu.changeProfiles, steps: profileSteps }] : []),
    { value: 'name', label: words.changeName, steps: [nameStep, saveStep] },
  ];

  let decision: 'launch' | 'cancel' | undefined;
  /** The team as the review shows it. */
  const showReview = (): void => {
    const def = draftDef(d);
    let saving: string = words.notSaved;
    if (d.save !== 'none') saving = d.save === 'project' ? words.willSaveProject(d.name!) : words.willSaveUser(d.name!, sourceDir('user'));
    const warnings = validateTeam(def, new Set(catalog.keys()), t.problems).concat(autoLines(t, def, { team: d.name!, cwd, profile: teamPickFlags(pick) }));
    const shown = summary(t, def, cwd, `${runFolderName(cwd)}-${d.name}-NN`, warnings, catalog);
    const profiles = hasProfiles ? `\n${teamPickState(t, pick, sessionProfiles(cwd, process.env).first)}` : '';
    note(fold(`${shown}\n${t.answers.summary(answerLanguage(t, d.reply))}${profiles}\n${saving}`), t.summary.title);
  };

  const reviewStep: Step = async () => {
    for (;;) {
      showReview();
      const options = changes();
      const picked = await choose<Review>(
        t,
        words.launch,
        [
          { value: 'launch', label: words.launchChoice },
          ...options.map(({ value, label, hint }) => ({ value, label, hint })),
          { value: 'cancel', label: words.cancel, hint: d.save === 'none' ? words.cancelHint : words.cancelSavedHint },
        ],
        'launch',
      );
      if (picked === BACK) return 'back';
      if (picked === 'launch' || picked === 'cancel') {
        decision = picked;
        return 'next';
      }
      // Going back out of a change leaves the team as it was before it.
      const before = structuredClone(d);
      if ((await walk(options.find((o) => o.value === picked)!.steps)) === 'back') Object.assign(d, before);
    }
  };

  const steps = [kindStep, membersStep, maxStep, recruitsStep, allowStep, replyStep, workplaceStep, tierStep, advancedStep, ...profileSteps, nameStep, saveStep, reviewStep];
  if ((await walk(steps)) === 'back') return BACK;

  const def = draftDef(d);
  const name = d.name!;
  if (d.save !== 'none') note(savedNote(t, saveTeam(name, def, d.save, cwd), d.save === 'project' && d.save !== defaultTeamSource(cwd)), words.savedTitle);
  const confirmed = decision === 'launch';
  outro(confirmed ? words.starting : words.notLaunched);
  const profile = teamPickFlags(pick);
  if (confirmed && profile) saveTeamProfileChoice(cwd, name, teamPickChoice(pick), process.env);
  return { kind: 'start', def, name, confirmed, ...(profile ? { profile } : {}) };
}

/** The random name offered for a team being built: the same one until another is drawn. */
interface DrawnName {
  name: string;
  again: () => void;
}

function drawnName(cwd: string): DrawnName {
  const taken = takenTeamNames(cwd);
  const drawn: DrawnName = {
    name: randomTeamName(taken),
    again: () => {
      drawn.name = randomTeamName(new Set([...taken, drawn.name]));
    },
  };
  return drawn;
}

/**
 * Team name: a random one, which is the default, then Claude's suggestions and rein's own, or one the user types.
 * `current`, the one chosen before, comes first when set.
 */
async function chooseName(
  t: MenuTexts,
  def: TeamDef,
  saved: SavedTeam[],
  claudeNames: Promise<string[]>,
  drawn: DrawnName,
  current?: string,
): Promise<string> {
  let pending = true;
  void claudeNames.then(() => (pending = false));
  await Promise.resolve();
  // Esc on the wait goes back a step; the ideas keep coming, for when the user returns.
  const fromClaude = pending
    ? await waitStep(claudeNames, t.team.nameIdeas, (names) => (names.length ? t.team.ideasReady : t.team.noIdeas), t)
    : await claudeNames;
  if (fromClaude === BACK) return BACK;

  const savedNames = new Set(saved.map((t) => t.name));
  const local = def.dynamic ? ['dynamic', ...suggestTeamNames(def)] : suggestTeamNames(def);
  const fromClaudeSet = new Set(fromClaude);
  const hintOf = (value: string): string | undefined => {
    if (savedNames.has(value)) return t.team.nameTaken;
    if (value === drawn.name) return t.team.nameRandom;
    return fromClaudeSet.has(value) ? t.team.nameFromClaude : undefined;
  };
  // What is chosen when the list opens: the draw just asked for, else the name chosen before, else the random one.
  let preset = current ?? drawn.name;
  for (;;) {
    const suggestions = [...new Set([...(current ? [current] : []), drawn.name, ...fromClaude, ...local])];
    const chosen = await choose(
      t,
      t.team.name,
      [
        ...suggestions.map((value) => ({
          value,
          label: value,
          hint: hintOf(value),
        })),
        { value: DRAW_NAME, label: t.team.drawName },
        { value: OTHER_NAME, label: t.team.otherName },
      ],
      preset,
      10,
    );
    if (chosen === DRAW_NAME) {
      drawn.again();
      preset = drawn.name;
      continue;
    }
    if (chosen !== OTHER_NAME) return chosen;
    const typed = await askStep(
      text({
        message: t.team.typeName,
        placeholder: preset,
        validate: (value) => {
          const v = (value ?? '').trim();
          if (!isValidName(v)) return t.team.badName;
          if (RESERVED_TEAM_NAMES.has(v)) return t.team.reservedName(v);
          return undefined;
        },
      }),
      t,
    );
    // Back from the typed name: the suggestions again.
    if (typed !== BACK) return typed.trim();
  }
}
