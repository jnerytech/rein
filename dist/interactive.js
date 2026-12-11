import { confirm, intro, isCancel, MULTISELECT_INSTRUCTIONS, note, outro, select, SELECT_INSTRUCTIONS, text } from '@clack/prompts';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { styleText } from 'node:util';
import { withPromptRefresh } from './claude-cli.js';
import { buildClaudeArgs, formatCommand } from './command.js';
import { withPersonaTuning } from './launch.js';
import { MENU_TEXTS, textsFor } from './menu-texts.js';
import { DEFAULT_LANG, EFFORT_LEVELS, isPermissionMode, SESSION_MODES, } from './options.js';
import { matchLang, personaTuning, resolveVariant } from './personas.js';
import { openProject } from './project.js';
import { resumableSessions, suggestSessionName, timeAgo } from './session-name.js';
import { RUN_ENV } from './team/session-args.js';
export const NONE = '';
const START_CHOICES = ['persona', 'team'];
export const LANG_LABELS = {
    en: 'English',
    'pt-BR': 'Português (Brasil)',
};
const PERMISSION_CHOICES = ['yolo', 'default', 'acceptEdits', 'plan'];
/** Thrown when the user cancels the menu (Ctrl+C or Esc). */
export class MenuCancelled extends Error {
    name = 'MenuCancelled';
}
/** Unwraps a prompt answer, turning clack's cancel symbol into `MenuCancelled`. */
export async function ask(answer, texts = MENU_TEXTS.en) {
    const value = await answer;
    if (isCancel(value)) {
        outro(texts.cancelled);
        throw new MenuCancelled();
    }
    return value;
}
/**
 * `openProject` as a session opens from this terminal, in the session's language: it asks only when
 * someone can answer, which is never in a team's session.
 */
