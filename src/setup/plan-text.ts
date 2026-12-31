/**
 * The text of a plan, as a session writes it to `rein setup save` (ADR 0033, section 3): `key: value` lines, then a
 * `=== <name> ===` line before the whole text of each file of instructions. It is text and not JSON because Claude Code
 * then runs the command with no question, and a person can read it in the conversation. What it says is checked by
 * `checkPlan` (`plan.ts`).
 */
import { isDeepStrictEqual } from 'node:util';
import { bringOf } from './bring.js';
import { plain } from '../fs-util.js';
import { normalizeLang } from '../lang.js';
import { nearCommand } from '../near-command.js';
import { parseLimits, QuotaError } from '../shared/quota.js';
import { isStorageMode, type StorageMode } from '../storage.js';
import { DEFAULT_DYNAMIC_MAX, isValidName, type TeamDef, teamFromPersonas } from '../team/definition.js';
import {
  checkPlan,
  collector,
  CONTRACT,
  contextPath,
  type Fields,
  hashOf,
  layerOf,
  MAINTAINER,
  maintainerPath,
  oneOf,
  type PlannedContext,
  type PlannedText,
  type PlanProblem,
  type PlanWorld,
  presentText,
  type Say,
  type SetupPlan,
  YES_NO,
} from './plan.js';

interface PlanText {
  fields: Map<string, { value: string; line: number }>;
  sections: { name: string; line: number; text: string; first: number }[];
}

const SECTION = /^=== (.+) ===$/;
const FIELD = /^([a-z]+):(.*)$/;
const COMMON = ['plan', 'kind', 'language', 'conversation', 'files', 'git', 'specs'];
const KINDS: Record<string, readonly string[]> = {
  team: [...COMMON, 'name', 'members', 'recruit', 'max', 'tier', 'permission', 'worktrees', 'limit'],
  single: [...COMMON, 'persona', 'permission', 'model', 'effort'],
};

/** Splits the text into its `key: value` lines and its sections. */
function splitPlan(text: string, say: Say): PlanText {
  const out: PlanText = { fields: new Map(), sections: [] };
  let section: { name: string; line: number; lines: string[] } | undefined;
  const close = (): void => {
    if (!section) return;
    const { name, line, lines } = section;
    const from = lines.findIndex((one) => one.trim());
    const body = lines.join('\n').trim();
    out.sections.push({ name, line, text: body && `${body}\n`, first: line + 1 + Math.max(from, 0) });
  };
  for (const [i, line] of text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').split('\n').entries()) {
    const head = SECTION.exec(line.trimEnd());
    if (head) {
      close();
      section = { name: head[1]!.trim(), line: i + 1, lines: [] };
    } else if (section) section.lines.push(line);
    else if (line.trim()) {
      const [, key, value] = FIELD.exec(line.trim()) ?? [];
      if (key === undefined) say(`line ${i + 1}`, 'It is not a "key: value" line, and no section started before it.');
      else if (out.fields.has(key)) say(key, 'It is there twice.');
      else out.fields.set(key, { value: value!.trim(), line: i + 1 });
    }
  }
  close();
  return out;
}

/** `yes` and `no`; anything else goes on as it is, for the check to refuse. */
const yesNo = (value: string | undefined): unknown => (value === 'yes' || value === 'no' ? value === 'yes' : value);
/** The object without the fields that nobody wrote. */
const written = (fields: Fields): Fields => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

function limitOf(value: string | undefined, say: Say): unknown {
  if (value === undefined || value === 'none') return undefined;
  try {
    return { limits: parseLimits(value) };
  } catch (err) {
    if (!(err instanceof QuotaError)) throw err;
    say('limit', plain(err.message));
    return undefined;
  }
}

function teamOf(get: Get, lang: string | undefined, say: Say): unknown {
  const recruit = yesNo(get('recruit'));
  const max = get('max');
  if (recruit !== undefined && typeof recruit !== 'boolean') say('recruit', YES_NO);
  if (max !== undefined && recruit !== true) say('max', 'It goes only with recruit: yes.');
  if (max !== undefined && !/^\d{1,3}$/.test(max)) say('max', `It is a number, as in ${DEFAULT_DYNAMIC_MAX}.`);
  const members = get('members');
  const personas = members === undefined || members === 'none' ? [] : members.split(',').map((one) => one.trim());
  const def = written({
    ...teamFromPersonas(personas),
    dynamic: recruit === true ? written({ max: max === undefined ? undefined : Number(max) }) : undefined,
    lang,
    tier: get('tier'),
    permission: get('permission'),
    worktrees: yesNo(get('worktrees')),
    quota: limitOf(get('limit'), say),
  });
  return written({ name: get('name'), def });
}

/** The present text of a file the plan replaces, as its base. One that rein does not read is the check's to refuse. */
function baseOf(path: string): string | null {
  const text = presentText(path);
  return text === undefined || text === null ? null : hashOf(text);
}

type Get = (key: string) => string | undefined;

/** Keys that are none, or not of this kind of plan. */
function checkKeys(fields: PlanText['fields'], kind: string | undefined, say: Say): void {
  if (kind !== undefined && !Object.hasOwn(KINDS, kind)) say('kind', oneOf(Object.keys(KINDS)));
  const known = kind === undefined ? COMMON : (KINDS[kind] ?? Object.values(KINDS).flat());
  for (const key of fields.keys()) {
    if (known.includes(key)) continue;
    const other = Object.keys(KINDS).find((one) => KINDS[one]!.includes(key));
    const near = nearCommand(key, known);
    if (other) say(key, `It goes only with kind: ${other}.`);
    else say(key, near ? `A plan has no such key. Did you mean "${near}"?` : 'A plan has no such key.');
  }
}

