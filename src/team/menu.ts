import { multiselect, note, outro, select, spinner, text, type Option } from '@clack/prompts';
import { ask, defaultLabel, EFFORT_CHOICES, LANG_LABELS, MODEL_CHOICES, NONE } from '../interactive.js';
import { claudeBin } from '../launch.js';
import { DEFAULT_LANG } from '../options.js';
import { personaTuning, resolveVariant, sourceTag, type PersonaCatalog, type Tuning } from '../personas.js';
import {
  COORDINATOR_NAME,
  DEFAULT_COORDINATOR,
  isValidName,
  listTeams,
  numberMembers,
  RESERVED_TEAM_NAMES,
  DEFAULT_DYNAMIC_MAX,
  saveTeam,
  suggestTeamNames,
  teamFromPersonas,
  validateTeam,
  type SavedTeam,
  type TeamDef,
  type TeamSource,
} from './definition.js';
import { resumableHere, resumeHint } from './commands.js';
import { suggestNamesWithClaude } from './names.js';
import { runFolderName, sessionNameFor, type TeamRun } from './registry.js';

export type MenuResult =
  | {
      kind: 'start';
      def: TeamDef;
      /** Team name for the run id (`<folder>-<name>-NN`). */
      name: string;
      confirmed: boolean;
      /** The saved team's file, when it is a project team. */
      projectFile?: string;
    }
  /** Bring back a team of this folder: nothing new is created, so there is no confirmation. */
  | { kind: 'resume'; run: TeamRun }
  /** "← Back" on the first screen: the caller shows its own previous step (only offered when asked for). */
  | { kind: 'back' };

export interface TeamMenuOptions {
  /** Offer "← Back" on the first screen, to return to the caller's menu. */
  back?: boolean;
}

/** The value of the "← Back" option every select of the menu ends with. */
export const BACK = '\u0000back';
const BACK_OPTION = { value: BACK, label: '← Back' };
/** Choices for the dynamic limit in the menu. */
const MAX_CHOICES = [2, 4, 6, 8, 10, 12];
const OTHER_NAME = '\u0000other';

/** Where a saved team lives: a short tag for its label, the folder for its hint. */
const SOURCES: Record<TeamSource, { tag: string; where: string }> = {
  project: { tag: 'project', where: '.rein/teams' },
  user: { tag: 'yours', where: '~/.config/rein/teams' },
};

type Group = 'resume' | 'saved' | 'build';

interface Choice<T> {
  value: T;
  label: string;
  hint?: string;
  disabled?: boolean;
}

/** A select that ends with "← Back": the answer, or `BACK`. */
async function choose<T>(message: string, options: Choice<T>[], initialValue?: T, maxItems?: number): Promise<T | typeof BACK> {
  return ask(
    select<T | typeof BACK>({
      message,
      options: [...options, BACK_OPTION] as Option<T | typeof BACK>[],
      ...(initialValue !== undefined ? { initialValue } : {}),
      ...(maxItems ? { maxItems } : {}),
    }),
  );
}

/**
 * Walks through picking or building a team: first what to do (resume, a saved team, a new one),
 * then that group's list. Every select has "← Back"; Esc or Ctrl+C throw `MenuCancelled`.
 * Shows no header: the caller opens with its own (`rein team`, or `rein` when reached from the main menu).
 */