export async function openSessionProject(cwd, catalog, lang, env = process.env, tty = Boolean(process.stdin.isTTY && process.stdout.isTTY), answer) {
    const texts = textsFor(lang);
    const reply = answer ?? ((message) => ask(confirm({ message, active: texts.yes, inactive: texts.no }), texts));
    await openProject(cwd, { personas: new Set(catalog.keys()), env, texts, confirm: tty && !env[RUN_ENV] ? reply : undefined });
}
/** How many saved sessions of the persona the Session step offers to resume. */
const MAX_RESUME_CHOICES = 5;
export const MODEL_CHOICES = [NONE, 'opus', 'sonnet', 'haiku'];
export const EFFORT_CHOICES = [NONE, ...EFFORT_LEVELS];
export function lastChoicesPath(env = process.env) {
    const configHome = env.XDG_CONFIG_HOME || join(homedir(), '.config');
    return join(configHome, 'rein', 'last.json');
}
function readLastChoices(path) {
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    }
    catch {
        return {};
    }
}
function saveLastChoices(path, choices) {
    try {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, `${JSON.stringify(choices, null, 2)}\n`);
    }
    catch {
        // Remembering choices is a convenience; never block a launch on it.
    }
}
/** The next menu opens in this language, and offers it to personas and teams. */
export function rememberLang(lang) {
    const path = lastChoicesPath();
    saveLastChoices(path, { ...readLastChoices(path), lang });
}
/** Keeps a remembered default only if it is still one of the choices. */
function validDefault(value, allowed) {
    return value !== undefined && allowed.includes(value) ? value : undefined;
}
function label(value, fallback) {
    return value === NONE ? fallback : value;
}
export function menuLanguage(flag, env = process.env) {
    const given = flag || env.REIN_LANG || undefined;
    const lang = given ?? readLastChoices(lastChoicesPath(env)).lang ?? DEFAULT_LANG;
    const found = matchLang(lang, Object.keys(MENU_TEXTS));
    return {
        given,
        lang,
        texts: textsFor(lang),
        ...(given && !found ? { notice: `no "${given}" version of the menu; using "${DEFAULT_LANG}".` } : {}),
    };
}
/** clack words the key hints under a list in English; replacing its exported lists is how to change them. */
export function wordKeyHints({ keys }) {
    const navigate = `${styleText('dim', '↑/↓')} ${keys.navigate}`;
    const confirmKey = `${styleText('dim', keys.enter)} ${keys.confirm}`;
    const mark = `${styleText('dim', keys.space)} ${keys.select}`;
    SELECT_INSTRUCTIONS.splice(0, SELECT_INSTRUCTIONS.length, navigate, confirmKey);
    MULTISELECT_INSTRUCTIONS.splice(0, MULTISELECT_INSTRUCTIONS.length, navigate, mark, confirmKey);
}
/** Walks the user through the session settings. Throws `MenuCancelled` on Ctrl+C or Esc. */
export async function runInteractive(catalog, claudeBin, cwd = process.cwd(), { header = true, language = menuLanguage() } = {}) {
    const lastPath = lastChoicesPath();
    const last = readLastChoices(lastPath);
    const t = language.texts;
    wordKeyHints(t);
    // Off when the user comes back from the team menu: the header is already on screen.
    if (header)
        intro('rein');
    const start = await ask(select({
        message: t.start.message,
        options: [
            { value: 'persona', label: t.start.persona, hint: t.start.personaHint },
            { value: 'team', label: t.start.team, hint: t.start.teamHint },
        ],
        initialValue: validDefault(last.start, START_CHOICES) ?? 'persona',
    }), t);
    if (start === 'team') {
        saveLastChoices(lastPath, { ...last, start });
        return { options: { lang: DEFAULT_LANG, permission: 'yolo', session: 'new', passthrough: [] }, confirmed: false, startTeam: true };
    }
    const personaNames = [...catalog.keys()];
    const persona = await ask(select({
        message: t.session.persona,
        options: [
            ...personaNames.map((name) => {
                const variant = resolveVariant(catalog.get(name), language.lang).variant;
                return { value: name, label: `${name}${t.personaSource[variant.source]}`, hint: variant.description || undefined };
            }),
            { value: NONE, label: t.session.none, hint: t.session.noneHint },
        ],
        initialValue: validDefault(last.persona, [...personaNames, NONE]),
        maxItems: 10,
    }), t);
    const langs = persona ? [...catalog.get(persona).variants.keys()] : [];
    const askLang = (current) => ask(select({
        message: t.session.language,
        options: langs.map((value) => ({ value, label: LANG_LABELS[value] ?? value })),
        initialValue: matchLang(current, langs) ?? validDefault(DEFAULT_LANG, langs),
    }), t);
    let lang = language.lang;
    // A language given on the way in is not asked again; the last step offers to change it.
    const given = language.given && langs.length > 1 ? matchLang(language.given, langs) : undefined;
    if (given)
        lang = given;
    else if (langs.length > 1)
        lang = await askLang(lang);
    const permission = await ask(select({
        message: t.session.permissions,
        options: PERMISSION_CHOICES.map((value) => ({ value, label: value, hint: t.session.permissionHints[value] })),
        initialValue: last.permission && isPermissionMode(last.permission) ? last.permission : 'yolo',
    }), t);
    // "default" leaves the field unset: the persona's value applies, else Claude Code's.
    const declared = persona ? personaTuning(catalog.get(persona), lang) : {};
    const model = await ask(select({
        message: t.session.model,
        options: MODEL_CHOICES.map((value) => ({ value, label: label(value, t.defaultValue(declared.model)) })),
        initialValue: validDefault(last.model ?? NONE, MODEL_CHOICES),
    }), t);
    const effort = await ask(select({
        message: t.session.effort,
        options: EFFORT_CHOICES.map((value) => ({ value, label: label(value, t.defaultValue(declared.effort)) })),
        initialValue: validDefault(last.effort ?? NONE, EFFORT_CHOICES),
    }), t);
    // Saved sessions of this persona here can be resumed by name; `id:` marks those choices.
    const saved = persona ? resumableSessions(cwd, persona).slice(0, MAX_RESUME_CHOICES) : [];
    const sessionChoice = await ask(select({
        message: t.session.message,
        options: [
            { value: 'new', label: t.session.new },
            ...saved.map((s) => ({
                value: `id:${s.id}`,
                label: t.session.resumeNamed(s.name),
                hint: t.session.lastUsed(timeAgo(s.updatedAt, new Date(), t.ago)),
            })),
            { value: 'continue', label: t.session.continue },
            { value: 'resume', label: t.session.resume },
        ],
        initialValue: validDefault(last.session, SESSION_MODES) ?? 'new',
    }), t);
    const resumeId = sessionChoice.startsWith('id:') ? sessionChoice.slice(3) : undefined;
    const session = resumeId ? 'resume' : sessionChoice;
    let name;
    if (persona && session === 'new') {
        const suggested = suggestSessionName(cwd, persona);
        name =
            (await ask(text({
                message: t.session.name,
                initialValue: suggested,
                defaultValue: suggested,
            }), t)).trim() || undefined;
    }
    let options;
    let confirmed;
    for (;;) {
        const chosen = {
            persona: persona || undefined,
            lang,
            permission,
            model: model || undefined,
            effort: effort || undefined,
            session,
            resumeId,
            name,
            passthrough: [],
        };
        // Here, so the command shown below is the one that runs.
        options = withPromptRefresh(chosen, claudeBin);
        const promptLabel = persona ? t.session.prompt(persona, resolveVariant(catalog.get(persona), lang).variant.lang) : undefined;
        // The persona's model and effort as prepare() adds them; its warnings print at launch.
        const args = buildClaudeArgs(withPersonaTuning(catalog, options).options, promptLabel ? 'persona' : undefined);
        note(formatCommand(claudeBin, args, promptLabel), t.session.command);
        if (!given) {
            confirmed = await ask(confirm({ message: t.session.launch, initialValue: true, active: t.yes, inactive: t.no }), t);
            break;
        }
        const decision = await ask(select({
            message: t.session.launch,
            options: [
                { value: 'launch', label: t.session.launchChoice },
                { value: 'language', label: t.session.changeLanguage },
                { value: 'cancel', label: t.session.cancel, hint: t.session.cancelHint },
            ],
            initialValue: 'launch',
        }), t);
        if (decision !== 'language') {
            confirmed = decision === 'launch';
            break;
        }
        lang = await askLang(lang);
    }
    outro(confirmed ? t.session.starting : t.session.notLaunched);
    if (confirmed) {
        saveLastChoices(lastPath, {
            start,
            persona,
            lang,
            permission,
            model,
            effort,
            // Resuming one specific session is a one-off; remember a plain new session instead.
            session: resumeId ? 'new' : session,
        });
    }
    return { options, confirmed };
}
