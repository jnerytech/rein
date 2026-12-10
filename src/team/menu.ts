import { confirm, multiselect, note, outro, select, spinner, text } from '@clack/prompts';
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
  type DynamicDef,
  saveTeam,
  suggestTeamNames,
  teamFromPersonas,
  validateTeam,
  type SavedTeam,
  type TeamDef,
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
  | { kind: 'resume'; run: TeamRun };

const NEW_TEAM = '\u0000new';
const DYNAMIC_TEAM = '\u0000dynamic';
/** Choices for the dynamic limit in the menu. */
const MAX_CHOICES = [2, 4, 6, 8, 10, 12];
const RESUME = '\u0000resume:';
const OTHER_NAME = '\u0000other';

/**
 * Walks through picking or building a team. Throws `MenuCancelled` on Esc or Ctrl+C.
 * Shows no header: the caller opens with its own (`rein team`, or `rein` when reached from the main menu).
 */
export async function runTeamMenu(catalog: PersonaCatalog, cwd: string = process.cwd()): Promise<MenuResult> {
  // Teams that cannot start stay listed, disabled, with the reason.
  const saved = listTeams(cwd, undefined, new Set(catalog.keys()));
  const firstUsable = saved.find((t) => !t.error);
  const resumable = resumableHere(cwd);
  const choice = await ask(
    select<string>({
      message: 'Team',
      options: [
        ...resumable.map((r) => ({ value: `${RESUME}${r.run}`, label: `Resume ${r.run}`, hint: resumeHint(r) })),
        { value: NEW_TEAM, label: 'New team', hint: 'pick the coordinator and members' },
        { value: DYNAMIC_TEAM, label: 'Dynamic team', hint: 'the coordinator recruits as needed' },
        ...saved.map((t) => ({
          value: t.name,
          label: `${t.name} (${t.source})`,
          hint: t.error
            ? `invalid: ${t.error}`
            : [t.def.dynamic ? 'dynamic' : '', t.def.members.map((m) => m.name).join(', ')].filter(Boolean).join(' · '),
          disabled: t.error !== undefined,
        })),
      ],
      initialValue: resumable.length ? `${RESUME}${resumable[0]!.run}` : firstUsable ? firstUsable.name : NEW_TEAM,
    }),
  );
  if (choice.startsWith(RESUME)) {
    const run = resumable.find((r) => `${RESUME}${r.run}` === choice)!;
    outro(`Resuming team ${run.run}…`);
    return { kind: 'resume', run };
  }

  let def: TeamDef;
  let name: string;
  let projectFile: string | undefined;
  if (choice !== NEW_TEAM && choice !== DYNAMIC_TEAM) {
    const team = saved.find((t) => t.name === choice)!;
    def = { ...team.def };
    def.members = numberMembers(def.members);
    name = choice;
    if (team.source === 'project') projectFile = team.path;
  } else {
    const built = await buildTeam(catalog, cwd, choice === DYNAMIC_TEAM);
    def = built.def;
    name = await chooseName(def, saved, built.claudeNames);
    await chooseSave(def, name, cwd);
  }

  const warnings = validateTeam(def, new Set(catalog.keys()));
  note(summary(def, `${runFolderName(cwd)}-${name}-NN`, warnings, catalog), 'Team');

  const confirmed = await ask(confirm({ message: 'Launch?', initialValue: true }));
  outro(confirmed ? 'Starting the team…' : 'Not launched.');
  return { kind: 'start', def, name, confirmed, ...(projectFile ? { projectFile } : {}) };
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

async function buildTeam(
  catalog: PersonaCatalog,
  cwd: string,
  dynamic = false,
): Promise<{ def: TeamDef; claudeNames: Promise<string[]> }> {
  const names = [...catalog.keys()];
  const description = (persona: string): string => resolveVariant(catalog.get(persona)!, DEFAULT_LANG).variant.description;
  const label = (persona: string): string =>
    `${persona}${sourceTag(resolveVariant(catalog.get(persona)!, DEFAULT_LANG).variant.source)}`;

  const coordinator = await ask(
    select<string>({
      message: 'Coordinator',
      options: names.map((p) => ({ value: p, label: label(p), hint: description(p) || undefined })),
      initialValue: names.includes(DEFAULT_COORDINATOR) ? DEFAULT_COORDINATOR : names[0],
      maxItems: 10,
    }),
  );

  const memberOptions = names.filter((p) => p !== coordinator).map((p) => ({ value: p, label: label(p), hint: description(p) || undefined }));
  const members = await ask(
    multiselect<string>({
      message: dynamic
        ? 'Starting members, optional (space to pick, enter to confirm; none = the coordinator alone)'
        : 'Members (space to pick, enter to confirm)',
      options: memberOptions,
      required: !dynamic,
      maxItems: 10,
    }),
  );

  let policy: DynamicDef | undefined;
  if (dynamic) {
    const maxChoices = MAX_CHOICES.filter((n) => n >= members.length);
    if (maxChoices.length === 0) maxChoices.push(members.length);
    const max = await ask(
      select<number>({
        message: 'Most active members at once (the starting ones included)',
        options: maxChoices.map((n) => ({ value: n, label: String(n), hint: n === DEFAULT_DYNAMIC_MAX ? 'default' : undefined })),
        initialValue: maxChoices.includes(DEFAULT_DYNAMIC_MAX) ? DEFAULT_DYNAMIC_MAX : maxChoices[0],
      }),
    );
    const which = await ask(
      select<'all' | 'some'>({
        message: 'Personas the coordinator may recruit',
        options: [
          { value: 'all', label: 'Any persona' },
          { value: 'some', label: 'Choose them' },
        ],
        initialValue: 'all',
      }),
    );
    policy = { max };
    if (which === 'some') {
      policy.allow = await ask(
        multiselect<string>({ message: 'Allowed recruits (space to pick, enter to confirm)', options: memberOptions, required: true, maxItems: 10 }),
      );
    }
  }

  // Ask Claude for team names now, so the answer is ready by the name step. A dynamic team's
  // members are not known yet, so it goes by "dynamic" and rein's own ideas.
  const claudeNames = dynamic
    ? Promise.resolve([])
    : suggestNamesWithClaude(claudeBin(), {
        cwd,
        members: members.map((persona) => ({ persona, description: description(persona) })),
      });

  const recruitable = policy ? (policy.allow ?? names) : [];
  const langs = [...new Set([coordinator, ...members, ...recruitable].flatMap((p) => [...catalog.get(p)!.variants.keys()]))];
  let lang = DEFAULT_LANG;
  if (langs.length > 1) {
    lang = await ask(
      select<string>({
        message: 'Language',
        options: langs.map((value) => ({ value, label: LANG_LABELS[value] ?? value })),
        initialValue: DEFAULT_LANG,
      }),
    );
  }

  const def = teamFromPersonas(members, coordinator);
  def.lang = lang;
  if (policy) def.dynamic = policy;

  const perSession = await ask(
    select<'same' | 'each'>({
      message: 'Model and effort',
      options: [
        { value: 'same', label: 'Same for everyone' },
        { value: 'each', label: 'Choose per session', hint: 'e.g. opus for the coordinator, sonnet for members' },
      ],
      initialValue: 'same',
    }),
  );
  const declared = (persona: string): Tuning => declaredTuning(catalog, persona, lang);
  if (perSession === 'same') {
    Object.assign(def, await chooseTuning('everyone', {}, "default (each persona's)"));
  } else {
    Object.assign(def.coordinator, await chooseTuning(`the coordinator (${coordinator})`, declared(coordinator)));
    for (const member of def.members) Object.assign(member, await chooseTuning(member.name, declared(member.persona)));
  }
  // Recruits follow the team's model and effort, else their persona's; chosen per session, the team has none of its own.
  if (policy) {
    Object.assign(policy, await chooseTuning('recruits', {}, perSession === 'same' ? 'same as the team' : "default (each persona's)"));
  }
  return { def, claudeNames };
}

/**
 * Model, then effort, for one session or for everyone; "default" leaves the field out, so the
 * persona's value (named in the label when there is one session) applies.
 */
async function chooseTuning(who: string, declared: Tuning, unset?: string): Promise<{ model?: string; effort?: string }> {
  const model = await ask(
    select<string>({
      message: `Model for ${who}`,
      options: MODEL_CHOICES.map((value) => ({ value, label: value === NONE ? (unset ?? defaultLabel(declared.model)) : value })),
      initialValue: NONE,
    }),
  );
  const effort = await ask(
    select<string>({
      message: `Effort for ${who}`,
      options: EFFORT_CHOICES.map((value) => ({ value, label: value === NONE ? (unset ?? defaultLabel(declared.effort)) : value })),
      initialValue: NONE,
    }),
  );
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

/** Team name: Claude's suggestions, then rein's own, or one the user types. */
async function chooseName(def: TeamDef, saved: SavedTeam[], claudeNames: Promise<string[]>): Promise<string> {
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
  const suggestions = [...new Set([...fromClaude, ...local])];
  const fromClaudeSet = new Set(fromClaude);
  const chosen = await ask(
    select<string>({
      message: 'Team name (used in session names)',
      options: [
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
      initialValue: suggestions[0],
      maxItems: 10,
    }),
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

/** Asks where to save a new team under `name`. */
async function chooseSave(def: TeamDef, name: string, cwd: string): Promise<void> {
  const where = await ask(
    select<'user' | 'project' | 'none'>({
      message: `Save the team "${name}"?`,
      options: [
        { value: 'user', label: 'Outside the repository', hint: '~/.config/rein/teams, only for you' },
        { value: 'project', label: 'In the project', hint: '.rein/teams, shared through git' },
        { value: 'none', label: "Don't save", hint: 'just this time' },
      ],
      initialValue: 'user',
    }),
  );
  if (where === 'none') return;
  note(saveTeam(name, def, where, cwd), 'Saved');
}
