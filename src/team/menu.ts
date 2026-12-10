import { confirm, multiselect, note, outro, select, spinner, text } from '@clack/prompts';
import { basename } from 'node:path';
import { ask, EFFORT_CHOICES, LANG_LABELS, MODEL_CHOICES, NONE } from '../interactive.js';
import { claudeBin } from '../launch.js';
import { DEFAULT_LANG } from '../options.js';
import { resolveVariant, sourceTag, type PersonaCatalog } from '../personas.js';
import {
  COORDINATOR_NAME,
  DEFAULT_COORDINATOR,
  isValidName,
  listTeams,
  numberMembers,
  RESERVED_TEAM_NAMES,
  saveTeam,
  suggestTeamNames,
  teamFromPersonas,
  validateTeam,
  type SavedTeam,
  type TeamDef,
} from './definition.js';
import { resumableHere, resumeHint } from './commands.js';
import { suggestNamesWithClaude } from './names.js';
import { sessionNameFor, type TeamRun } from './registry.js';

export type MenuResult =
  | {
      kind: 'start';
      def: TeamDef;
      /** Team name for the run id (`<folder>-<name>-NN`). */
      name: string;
      confirmed: boolean;
    }
  /** Bring back a team of this folder: nothing new is created, so there is no confirmation. */
  | { kind: 'resume'; run: TeamRun };

const NEW_TEAM = '\u0000new';
const RESUME = '\u0000resume:';
const OTHER_NAME = '\u0000other';

/**
 * Walks through picking or building a team. Throws `MenuCancelled` on Esc or Ctrl+C.
 * Shows no header: the caller opens with its own (`rein team`, or `rein` when reached from the main menu).
 */
export async function runTeamMenu(catalog: PersonaCatalog, cwd: string = process.cwd()): Promise<MenuResult> {
  const saved = listTeams(cwd);
  const resumable = resumableHere(cwd);
  const choice = await ask(
    select<string>({
      message: 'Team',
      options: [
        ...resumable.map((r) => ({ value: `${RESUME}${r.run}`, label: `Resume ${r.run}`, hint: resumeHint(r) })),
        { value: NEW_TEAM, label: 'New team', hint: 'pick the coordinator and members' },
        ...saved.map((t) => ({
          value: t.name,
          label: `${t.name} (${t.source})`,
          hint: t.def.members.map((m) => m.name).join(', '),
        })),
      ],
      initialValue: resumable.length ? `${RESUME}${resumable[0]!.run}` : saved.length ? saved[0]!.name : NEW_TEAM,
    }),
  );
  if (choice.startsWith(RESUME)) {
    const run = resumable.find((r) => `${RESUME}${r.run}` === choice)!;
    outro(`Resuming team ${run.run}…`);
    return { kind: 'resume', run };
  }

  let def: TeamDef;
  let name: string;
  if (choice !== NEW_TEAM) {
    def = { ...saved.find((t) => t.name === choice)!.def };
    def.members = numberMembers(def.members);
    name = choice;
  } else {
    const built = await buildTeam(catalog, cwd);
    def = built.def;
    name = await chooseName(def, saved, built.claudeNames);
    await chooseSave(def, name, cwd);
  }

  const warnings = validateTeam(def, new Set(catalog.keys()));
  note(summary(def, `${basename(cwd)}-${name}-NN`, warnings), 'Team');

  const confirmed = await ask(confirm({ message: 'Launch?', initialValue: true }));
  outro(confirmed ? 'Starting the team…' : 'Not launched.');
  return { kind: 'start', def, name, confirmed };
}

function summary(def: TeamDef, runPreview: string, warnings: string[]): string {
  const tuning = (s: { model?: string; effort?: string }): string =>
    [s.model ?? def.model ?? 'default model', s.effort ?? def.effort ?? 'default effort'].join(' · ');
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
    (def.permission ?? 'yolo') === 'yolo'
      ? 'Every session runs in yolo mode: Claude edits files and runs commands without asking.'
      : `Every session runs in ${def.permission} mode.`,
    ...warnings,
  ].join('\n');
}

async function buildTeam(catalog: PersonaCatalog, cwd: string): Promise<{ def: TeamDef; claudeNames: Promise<string[]> }> {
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

  const members = await ask(
    multiselect<string>({
      message: 'Members (space to pick, enter to confirm)',
      options: names.filter((p) => p !== coordinator).map((p) => ({ value: p, label: label(p), hint: description(p) || undefined })),
      required: true,
      maxItems: 10,
    }),
  );

  // Ask Claude for team names now, so the answer is ready by the name step.
  const claudeNames = suggestNamesWithClaude(claudeBin(), {
    cwd,
    members: members.map((persona) => ({ persona, description: description(persona) })),
  });

  const langs = [...new Set([coordinator, ...members].flatMap((p) => [...catalog.get(p)!.variants.keys()]))];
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
  if (perSession === 'same') {
    Object.assign(def, await chooseTuning('everyone'));
  } else {
    Object.assign(def.coordinator, await chooseTuning(`the coordinator (${coordinator})`));
    for (const member of def.members) Object.assign(member, await chooseTuning(member.name));
  }
  return { def, claudeNames };
}

/** Model, then effort, for one session or for everyone; "default" leaves the field out. */
async function chooseTuning(who: string): Promise<{ model?: string; effort?: string }> {
  const model = await ask(
    select<string>({
      message: `Model for ${who}`,
      options: MODEL_CHOICES.map((value) => ({ value, label: value === NONE ? 'default' : value })),
      initialValue: NONE,
    }),
  );
  const effort = await ask(
    select<string>({
      message: `Effort for ${who}`,
      options: EFFORT_CHOICES.map((value) => ({ value, label: value === NONE ? 'default' : value })),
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
  const local = suggestTeamNames(def);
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
