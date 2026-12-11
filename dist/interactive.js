import { confirm, intro, isCancel, MULTISELECT_INSTRUCTIONS, note, outro, S_BAR, S_STEP_CANCEL, S_STEP_SUBMIT, select, SELECT_INSTRUCTIONS, text, unicodeOr, } from '@clack/prompts';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { emitKeypressEvents } from 'node:readline';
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
/** Thrown when the user leaves the menu: Ctrl+C, or Esc where there is no step to go back to. */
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
/** The answer that goes one step back: the "← Back" option of a list, or Esc on a step. */
export const BACK = '\u0000back';
/**
 * `ask` for a step that has one before it: Esc answers `BACK`, Ctrl+C still cancels the menu.
 * clack reports both as the same cancel, and its aliases cannot be removed, so the key is read
 * from stdin, where clack itself reads it. clack's listener, added first, settles the prompt in that
 * same keypress dispatch; ours still runs before the `await` here resumes.
 */
export async function askStep(answer, texts) {
    let escaped = false;
    const watch = (_input, key) => {
        escaped = key?.name === 'escape';
    };
    process.stdin.on('keypress', watch);
    try {
        const value = await answer;
        return isCancel(value) && escaped ? BACK : await ask(Promise.resolve(value), texts);
    }
    finally {
        process.stdin.off('keypress', watch);
    }
}
/**
 * Waits for `work` under a spinner, with the keys of a step: Esc stops waiting and answers `BACK`
 * (`work` goes on), Ctrl+C cancels the menu. clack's own spinner ends the process on either key.
 */
export async function waitStep(work, message, done, texts) {
    const { stdin, stdout } = process;
    const frames = [unicodeOr('◒', '•'), unicodeOr('◐', 'o'), unicodeOr('◓', 'O'), unicodeOr('◑', '0')];
    const draw = (symbol, words) => stdout.write(`\r\u001b[K${symbol}  ${words}`);
    let frame = 0;
    const spin = () => draw(styleText('magenta', frames[frame++ % frames.length]), message);
    let press;
    const pressed = new Promise((resolve) => (press = resolve));
    const watch = (_input, key) => {
        if (key?.name === 'escape')
            press('esc');
        else if (key?.ctrl && key.name === 'c')
            press('ctrl-c');
    };
    emitKeypressEvents(stdin);
    stdin.on('keypress', watch);
    if (stdin.isTTY)
        stdin.setRawMode(true);
    stdin.resume();
    // The guide line above it and a hidden cursor, as clack draws its own.
    stdout.write(`\u001b[?25l${styleText('gray', S_BAR)}\n`);
    spin();
    const timer = setInterval(spin, 100);
    try {
        const first = await Promise.race([work.then((value) => ({ value })), pressed]);
        clearInterval(timer);
        if (typeof first !== 'string') {
            draw(styleText('green', S_STEP_SUBMIT), `${done(first.value)}\n`);
            return first.value;
        }
        draw(styleText('red', S_STEP_CANCEL), `${message}\n`);
        if (first === 'esc')
            return BACK;
        outro(texts.cancelled);
        throw new MenuCancelled();
    }
    finally {
        clearInterval(timer);
        stdin.off('keypress', watch);
        if (stdin.isTTY)
            stdin.setRawMode(false);
        stdin.pause();
        stdout.write('\u001b[?25h');
    }
}
/**
 * Runs `steps` in order. "Back" returns to the last step that asked something (skipped steps are
 * passed over); back from the first one ends the walk with 'back'. `fromEnd` starts on the last
 * step, as if every earlier one had been asked: how a walk nested in a step is returned to.
 */