/** The files the sections write, each with the hash of the one that is there. */
function filesOf(sections: PlanText['sections'], layer: PlannedContext['layer'], world: PlanWorld, say: Say): { context?: PlannedContext[]; maintainer?: PlannedText; bring?: unknown[] } {
  const context: PlannedContext[] = [];
  let maintainer: PlannedText | undefined;
  let bring: unknown[] | undefined;
  const once = (had: unknown, name: string): void => {
    if (had) say(name, 'It is there twice.');
  };
  for (const { name, text } of sections) {
    if (name === 'bring') {
      once(bring, name);
      bring = bringOf(text, say);
    } else if (name === `persona ${MAINTAINER}`) {
      once(maintainer, name);
      maintainer = { text, base: baseOf(maintainerPath(world, layer)) };
    } else if (/^persona\b/.test(name)) say(name, `The only persona a plan writes is ${MAINTAINER}. For another: rein persona new.`);
    // A name that is none is the check's to refuse, before it is any part of a path.
    else context.push({ name, layer, text, base: isValidName(name) ? baseOf(contextPath(world, { name, layer })) : null });
  }
  return { ...(context.length ? { context } : {}), ...(maintainer ? { maintainer } : {}), ...(bring ? { bring } : {}) };
}

function singleOf(get: Get): unknown {
  return written({ persona: get('persona'), permission: get('permission'), model: get('model'), effort: get('effort') });
}

/**
 * The lines that draft a saved team again, as `teamOf` reads them; undefined for a team with something a plan cannot say,
 * which a draft would lose.
 */
export function teamPlanLines(name: string, def: TeamDef): string[] | undefined {
  const limits = Object.entries(def.quota?.limits ?? {}).map(([window, percent]) => `${window}=${percent}`);
  const yesNoOf = (value: boolean): string => (value ? 'yes' : 'no');
  const fields: [string, string | undefined][] = [
    ['kind', 'team'],
    ['name', name],
    ['language', def.lang],
    ['members', def.members.map((member) => member.persona).join(', ') || 'none'],
    ['recruit', yesNoOf(def.dynamic !== undefined)],
    ['max', def.dynamic?.max?.toString()],
    ['tier', def.tier],
    ['permission', def.permission],
    ['worktrees', def.worktrees === undefined ? undefined : yesNoOf(def.worktrees)],
    ['limit', limits.join(',') || undefined],
  ];
  const lines = fields.flatMap(([key, value]) => (value === undefined ? [] : [`${key}: ${value}`]));
  const said = new Map(lines.map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]));
  // What a file from before had there does not decide anything (ADR 0036, section 2).
  const kept = { ...def, repoOnly: undefined };
  const again = (teamOf((key) => said.get(key), def.lang, () => {}) as { def: unknown }).def;
  return isDeepStrictEqual(again, written(kept as Fields)) ? lines : undefined;
}

const STORAGE: Readonly<Record<string, StorageMode>> = { repo: 'repo', private: 'external' };

/** The problems as a session reads them, in the order of the text, each with the line it is on when it is on one. */
function located(found: readonly PlanProblem[], { fields, sections }: PlanText): string[] {
  const placed = found.map(({ at, line, text }) => {
    const section = sections.find((one) => one.name === at);
    let where = fields.get(at)?.line;
    if (section) where = line === undefined ? section.line : section.first + line - 1;
    const prefix = where === undefined ? '' : `line ${where}, `;
    return { where: where ?? 0, said: `${prefix}${plain(at)}: ${text}` };
  });
  return [...new Set(placed.toSorted((a, b) => a.where - b.where).map((one) => one.said))];
}

/** The plan `text` says, or what is wrong with it. */
export function readPlanText(text: string, world: PlanWorld): { plan: SetupPlan } | { problems: string[] } {
  const found: PlanProblem[] = [];
  const say = collector(found);
  const parts = splitPlan(text, say);
  const get: Get = (key) => parts.fields.get(key)?.value;
  const [kind, version, language, files] = [get('kind'), get('plan'), get('language'), get('files')];
  checkKeys(parts.fields, kind, say);
  const lang = language === undefined ? undefined : normalizeLang(language);
  const storage = files === undefined ? undefined : (STORAGE[files] ?? files);
  const layer = layerOf(world, isStorageMode(storage) ? storage : undefined);
  const plan = written({
    schemaVersion: version !== undefined && /^\d+$/.test(version) ? Number(version) : version,
    lang,
    conversation: get('conversation') === undefined ? undefined : normalizeLang(get('conversation')!),
    storage,
    gitTracked: yesNo(get('git')),
    specs: yesNo(get('specs')),
    team: kind === 'team' ? teamOf(get, lang, say) : undefined,
    single: kind === 'single' ? singleOf(get) : undefined,
    ...filesOf(parts.sections, layer, world, say),
  });
  if (version === undefined) say('plan', `It is missing. The first line is: plan: ${CONTRACT}`);
  else found.push(...checkPlan(plan, world));
  return found.length ? { problems: located(found, parts) } : { plan: plan as unknown as SetupPlan };
}