export async function runTeamMenu(
  catalog: PersonaCatalog,
  cwd: string = process.cwd(),
  opts: TeamMenuOptions = {},
): Promise<MenuResult> {
  // Teams that cannot start stay listed, disabled, with the reason.
  const saved = listTeams(cwd, undefined, new Set(catalog.keys()));
  const firstUsable = saved.find((t) => !t.error);
  const resumable = resumableHere(cwd);

  let group: Group | undefined;
  for (;;) {
    if (group === undefined) {
      const groups: Choice<Group>[] = [];
      if (resumable.length) {
        groups.push({ value: 'resume', label: 'Resume a team', hint: `${resumable.length} in this folder can be resumed` });
      }
      // Shown even when none can start, so the invalid ones and their reasons stay reachable.
      if (saved.length) {
        groups.push({ value: 'saved', label: 'Start a saved team', hint: firstUsable ? saved.map((t) => t.name).join(', ') : 'none of them can start' });
      }
      groups.push({ value: 'build', label: 'Build a new team', hint: 'pick the coordinator and members' });
      const initial: Group = resumable.length ? 'resume' : firstUsable ? 'saved' : 'build';
      const picked = await ask(
        select<Group | typeof BACK>({
          message: 'Team',
          options: [...groups, ...(opts.back ? [BACK_OPTION] : [])] as Option<Group | typeof BACK>[],
          initialValue: initial,
        }),
      );
      if (picked === BACK) return { kind: 'back' };
      group = picked;
      continue;
    }

    if (group === 'resume') {
      const id = await choose(
        'Resume a team',
        resumable.map((r) => ({ value: r.run, label: r.run, hint: resumeHint(r) })),
        resumable[0]!.run,
      );
      if (id === BACK) {
        group = undefined;
        continue;
      }
      const run = resumable.find((r) => r.run === id)!;
      outro(`Resuming team ${run.run}…`);
      return { kind: 'resume', run };
    }

    if (group === 'saved') {
      const name = await choose(
        'Start a saved team',
        saved.map((t) => ({
          value: t.name,
          label: `${t.name} · ${SOURCES[t.source].tag}`,
          hint: [
            SOURCES[t.source].where,
            t.error
              ? `invalid: ${t.error}`
              : [t.def.dynamic ? 'dynamic' : '', t.def.members.map((m) => m.name).join(', ')].filter(Boolean).join(' · '),
          ]
            .filter(Boolean)
            .join(' · '),
          disabled: t.error !== undefined,
        })),
        firstUsable?.name,
      );
      if (name === BACK) {
        group = undefined;
        continue;
      }
      const team = saved.find((t) => t.name === name)!;
      const def = { ...team.def, members: numberMembers(team.def.members) };
      note(summary(def, `${runFolderName(cwd)}-${name}-NN`, validateTeam(def, new Set(catalog.keys())), catalog), 'Team');
      const decision = await choose<'launch' | 'cancel'>(
        'Launch?',
        [
          { value: 'launch', label: 'Launch' },
          { value: 'cancel', label: 'Cancel', hint: 'nothing starts' },
        ],
        'launch',
      );
      if (decision === BACK) continue;
      const confirmed = decision === 'launch';
      outro(confirmed ? 'Starting the team…' : 'Not launched.');
      return { kind: 'start', def, name, confirmed, ...(team.source === 'project' ? { projectFile: team.path } : {}) };
    }

    const built = await buildTeam(catalog, cwd, saved);
    if (built === BACK) {
      group = undefined;
      continue;
    }
    return built;
  }
}

/** What a persona declares for the team's language; nothing for a persona that is not there. */
function declaredTuning(catalog: PersonaCatalog, persona: string, lang: string): Tuning {
  const found = catalog.get(persona);
  return found ? personaTuning(found, lang) : {};
}

function summary(def: TeamDef, runPreview: string, warnings: string[], catalog: PersonaCatalog): string {
  // As createRun resolves it: the session's value, the team's, then the persona's.
  const tuning = (s: { persona: string; model?: string; effort?: string }): string => {
    const declared = declaredTuning(catalog, s.persona, def.lang ?? DEFAULT_LANG);
    const field = (explicit: string | undefined, persona: string | undefined, unset: string) =>
      explicit ?? (persona ? `${persona} (persona default)` : unset);
    return [field(s.model ?? def.model, declared.model, 'default model'), field(s.effort ?? def.effort, declared.effort, 'default effort')].join(' · ');
  };
  const rows = [
    {
      name: 'coordinator',
      persona: def.coordinator.persona,
      session: sessionNameFor(runPreview, COORDINATOR_NAME),
      tuning: tuning(def.coordinator),
      where: 'this terminal',
    },
    ...def.members.map((m) => ({
      name: m.name,
      persona: m.persona,
      session: sessionNameFor(runPreview, m.name),
      tuning: tuning(m),
      where: 'background',
    })),
  ];
  const width = (key: 'name' | 'persona' | 'session' | 'tuning'): number => Math.max(...rows.map((r) => r[key].length));
  return [
    ...rows.map((r) =>
      [
        r.name.padEnd(width('name')),
        r.persona.padEnd(width('persona')),
        r.session.padEnd(width('session')),
        r.tuning.padEnd(width('tuning')),
        r.where,
      ].join('  '),
    ),
    '',
    ...(def.dynamic ? [dynamicSummary(def)] : []),
    (def.permission ?? 'yolo') === 'yolo'
      ? 'Every session runs in yolo mode: Claude edits files and runs commands without asking.'
      : `Every session runs in ${def.permission} mode.`,
    ...warnings,
  ].join('\n');
}

