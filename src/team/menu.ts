import { confirm, intro, multiselect, note, outro, select, text } from '@clack/prompts';
import { basename } from 'node:path';
import { ask, EFFORT_CHOICES, LANG_LABELS, MODEL_CHOICES, NONE } from '../interactive.js';
import { DEFAULT_LANG } from '../options.js';
import { resolveVariant, sourceTag, type PersonaCatalog } from '../personas.js';
import {
  DEFAULT_COORDINATOR,
  isValidName,
  listTeams,
  RESERVED_TEAM_NAMES,
  saveTeam,
  teamFromPersonas,
  validateTeam,
  type TeamDef,
} from './definition.js';
import { sessionNameFor } from './registry.js';

export interface MenuResult {
  def: TeamDef;
  /** Team name for the run id: the saved name, or `team` for an unsaved one. */
  name: string;
  confirmed: boolean;
}

const NEW_TEAM = '\u0000new';

/** Walks through picking or building a team. Throws `MenuCancelled` on Esc or Ctrl+C. */
export async function runTeamMenu(catalog: PersonaCatalog, cwd: string = process.cwd()): Promise<MenuResult> {
  intro('rein team');

  const saved = listTeams(cwd);
  const choice = await ask(
    select<string>({
      message: 'Team',
      options: [
        { value: NEW_TEAM, label: 'New team', hint: 'pick the coordinator and members' },
        ...saved.map((t) => ({
          value: t.name,
          label: `${t.name} (${t.source})`,
          hint: t.def.members.map((m) => m.name).join(', '),
        })),
      ],
      initialValue: saved.length ? saved[0]!.name : NEW_TEAM,
    }),
  );

  let def: TeamDef;
  let name = 'team';
  if (choice !== NEW_TEAM) {
    def = saved.find((t) => t.name === choice)!.def;
    name = choice;
  } else {
    def = await buildTeam(catalog);
    name = await chooseSave(def, cwd);
  }

  const warnings = validateTeam(def, new Set(catalog.keys()));
  const runPreview = `${basename(cwd)}-${name}-NN`;
  const nameWidth = Math.max('coordinator'.length, ...def.members.map((m) => m.name.length));
  const personaWidth = Math.max(def.coordinator.persona.length, ...def.members.map((m) => m.persona.length));
  const lines = [
    `${'coordinator'.padEnd(nameWidth)}  ${def.coordinator.persona.padEnd(personaWidth)}  (this terminal)`,
    ...def.members.map(
      (m) => `${m.name.padEnd(nameWidth)}  ${m.persona.padEnd(personaWidth)}  session ${sessionNameFor(runPreview, m.name)}`,
    ),
    '',
    (def.permission ?? 'yolo') === 'yolo'
      ? 'Every session runs in yolo mode: Claude edits files and runs commands without asking.'
      : `Every session runs in ${def.permission} mode.`,
    ...warnings,
  ];
  note(lines.join('\n'), 'Team');

  const confirmed = await ask(confirm({ message: 'Launch?', initialValue: true }));
  outro(confirmed ? 'Starting the team…' : 'Not launched.');
  return { def, name, confirmed };
}

async function buildTeam(catalog: PersonaCatalog): Promise<TeamDef> {
  const names = [...catalog.keys()];
  const hint = (persona: string): string | undefined =>
    resolveVariant(catalog.get(persona)!, DEFAULT_LANG).variant.description || undefined;
  const label = (persona: string): string =>
    `${persona}${sourceTag(resolveVariant(catalog.get(persona)!, DEFAULT_LANG).variant.source)}`;

  const coordinator = await ask(
    select<string>({
      message: 'Coordinator',
      options: names.map((p) => ({ value: p, label: label(p), hint: hint(p) })),
      initialValue: names.includes(DEFAULT_COORDINATOR) ? DEFAULT_COORDINATOR : names[0],
      maxItems: 10,
    }),
  );

  const members = await ask(
    multiselect<string>({
      message: 'Members (space to pick, enter to confirm)',
      options: names.filter((p) => p !== coordinator).map((p) => ({ value: p, label: label(p), hint: hint(p) })),
      required: true,
      maxItems: 10,
    }),
  );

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

  const model = await ask(
    select<string>({
      message: 'Model',
      options: MODEL_CHOICES.map((value) => ({ value, label: value === NONE ? 'default' : value })),
      initialValue: NONE,
    }),
  );
  const effort = await ask(
    select<string>({
      message: 'Effort',
      options: EFFORT_CHOICES.map((value) => ({ value, label: value === NONE ? 'default' : value })),
      initialValue: NONE,
    }),
  );

  const def = teamFromPersonas(members, coordinator);
  def.lang = lang;
  if (model) def.model = model;
  if (effort) def.effort = effort;
  return def;
}

/** Asks where to save a new team; returns the name used for the run id. */
async function chooseSave(def: TeamDef, cwd: string): Promise<string> {
  const where = await ask(
    select<'user' | 'project' | 'none'>({
      message: 'Save this team?',
      options: [
        { value: 'user', label: 'Outside the repository', hint: '~/.config/rein/teams, only for you' },
        { value: 'project', label: 'In the project', hint: '.rein/teams, shared through git' },
        { value: 'none', label: "Don't save", hint: 'just this time' },
      ],
      initialValue: 'user',
    }),
  );
  if (where === 'none') return 'team';

  const suggested = def.members.map((m) => m.persona).join('-').slice(0, 40).replace(/-+$/, '');
  const name = await ask(
    text({
      message: 'Team name',
      initialValue: suggested,
      validate: (value) => {
        const v = (value ?? '').trim();
        if (!isValidName(v)) return 'Use lowercase letters, digits and hyphens.';
        if (RESERVED_TEAM_NAMES.has(v)) return `"${v}" is a rein team subcommand.`;
        return undefined;
      },
    }),
  );
  const path = saveTeam(name.trim(), def, where, cwd);
  note(path, 'Saved');
  return name.trim();
}
