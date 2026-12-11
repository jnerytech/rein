import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LANG, DEFAULT_TIER, EFFORT_LEVELS, isEffort, TIERS } from './options.js';
/**
 * Where a team member with this persona works: the user's checkout (`main`), or a git worktree of
 * its own (`worktree`). A persona that writes files in the repository gets a worktree (ADR 0005, section 1).
 */
export const WORKSPACES = ['main', 'worktree'];
export const DEFAULT_WORKSPACE = 'worktree';
const isWorkspace = (value) => WORKSPACES.includes(value);
/** Persona names become CLI flags, so keep them flag-friendly. */
export const PERSONA_NAME = /^[a-z0-9][a-z0-9-]*$/;
/** A persona named like a flag would take it over: `--model` would pick the persona instead. */
const RESERVED_PERSONA_NAMES = new Set([
    // rein's own
    'help', 'interactive', 'lang', 'last', 'list', 'mode', 'persona', 'plain', 'print-cmd', 'pt', 'safe', 'version',
    // claude's, which rein passes on
    'autocompact', 'continue', 'effort', 'model', 'name', 'print', 'rc', 'remote-control', 'resume', 'settings',
]);
export function builtinPersonaDir() {
    // Works from both src/ (tests) and dist/ (installed), which sit next to personas/.
    return fileURLToPath(new URL('../personas/', import.meta.url));
}
/** Shared text that personas pull in with a placeholder: `<dir>/<lang>/<name>.md`, plain markdown. */
export function builtinBlockDir() {
    // Works from both src/ (tests) and dist/ (installed), which sit next to blocks/.
    return fileURLToPath(new URL('../blocks/', import.meta.url));
}
/**
 * A shared block in `lang`, else in English, else '' (a user persona with the placeholder on an
 * install that has no such block still renders).
 */
export function readBlock(name, lang, dir = builtinBlockDir()) {
    for (const candidate of new Set([lang, DEFAULT_LANG])) {
        try {
            return readFileSync(join(dir, candidate, `${name}.md`), 'utf8').trim();
        }
        catch {
            // Not in this language; try the next.
        }
    }
    return '';
}
/** Longer reference text a persona reads on demand, by path: `<dir>/<lang>/<name>.md`. */
export function builtinGuideDir() {
    // Works from both src/ (tests) and dist/ (installed), which sit next to guides/.
    return fileURLToPath(new URL('../guides/', import.meta.url));
}
/** The path of a guide in `lang`, else the English one (which may not exist on a broken install). */
export function guidePath(name, lang, dir = builtinGuideDir()) {
    const path = (candidate) => join(dir, candidate, `${name}.md`);
    return existsSync(path(lang)) ? path(lang) : path(DEFAULT_LANG);
}
export function userPersonaDir(env = process.env) {
    const configHome = env.XDG_CONFIG_HOME || join(homedir(), '.config');
    return join(configHome, 'rein', 'personas');
}
/**
 * The project a folder belongs to: the nearest ancestor (or the folder itself) holding `.rein/`,
 * else the nearest one holding `.git`, else the folder itself.
 */