function dynamicSummary(def: TeamDef): string {
  const dynamic = def.dynamic!;
  const recruits = [
    dynamic.model ?? def.model ?? "persona's or Claude Code's default model",
    dynamic.effort ?? def.effort ?? "persona's or Claude Code's default effort",
  ].join(' · ');
  return [
    `Dynamic: the coordinator recruits and removes members, up to ${dynamic.max ?? DEFAULT_DYNAMIC_MAX} active at once.`,
    `Recruits: ${dynamic.allow ? dynamic.allow.join(', ') : 'any persona'} (${recruits}).`,
  ].join('\n');
}

/** One step of a walk: it asks, and moves on, back, or is skipped (it does not apply). */
type StepResult = 'next' | 'back' | 'skip';
/** `returning` is true when the user came back to this step from the next one. */
type Step = (returning: boolean) => Promise<StepResult>;

/**
 * Runs `steps` in order. "Back" returns to the last step that asked something (skipped steps are
 * passed over); back from the first one ends the walk with 'back'. `fromEnd` starts on the last
 * step, as if every earlier one had been asked: how a walk nested in a step is returned to.
 */
async function walk(steps: Step[], fromEnd = false): Promise<'done' | 'back'> {
  const asked: number[] = fromEnd ? steps.slice(0, -1).map((_, i) => i) : [];
  let i = fromEnd ? steps.length - 1 : 0;
  let returning = false;
  while (i < steps.length) {
    const result = await steps[i]!(returning);
    returning = result === 'back';
    if (result === 'back') {
      const previous = asked.pop();
      if (previous === undefined) return 'back';
      i = previous;
    } else {
      if (result === 'next') asked.push(i);
      i++;
    }
  }
  return 'done';
}

type TuningChoice = { model: string; effort: string };

/** The answers so far while building a team; `NONE` stands for "default". */
interface Draft {
  dynamic: boolean;
  coordinator: string;
  members: string[];
  max: number;
  recruits: 'all' | 'some';
  allow: string[];
  lang: string;
  perSession: 'same' | 'each';
  /** Model and effort by who: 'everyone', 'coordinator', a member name or 'recruits'. */
  tuning: Record<string, TuningChoice>;
  name?: string;
  save: TeamSource | 'none';
}

/** The definition the draft describes. */
function draftDef(d: Draft): TeamDef {
  const def = teamFromPersonas(d.members, d.coordinator);
  def.lang = d.lang;
  if (d.dynamic) def.dynamic = { max: d.max, ...(d.recruits === 'some' ? { allow: [...d.allow] } : {}) };
  const set = (who: string): { model?: string; effort?: string } => {
    const t = d.tuning[who];
    return { ...(t?.model ? { model: t.model } : {}), ...(t?.effort ? { effort: t.effort } : {}) };
  };
  if (d.perSession === 'same') {
    Object.assign(def, set('everyone'));
  } else {
    Object.assign(def.coordinator, set('coordinator'));
    for (const member of def.members) Object.assign(member, set(member.name));
  }
  // Recruits follow the team's model and effort, else their persona's; chosen per session, the team has none of its own.
  if (def.dynamic) Object.assign(def.dynamic, set('recruits'));
  return def;
}

type Review = 'launch' | 'cancel' | 'kind' | 'members' | 'recruiting' | 'language' | 'tuning' | 'name';

/**
 * Builds a new team step by step, then shows it for review: launch, change one part (only that
 * part is asked again) or cancel. `BACK` when the user goes back from the first step.
 */