export async function walk(steps, fromEnd = false) {
    const asked = fromEnd ? steps.slice(0, -1).map((_, i) => i) : [];
    let i = fromEnd ? steps.length - 1 : 0;
    let returning = false;
    while (i < steps.length) {
        const result = await steps[i](returning);
        returning = result === 'back';
        if (result === 'back') {
            const previous = asked.pop();
            if (previous === undefined)
                return 'back';
            i = previous;
        }
        else {
            if (result === 'next')
                asked.push(i);
            i++;
        }
    }
    return 'done';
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
/**
 * clack words the key hints under a list in English; replacing its exported lists is how to change
 * them. `back` adds the Esc hint, for the lists where Esc goes one step back.
 */
export function wordKeyHints({ keys }, back = false) {
    const navigate = `${styleText('dim', '↑/↓')} ${keys.navigate}`;
    const confirmKey = `${styleText('dim', keys.enter)} ${keys.confirm}`;
    const mark = `${styleText('dim', keys.space)} ${keys.select}`;
    const esc = back ? [`${styleText('dim', 'Esc:')} ${keys.back}`] : [];
    SELECT_INSTRUCTIONS.splice(0, SELECT_INSTRUCTIONS.length, navigate, confirmKey, ...esc);
    MULTISELECT_INSTRUCTIONS.splice(0, MULTISELECT_INSTRUCTIONS.length, navigate, mark, confirmKey, ...esc);
}
/**
 * Walks the user through the session settings. Esc goes one step back; on the first step it throws
 * `MenuCancelled`, as Ctrl+C does anywhere.
 */
export async function runInteractive(catalog, claudeBin, cwd = process.cwd(), { header = true, language = menuLanguage() } = {}) {
    const lastPath = lastChoicesPath();
    const last = readLastChoices(lastPath);
    const t = language.texts;
    // Off when the user comes back from the team menu: the header is already on screen.
    if (header)
        intro('rein');
    const personaNames = [...catalog.keys()];
    // The answers so far: a step asked again starts on them.
    let persona = validDefault(last.persona, [...personaNames, NONE]);
    let lang = language.lang;
    let permission = last.permission && isPermissionMode(last.permission) ? last.permission : 'yolo';
    let model = validDefault(last.model ?? NONE, MODEL_CHOICES) ?? NONE;
    let effort = validDefault(last.effort ?? NONE, EFFORT_CHOICES) ?? NONE;
    let sessionChoice = validDefault(last.session, SESSION_MODES) ?? 'new';
    let typedName;
    let options;
    let confirmed = false;
    const langsOf = () => (persona ? [...catalog.get(persona).variants.keys()] : []);
    /** A language given on the way in, when the persona has a choice to make. */
    const givenLang = () => {
        const langs = langsOf();
        return language.given && langs.length > 1 ? matchLang(language.given, langs) : undefined;
    };
    const askLang = () => {
        const langs = langsOf();
        return askStep(select({
            message: t.session.language,
            options: langs.map((value) => ({ value, label: LANG_LABELS[value] ?? value })),
            initialValue: matchLang(lang, langs) ?? validDefault(DEFAULT_LANG, langs),
        }), t);
    };
    const resumeIdOf = () => (sessionChoice.startsWith('id:') ? sessionChoice.slice(3) : undefined);
    const sessionOf = () => (resumeIdOf() ? 'resume' : sessionChoice);
    const personaStep = async () => {
        const picked = await askStep(select({
            message: t.session.persona,
            options: [
                ...personaNames.map((name) => {
                    const variant = resolveVariant(catalog.get(name), language.lang).variant;
                    return { value: name, label: `${name}${t.personaSource[variant.source]}`, hint: variant.description || undefined };
                }),
                { value: NONE, label: t.session.none, hint: t.session.noneHint },
            ],
            initialValue: persona,
            maxItems: 10,
        }), t);
        if (picked === BACK)
            return 'back';
        // A name typed for another persona would mislead.
        if (picked !== persona)
            typedName = undefined;
        persona = picked;
        return 'next';
    };
    const langStep = async () => {
        const langs = langsOf();
        // A language given on the way in is not asked; the last step offers to change it.
        const given = givenLang();
        if (given) {
            if (!langs.includes(lang))
                lang = given;
            return 'skip';
        }
        if (langs.length <= 1) {
            lang = language.lang;
            return 'skip';
        }
        const picked = await askLang();
        if (picked === BACK)
            return 'back';
        lang = picked;
        return 'next';
    };
    const permissionStep = async () => {
        const picked = await askStep(select({
            message: t.session.permissions,
            options: PERMISSION_CHOICES.map((value) => ({ value, label: value, hint: t.session.permissionHints[value] })),
            initialValue: permission,
        }), t);
        if (picked === BACK)
            return 'back';
        permission = picked;
        return 'next';
    };
    // "default" leaves the field unset: the persona's value applies, else Claude Code's.
    const declared = () => (persona ? personaTuning(catalog.get(persona), lang) : {});
    const modelStep = async () => {
        const picked = await askStep(select({
            message: t.session.model,
            options: MODEL_CHOICES.map((value) => ({ value, label: label(value, t.defaultValue(declared().model)) })),
            initialValue: model,
        }), t);
        if (picked === BACK)
            return 'back';
        model = picked;
        return 'next';
    };
    const effortStep = async () => {
        const picked = await askStep(select({
            message: t.session.effort,
            options: EFFORT_CHOICES.map((value) => ({ value, label: label(value, t.defaultValue(declared().effort)) })),
            initialValue: effort,
        }), t);
        if (picked === BACK)
            return 'back';
        effort = picked;
        return 'next';
    };
    const sessionStep = async () => {
        // Saved sessions of this persona here can be resumed by name; `id:` marks those choices.
        const saved = persona ? resumableSessions(cwd, persona).slice(0, MAX_RESUME_CHOICES) : [];
        const picked = await askStep(select({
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
            initialValue: sessionChoice,
        }), t);
        if (picked === BACK)
            return 'back';
        sessionChoice = picked;
        return 'next';
    };
    const nameStep = async () => {
        if (!persona || sessionOf() !== 'new')
            return 'skip';
        const suggested = suggestSessionName(cwd, persona);
        const typed = await askStep(text({
            message: t.session.name,
            initialValue: typedName ?? suggested,
            defaultValue: suggested,
        }), t);
        if (typed === BACK)
            return 'back';
        typedName = typed.trim() || undefined;
        return 'next';
    };
    const launchStep = async () => {
        for (;;) {
            const session = sessionOf();
            const chosen = {
                persona: persona || undefined,
                lang,
                permission,
                model: model || undefined,
                effort: effort || undefined,
                session,
                resumeId: resumeIdOf(),
                name: persona && session === 'new' ? typedName : undefined,
                passthrough: [],
            };
            // Here, so the command shown below is the one that runs.
            options = withPromptRefresh(chosen, claudeBin);
            const promptLabel = persona ? t.session.prompt(persona, resolveVariant(catalog.get(persona), lang).variant.lang) : undefined;
            // The persona's model and effort as prepare() adds them; its warnings print at launch.
            const args = buildClaudeArgs(withPersonaTuning(catalog, options).options, promptLabel ? 'persona' : undefined);
            note(formatCommand(claudeBin, args, promptLabel), t.session.command);
            if (!givenLang()) {
                const answer = await askStep(confirm({ message: t.session.launch, initialValue: true, active: t.yes, inactive: t.no }), t);
                if (answer === BACK)
                    return 'back';
                confirmed = answer;
                return 'next';
            }
            const decision = await askStep(select({
                message: t.session.launch,
                options: [
                    { value: 'launch', label: t.session.launchChoice },
                    { value: 'language', label: t.session.changeLanguage },
                    { value: 'cancel', label: t.session.cancel, hint: t.session.cancelHint },
                ],
                initialValue: 'launch',
            }), t);
            if (decision === BACK)
                return 'back';
            if (decision !== 'language') {
                confirmed = decision === 'launch';
                return 'next';
            }
            // Esc on the language list leaves the language as it was.
            const picked = await askLang();
            if (picked !== BACK)
                lang = picked;
        }
    };
    const steps = [personaStep, langStep, permissionStep, modelStep, effortStep, sessionStep, nameStep, launchStep];
    let start = validDefault(last.start, START_CHOICES) ?? 'persona';
    for (;;) {
        // Nothing to go back to here: Esc leaves the menu.
        wordKeyHints(t);
        start = await ask(select({
            message: t.start.message,
            options: [
                { value: 'persona', label: t.start.persona, hint: t.start.personaHint },
                { value: 'team', label: t.start.team, hint: t.start.teamHint },
            ],
            initialValue: start,
        }), t);
        if (start === 'team') {
            saveLastChoices(lastPath, { ...last, start });
            return { options: { lang: DEFAULT_LANG, permission: 'yolo', session: 'new', passthrough: [] }, confirmed: false, startTeam: true };
        }
        wordKeyHints(t, true);
        if ((await walk(steps)) === 'done')
            break;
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
            session: resumeIdOf() ? 'new' : sessionOf(),
        });
    }
    return { options, confirmed };
}