export function findProjectRoot(cwd) {
    let gitRoot;
    for (let dir = cwd;; dir = dirname(dir)) {
        if (existsSync(join(dir, '.rein')))
            return dir;
        if (!gitRoot && existsSync(join(dir, '.git')))
            gitRoot = dir;
        if (gitRoot || dirname(dir) === dir)
            break;
    }
    return gitRoot ?? cwd;
}
/** Personas shared with a project through its repository: `<project>/.rein/personas`. */
export function projectPersonaDir(cwd = process.cwd()) {
    return join(findProjectRoot(cwd), '.rein', 'personas');
}
/** Aliases (opus, sonnet[1m]), full ids (claude-opus-5-5): Claude Code checks the model itself. */
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._\-[\]]*$/;
/** Splits `---` frontmatter from the prompt body. Reads `name:`, `description:`, `model:`, `effort:`, `workspace:` and the `tier-*:` lines. */
export function parsePersonaFile(text) {
    // Some editors start a file with a byte order mark, which would hide the frontmatter.
    const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
    if (!match)
        return { description: '', body: text.trim(), invalid: [] };
    const [, header = '', body = ''] = match;
    const field = (key) => {
        const line = header.split(/\r?\n/).find((l) => new RegExp(`^${key}\\s*:`).test(l));
        return line?.replace(new RegExp(`^${key}\\s*:\\s*`), '').replace(/^["']|["']$/g, '').trim();
    };
    const parsed = { description: field('description') ?? '', body: body.trim(), invalid: [] };
    const name = field('name');
    if (name)
        parsed.name = name;
    // `label` says where a bad value is: '' for the `model:`/`effort:` lines, else e.g. `tier-low `.
    const checked = (model, effort, label = '') => {
        const tuning = {};
        if (model) {
            if (model === 'default' || MODEL.test(model))
                tuning.model = model;
            else
                parsed.invalid.push(`invalid ${label}model "${model}"`);
        }
        if (effort) {
            if (effort === 'default' || isEffort(effort))
                tuning.effort = effort;
            else
                parsed.invalid.push(`invalid ${label}effort "${effort}" (expected ${EFFORT_LEVELS.join(', ')})`);
        }
        return tuning;
    };
    Object.assign(parsed, checked(field('model'), field('effort')));
    const workspace = field('workspace');
    if (workspace) {
        if (isWorkspace(workspace))
            parsed.workspace = workspace;
        else
            parsed.invalid.push(`invalid workspace "${workspace}" (expected ${WORKSPACES.join(', ')})`);
    }
    for (const tier of TIERS) {
        if (tier === DEFAULT_TIER)
            continue;
        const line = field(`tier-${tier}`);
        if (!line)
            continue;
        const words = line.split(/\s+/);
        if (words.length !== 2) {
            parsed.invalid.push(`invalid tier-${tier} "${line}" (expected "<model> <effort>")`);
            continue;
        }
        // The line is one choice: with a bad half, none of it is used.
        const problems = parsed.invalid.length;
        const tuning = checked(words[0], words[1], `tier-${tier} `);
        if (parsed.invalid.length === problems)
            (parsed.tiers ??= {})[tier] = tuning;
    }
    if (field(`tier-${DEFAULT_TIER}`) !== undefined) {
        parsed.invalid.push(`invalid tier-${DEFAULT_TIER} (${DEFAULT_TIER} is the model: and effort: lines)`);
    }
    return parsed;
}
function listDirs(dir) {
    if (!existsSync(dir))
        return [];
    return readdirSync(dir).filter((entry) => statSync(join(dir, entry)).isDirectory());
}
/** Why `<stem>.md`, declaring `name:` as `declared`, is not a persona; undefined when it is one. */
function refusal(stem, declared) {
    if (!PERSONA_NAME.test(stem)) {
        return `"${stem}" is not a persona name (lowercase letters, digits and hyphens, starting with a letter or digit)`;
    }
    if (RESERVED_PERSONA_NAMES.has(stem))
        return `"${stem}" is a command-line flag, not a persona name`;
    if (declared === undefined)
        return `no "name:" in its frontmatter (add "name: ${stem}")`;
    if (declared !== stem)
        return `"name: ${declared}" is not the file name (expected "name: ${stem}")`;
    return undefined;
}
function addVariants(catalog, refused, rootDir, source) {
    for (const lang of listDirs(rootDir)) {
        const langDir = join(rootDir, lang);
        for (const file of readdirSync(langDir)) {
            if (!file.endsWith('.md'))
                continue;
            const name = file.slice(0, -3);
            const path = join(langDir, file);
            const { name: declared, description, body, model, effort, tiers, workspace, invalid } = parsePersonaFile(readFileSync(path, 'utf8'));
            const why = refusal(name, declared);
            if (why) {
                // Left out of the catalog, so an earlier layer's file of this name and language stays.
                refused.push(`${path}: ${why}; not loading it`);
                continue;
            }
            if (!body) {
                refused.push(`${path}: no prompt after the frontmatter; not loading it`);
                continue;
            }
            const persona = catalog.get(name) ?? { name, variants: new Map() };
            const warnings = invalid.map((problem) => `${path}: ${problem}; ignoring it`);
            // Later layers replace an earlier variant of the same language.
            persona.variants.set(lang, { lang, source, path, description, body, model, effort, tiers, workspace, warnings });
            catalog.set(name, persona);
        }
    }
}
/**
 * Loads personas in increasing priority: built-in, user, project. A later layer replaces a variant
 * of the same name and language. Layout of each layer: `<root>/<lang>/<name>.md`.
 */
export function loadPersonas(builtinDir = builtinPersonaDir(), userDir = userPersonaDir(), projectDir) {
    const catalog = new Map();
    const refused = [];
    addVariants(catalog, refused, builtinDir, 'built-in');
    addVariants(catalog, refused, userDir, 'user');
    if (projectDir)
        addVariants(catalog, refused, projectDir, 'project');
    return Object.assign(new Map([...catalog.entries()].sort(([a], [b]) => a.localeCompare(b))), { refused });
}
/** Language subtags: `pt-BR` and `pt_BR` (as in `REIN_LANG=pt_BR`) share the primary `pt`. */
function primarySubtag(lang) {
    return lang.toLowerCase().split(/[-_]/)[0] ?? '';
}
/**
 * Which of `available` serves `lang`: the exact tag, else the first one (in name order) with the
 * same primary subtag, case ignored, so `pt`, `pt-PT`, `pt-br` and `pt_BR` get `pt-BR`. Undefined
 * when none does; the caller then falls back to English. Personas and team texts both use it, so a
 * team never mixes languages.
 */
export function matchLang(lang, available) {
    const langs = [...available];
    if (langs.includes(lang))
        return lang;
    const primary = primarySubtag(lang);
    return langs.sort().find((l) => primarySubtag(l) === primary);
}
/** Picks the requested language (see matchLang), then English, then whatever exists. */
export function resolveVariant(persona, lang) {
    const match = matchLang(lang, persona.variants.keys());
    if (match !== undefined)
        return { variant: persona.variants.get(match), fellBack: false };
    const fallback = persona.variants.get(DEFAULT_LANG) ?? persona.variants.values().next().value;
    if (!fallback)
        throw new Error(`Persona "${persona.name}" has no files.`);
    return { variant: fallback, fellBack: true };
}
/**
 * The model and effort a persona declares for sessions in `lang` and cost tier `tier`, field by
 * field: the variant the session uses (its `tier-*:` line, then `model:`/`effort:`), then the
 * English one the same way. So a persona without tier lines runs on `model:`/`effort:` in every
 * tier. `default` declares no default and stops the fallback (how an override drops a built-in's
 * model). `warnings` are those of the variants consulted.
 */
export function personaTuning(persona, lang, tier = DEFAULT_TIER) {
    const { variant } = resolveVariant(persona, lang);
    const en = persona.variants.get(DEFAULT_LANG);
    const declared = (v) => [tier === DEFAULT_TIER ? undefined : v.tiers?.[tier], v];
    const candidates = declared(variant);
    const warnings = [...variant.warnings];
    if (en && en !== variant && ['model', 'effort'].some((key) => candidates.every((c) => c?.[key] === undefined))) {
        candidates.push(...declared(en));
        for (const warning of en.warnings)
            if (!warnings.includes(warning))
                warnings.push(warning);
    }
    return { ...pickTuning(...candidates), warnings };
}
/**
 * Model and effort by precedence: for each field, the first candidate that sets it. `default` sets
 * it to nothing (Claude Code's default), so later candidates are not consulted.
 */
export function pickTuning(...candidates) {
    const pick = (key) => {
        const value = candidates.find((c) => c?.[key] !== undefined)?.[key];
        return value === 'default' ? undefined : value;
    };
    const tuning = {};
    const model = pick('model');
    const effort = pick('effort');
    if (model)
        tuning.model = model;
    if (effort)
        tuning.effort = effort;
    return tuning;
}
/**
 * Where a member with this persona works in a team: the `workspace:` of the variant the session
 * uses, else of the English one (as for the model), else `worktree`, so a custom persona is isolated.
 * `declared` says whether a file set it.
 */
export function personaWorkspace(persona, lang) {
    const workspace = resolveVariant(persona, lang).variant.workspace ?? persona.variants.get(DEFAULT_LANG)?.workspace;
    return { workspace: workspace ?? DEFAULT_WORKSPACE, declared: workspace !== undefined };
}
/** `opus·medium` for a table column: `-` for a missing field, a lone `-` when both are. */
export function tuningCell(tuning) {
    if (!tuning.model && !tuning.effort)
        return '-';
    return `${tuning.model ?? '-'}·${tuning.effort ?? '-'}`;
}
/** `opus, medium` for a persona's tuning, or '' when it declares neither. */
export function tuningLabel(tuning, separator = ', ') {
    if (!tuning.model && !tuning.effort)
        return '';
    return [tuning.model ?? 'default model', tuning.effort ?? 'default effort'].join(separator);
}
/**
 * `rein --list` lines: flag, languages and source, model·effort in each cost tier, where the persona
 * works in a team, description. The tier columns and their header show only when some persona declares
 * a model or effort, and the workspace column only when some declares a `workspace:`; ⚠ marks a value
 * rein ignores (launching the persona says which).
 */
export function personaList(catalog, lang) {
    const rows = [...catalog.values()].map((persona) => {
        const { variant } = resolveVariant(persona, lang);
        const tunings = TIERS.map((tier) => personaTuning(persona, lang, tier));
        const { workspace, declared } = personaWorkspace(persona, lang);
        return {
            name: `--${persona.name}`,
            langs: `[${[...persona.variants.keys()].join(', ')}]${sourceTag(variant.source)}`,
            cells: tunings.map(tuningCell),
            workspace,
            warns: tunings.some((t) => t.warnings.length),
            declares: tunings.some((t) => t.model || t.effort || t.warnings.length),
            declaresWorkspace: declared,
            description: variant.description,
        };
    });
    const width = (texts) => Math.max(...texts.map((t) => t.length));
    const nameWidth = width(rows.map((r) => r.name));
    const langsWidth = width(rows.map((r) => r.langs));
    const tuned = rows.some((r) => r.declares);
    const placed = rows.some((r) => r.declaresWorkspace);
    const warned = rows.some((r) => r.warns);
    // The table columns, each as its header and a cell per row.
    const columns = [
        ...(tuned ? TIERS.map((tier, i) => ({ head: tier, cells: rows.map((r) => r.cells[i]) })) : []),
        ...(placed ? [{ head: 'workspace', cells: rows.map((r) => r.workspace) }] : []),
    ].map((column) => ({ ...column, width: width([column.head, ...column.cells]) }));
    const line = (name, langs, cells, mark, description) => {
        const table = columns.map((column, i) => `${cells[i].padEnd(column.width)}  `).join('');
        return `  ${name.padEnd(nameWidth)}  ${langs.padEnd(langsWidth)}  ${table}${warned ? `${mark.padEnd(1)}  ` : ''}${description}`.trimEnd();
    };
    return [
        ...(columns.length && rows.length ? [line('', '', columns.map((c) => c.head), '', '')] : []),
        ...rows.map((r, row) => line(r.name, r.langs, columns.map((c) => c.cells[row]), r.warns ? '⚠' : '', r.description)),
    ];
}
export function sourceTag(source) {
    return source === 'built-in' ? '' : ` (${source})`;
}
const NO_TEAM = 'This session is not part of a rein team. Start one with `rein team`.';
const NO_ADR_DIR = '~/.config/rein/projects/<key>/adr';
/**
 * Fills the placeholders a persona can use: `{{USER_PERSONA_DIR}}`, `{{PROJECT_PERSONA_DIR}}`,
 * `{{PERSONAS}}` (one line per existing persona with its languages, source, model and effort, and description), `{{TEAM}}`,
 * `{{REIN_MANUAL}}`, `{{CLAUDE_CODE}}` (the shared guidance on using Claude Code's subagents, in the
 * language of the persona text), `{{EARS_GUIDE}}` (the path of the spec-writing guide, in that language) and
 * `{{ADR_DIR}}` (the project's own folder for ADRs, outside the repository). Blocks go in first, as is, so a placeholder quoted by the text the
 * other placeholders insert is left alone.
 */
export function renderPersona(body, context) {
    const personas = [...context.catalog.values()]
        .map((p) => {
        const langs = [...p.variants.values()].map((v) => `${v.lang}${sourceTag(v.source)}`).join(', ');
        const description = (p.variants.get('en') ?? [...p.variants.values()][0])?.description;
        const tuning = tuningLabel(personaTuning(p, context.lang ?? DEFAULT_LANG, context.tier));
        return `- ${p.name}: ${langs}${tuning ? ` (${tuning})` : ''}${description ? ` — ${description}` : ''}`;
    })
        .join('\n');
    const textLang = context.textLang ?? context.lang ?? DEFAULT_LANG;
    return body
        .replaceAll('{{CLAUDE_CODE}}', () => readBlock('claude-code', textLang, context.blockDir))
        .replaceAll('{{EARS_GUIDE}}', () => guidePath('ears-specs', textLang, context.guideDir))
        .replaceAll('{{ADR_DIR}}', context.adrDir ?? NO_ADR_DIR)
        .replaceAll('{{USER_PERSONA_DIR}}', context.userDir)
        .replaceAll('{{PROJECT_PERSONA_DIR}}', context.projectDir)
        .replaceAll('{{PERSONAS}}', personas || '(none)')
        .replaceAll('{{TEAM}}', context.team ?? NO_TEAM)
        .replaceAll('{{REIN_MANUAL}}', context.manual ?? '');
}