async function buildTeam(catalog: PersonaCatalog, cwd: string, saved: SavedTeam[]): Promise<MenuResult | typeof BACK> {
  const names = [...catalog.keys()];
  const description = (persona: string): string => resolveVariant(catalog.get(persona)!, DEFAULT_LANG).variant.description;
  const label = (persona: string): string =>
    `${persona}${sourceTag(resolveVariant(catalog.get(persona)!, DEFAULT_LANG).variant.source)}`;
  const personaOptions = (except?: string) =>
    names.filter((p) => p !== except).map((p) => ({ value: p, label: label(p), hint: description(p) || undefined }));

  const d: Draft = {
    dynamic: false,
    coordinator: names.includes(DEFAULT_COORDINATOR) ? DEFAULT_COORDINATOR : names[0]!,
    members: [],
    max: DEFAULT_DYNAMIC_MAX,
    recruits: 'all',
    allow: [],
    lang: DEFAULT_LANG,
    perSession: 'same',
    tuning: {},
    save: 'user',
  };

  // Claude's name ideas, asked for as soon as the members are known so they are ready by the name step.
  // A dynamic team's members are not known yet, so it goes by "dynamic" and rein's own ideas.
  let ideas: { key: string; names: Promise<string[]> } | undefined;
  const claudeNames = (): Promise<string[]> => {
    if (d.dynamic) return Promise.resolve([]);
    const key = d.members.join(',');
    if (ideas?.key !== key) {
      ideas = {
        key,
        names: suggestNamesWithClaude(claudeBin(), {
          cwd,
          members: d.members.map((persona) => ({ persona, description: description(persona) })),
        }),
      };
    }
    return ideas.names;
  };

  const langsOf = (): string[] => {
    const recruitable = d.dynamic ? (d.recruits === 'some' ? d.allow : names) : [];
    return [...new Set([d.coordinator, ...d.members, ...recruitable].flatMap((p) => [...catalog.get(p)!.variants.keys()]))];
  };
  const maxChoices = (): number[] => {
    const choices = MAX_CHOICES.filter((n) => n >= d.members.length);
    return choices.length ? choices : [d.members.length];
  };

  const kindStep: Step = async () => {
    const kind = await choose<'fixed' | 'dynamic'>(
      'Build a new team',
      [
        { value: 'fixed', label: 'Fixed members', hint: 'you pick the members now' },
        { value: 'dynamic', label: 'Dynamic: the coordinator recruits as needed' },
      ],
      d.dynamic ? 'dynamic' : 'fixed',
    );
    if (kind === BACK) return 'back';
    d.dynamic = kind === 'dynamic';
    return 'next';
  };

  const coordinatorStep: Step = async () => {
    const coordinator = await choose('Coordinator', personaOptions(), d.coordinator, 10);
    if (coordinator === BACK) return 'back';
    d.coordinator = coordinator;
    d.members = d.members.filter((p) => p !== coordinator);
    d.allow = d.allow.filter((p) => p !== coordinator);
    return 'next';
  };

  // No "Back" in a multiselect; the review at the end lets the members change.
  const membersStep: Step = async () => {
    d.members = await ask(
      multiselect<string>({
        message: d.dynamic
          ? 'Starting members, optional (space to pick, enter to confirm; none = the coordinator alone)'
          : 'Members (space to pick, enter to confirm)',
        options: personaOptions(d.coordinator),
        initialValues: d.members,
        required: !d.dynamic,
        maxItems: 10,
      }),
    );
    void claudeNames();
    return 'next';
  };

  const maxStep: Step = async () => {
    if (!d.dynamic) return 'skip';
    const choices = maxChoices();
    const max = await choose(
      'Most active members at once (the starting ones included)',
      choices.map((n) => ({ value: n, label: String(n), hint: n === DEFAULT_DYNAMIC_MAX ? 'default' : undefined })),
      choices.includes(d.max) ? d.max : choices.includes(DEFAULT_DYNAMIC_MAX) ? DEFAULT_DYNAMIC_MAX : choices[0],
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
      'Personas the coordinator may recruit',
      [
        { value: 'all', label: 'Any persona' },
        { value: 'some', label: 'Choose them' },
      ],
      d.recruits,
    );
    if (which === BACK) return 'back';
    d.recruits = which;
    return 'next';
  };

  const allowStep: Step = async () => {
    if (!d.dynamic || d.recruits !== 'some') return 'skip';
    d.allow = await ask(
      multiselect<string>({
        message: 'Allowed recruits (space to pick, enter to confirm)',
        options: personaOptions(d.coordinator),
        initialValues: d.allow,
        required: true,
        maxItems: 10,
      }),
    );
    return 'next';
  };

  /** The allowed recruits again, only when a new coordinator was the only one of them. */
  const allowIfEmpty: Step = async (returning) => (d.dynamic && d.recruits === 'some' && d.allow.length === 0 ? allowStep(returning) : 'skip');

  const langStep: Step = async () => {
    const langs = langsOf();
    if (langs.length <= 1) {
      d.lang = DEFAULT_LANG;
      return 'skip';
    }
    const lang = await choose(
      'Language',
      langs.map((value) => ({ value, label: LANG_LABELS[value] ?? value })),
      langs.includes(d.lang) ? d.lang : DEFAULT_LANG,
    );
    if (lang === BACK) return 'back';
    d.lang = lang;
    return 'next';
  };

  const perSessionStep: Step = async () => {
    const perSession = await choose<'same' | 'each'>(
      'Model and effort',
      [
        { value: 'same', label: 'Same for everyone' },
        { value: 'each', label: 'Choose per session', hint: 'e.g. opus for the coordinator, sonnet for members' },
      ],
      d.perSession,
    );
    if (perSession === BACK) return 'back';
    d.perSession = perSession;
    return 'next';
  };

  /** Model, then effort, for each session (or everyone), then for recruits; Back goes one question back. */
  const tuningStep: Step = async (returning) => {
    const declared = (persona: string): Tuning => declaredTuning(catalog, persona, d.lang);
    const whom: { key: string; who: string; declared: Tuning; unset?: string }[] =
      d.perSession === 'same'
        ? [{ key: 'everyone', who: 'everyone', declared: {}, unset: "default (each persona's)" }]
        : [
            { key: 'coordinator', who: `the coordinator (${d.coordinator})`, declared: declared(d.coordinator) },
            ...teamFromPersonas(d.members, d.coordinator).members.map((m) => ({ key: m.name, who: m.name, declared: declared(m.persona) })),
          ];
    if (d.dynamic) {
      whom.push({ key: 'recruits', who: 'recruits', declared: {}, unset: d.perSession === 'same' ? 'same as the team' : "default (each persona's)" });
    }
    const questions: Step[] = whom.flatMap(({ key, who, declared, unset }) =>
      (['model', 'effort'] as const).map((field): Step => async () => {
        const choices = field === 'model' ? MODEL_CHOICES : EFFORT_CHOICES;
        const current = d.tuning[key]?.[field] ?? NONE;
        const value = await choose(
          `${field === 'model' ? 'Model' : 'Effort'} for ${who}`,
          choices.map((v) => ({ value: v, label: v === NONE ? (unset ?? defaultLabel(declared[field])) : v })),
          current,
        );
        if (value === BACK) return 'back';
        d.tuning[key] = { ...(d.tuning[key] ?? { model: NONE, effort: NONE }), [field]: value };
        return 'next';
      }),
    );
    return (await walk(questions, returning)) === 'back' ? 'back' : 'next';
  };

  const nameStep: Step = async () => {
    const name = await chooseName(draftDef(d), saved, claudeNames(), d.name);
    if (name === BACK) return 'back';
    d.name = name;
    return 'next';
  };

  const saveStep: Step = async () => {
    const where = await choose<TeamSource | 'none'>(
      `Save the team "${d.name}"?`,
      [
        { value: 'user', label: 'Outside the repository', hint: '~/.config/rein/teams, only for you' },
        { value: 'project', label: 'In the project', hint: '.rein/teams, shared through git' },
        { value: 'none', label: "Don't save", hint: 'just this time' },
      ],
      d.save,
    );
    if (where === BACK) return 'back';
    d.save = where;
    return 'next';
  };

  /** What the review offers to change, each with the steps it asks again. */
  const changes = (): { value: Review; label: string; steps: Step[] }[] => [
    // The dynamic steps skip themselves when the team becomes fixed.
    { value: 'kind', label: 'Change kind (fixed or dynamic)', steps: [kindStep, membersStep, maxStep, recruitsStep, allowStep] },
    {
      value: 'members',
      label: d.dynamic ? 'Change coordinator and starting members' : 'Change coordinator and members',
      steps: [coordinatorStep, membersStep, maxIfExceeded, allowIfEmpty],
    },
    ...(d.dynamic ? [{ value: 'recruiting' as const, label: 'Change recruiting', steps: [maxStep, recruitsStep, allowStep] }] : []),
    ...(langsOf().length > 1 ? [{ value: 'language' as const, label: 'Change language', steps: [langStep] }] : []),
    { value: 'tuning', label: 'Change model and effort', steps: [perSessionStep, tuningStep] },
    { value: 'name', label: 'Change name or saving', steps: [nameStep, saveStep] },
  ];

  let decision: 'launch' | 'cancel' | undefined;
  const reviewStep: Step = async () => {
    for (;;) {
      // A change elsewhere can leave the language out of reach (or the only one).
      const langs = langsOf();
      if (langs.length <= 1 || !langs.includes(d.lang)) d.lang = langs.includes(DEFAULT_LANG) || langs.length <= 1 ? DEFAULT_LANG : langs[0]!;
      const def = draftDef(d);
      const saving =
        d.save === 'none'
          ? 'Not saved.'
          : `Will be saved as "${d.name}" ${d.save === 'project' ? 'in this project, .rein/teams' : 'for you, ~/.config/rein/teams'}, on Launch or Cancel (Esc saves nothing).`;
      note(
        `${summary(def, `${runFolderName(cwd)}-${d.name}-NN`, validateTeam(def, new Set(catalog.keys())), catalog)}\nLanguage: ${LANG_LABELS[d.lang] ?? d.lang}.\n${saving}`,
        'Team',
      );
      const options = changes();
      const picked = await choose<Review>(
        'Launch?',
        [
          { value: 'launch', label: 'Launch' },
          ...options.map(({ value, label }) => ({ value, label })),
          { value: 'cancel', label: 'Cancel', hint: d.save === 'none' ? 'nothing starts' : 'nothing starts; the team is still saved' },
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

  const steps = [kindStep, coordinatorStep, membersStep, maxStep, recruitsStep, allowStep, langStep, perSessionStep, tuningStep, nameStep, saveStep, reviewStep];
  if ((await walk(steps)) === 'back') return BACK;

  const def = draftDef(d);
  const name = d.name!;
  if (d.save !== 'none') note(saveTeam(name, def, d.save, cwd), 'Saved');
  const confirmed = decision === 'launch';
  outro(confirmed ? 'Starting the team…' : 'Not launched.');
  return { kind: 'start', def, name, confirmed };
}

/** Team name: Claude's suggestions, then rein's own, or one the user types. `current` comes first when set. */
async function chooseName(
  def: TeamDef,
  saved: SavedTeam[],
  claudeNames: Promise<string[]>,
  current?: string,
): Promise<string | typeof BACK> {
  let pending = true;
  void claudeNames.then(() => (pending = false));
  await Promise.resolve();
  let fromClaude: string[];
  if (pending) {
    const spin = spinner();
    spin.start('Asking Claude for team name ideas');
    fromClaude = await claudeNames;
    spin.stop(fromClaude.length ? 'Name ideas ready' : 'No ideas from Claude; using rein’s');
  } else {
    fromClaude = await claudeNames;
  }

  const savedNames = new Set(saved.map((t) => t.name));
  const local = def.dynamic ? ['dynamic', ...suggestTeamNames(def)] : suggestTeamNames(def);
  const suggestions = [...new Set([...(current ? [current] : []), ...fromClaude, ...local])];
  const fromClaudeSet = new Set(fromClaude);
  const chosen = await choose(
    'Team name (used in session names)',
    [
      ...suggestions.map((value) => ({
        value,
        label: value,
        hint: savedNames.has(value)
          ? 'a saved team has this name; saving overwrites it'
          : fromClaudeSet.has(value)
            ? 'suggested by Claude'
            : undefined,
      })),
      { value: OTHER_NAME, label: 'Another name…' },
    ],
    suggestions[0],
    10,
  );
  if (chosen !== OTHER_NAME) return chosen;
  const typed = await ask(
    text({
      message: 'Team name',
      placeholder: suggestions[0],
      validate: (value) => {
        const v = (value ?? '').trim();
        if (!isValidName(v)) return 'Use lowercase letters, digits and hyphens.';
        if (RESERVED_TEAM_NAMES.has(v)) return `"${v}" is a rein team subcommand.`;
        return undefined;
      },
    }),
  );
  return typed.trim();
}
