import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { unknownPersona } from './args.js';
import { buildClaudeArgs, forwardsFlag, shouldNameSession } from './command.js';
import { checkoutRoot, contextBlock, linesLabel, loadContext, MAX_CONTEXT_LINES } from './context.js';
import { personaTuning, pickTuning, projectPersonaDir, renderPersona, resolveVariant, userPersonaDir, } from './personas.js';
import { lookupProject, projectKeyDir } from './project.js';
import { suggestSessionName } from './session-name.js';
export function claudeBin(env = process.env) {
    return env.REIN_CLAUDE_BIN || 'claude';
}
/** Runs claude in the foreground and exits rein with claude's exit code. */
export function launch(bin, args, hooks = {}) {
    const env = { ...process.env };
    for (const [key, value] of Object.entries(hooks.env ?? {})) {
        if (value === undefined)
            delete env[key];
        else
            env[key] = value;
    }
    const child = spawn(bin, args, { stdio: 'inherit', env });
    // The terminal sends Ctrl+C to claude too; rein just waits for it to finish.
    const ignore = () => { };
    process.on('SIGINT', ignore);
    process.on('SIGTERM', () => child.kill('SIGTERM'));
    child.on('error', (err) => {
        if (err.code === 'ENOENT') {
            console.error(`rein: "${bin}" not found. Install Claude Code or set REIN_CLAUDE_BIN.`);
        }
        else {
            console.error(`rein: could not start ${bin}: ${err.message}`);
        }
        process.exit(127);
    });
    child.on('exit', (code, signal) => {
        process.off('SIGINT', ignore);
        hooks.onExit?.();
        if (signal)
            process.kill(process.pid, signal);
        else
            process.exit(code ?? 0);
    });
}
/** The most bytes one argument can carry on Linux (MAX_ARG_STRLEN, less the final NUL). */
const MAX_ARG_BYTES = 128 * 1024 - 1;
/**
 * `prompt`, then the project context of `persona`, then `appendix`: the system prompt argument, and
 * the context files it takes, which are also listed on stderr. One that would make the argument too
 * long for claude to start is left out whole, with those after it.
 */
function withProjectContext(prompt, persona, textLang, key, extras) {
    const cwd = extras.cwd ?? process.cwd();
    const { files, warnings } = loadContext(checkoutRoot(cwd), key, persona, extras.env);
    for (const warning of warnings)
        console.error(`rein: ${warning}`);
    const compose = (taken) => [prompt, contextBlock(taken, textLang, extras.env), extras.appendix].filter(Boolean).join('\n\n');
    let fit = files.length;
    while (fit > 0 && Buffer.byteLength(compose(files.slice(0, fit))) > MAX_ARG_BYTES)
        fit--;
    const taken = files.slice(0, fit);
    for (const file of taken)
        console.error(`rein: context ${file.path} (${file.layer}, ${linesLabel(file.lines)})`);
    for (const file of files.slice(fit)) {
        console.error(`rein: skipping context file ${file.path}: the system prompt would pass the ${MAX_ARG_BYTES} bytes one argument can carry`);
    }
    const lines = taken.reduce((sum, file) => sum + file.lines, 0);
    if (lines > MAX_CONTEXT_LINES) {
        console.error(`rein: the project context of this session is ${linesLabel(lines)}, over ${MAX_CONTEXT_LINES}; ` +
            `nothing is cut, but consider trimming it (rein context status ${persona})`);
    }
    return { prompt: compose(taken), files: taken.map((file) => file.path) };
}
/**
 * A solo session's model and effort: what the user chose (`options`, or `--model`/`--effort`
 * forwarded to claude before any `--`), else the persona's. A forwarded flag is never doubled.
 */
export function withPersonaTuning(catalog, options) {
    const persona = options.persona ? catalog.get(options.persona) : undefined;
    if (!persona)
        return { options, warnings: [] };
    const { warnings, ...declared } = personaTuning(persona, options.lang);
    const forwarded = {
        model: forwardsFlag(options.passthrough, '--model') ? 'default' : undefined,
        effort: forwardsFlag(options.passthrough, '--effort') ? 'default' : undefined,
    };
    const tuning = pickTuning({ model: options.model, effort: options.effort }, forwarded, declared);
    return { options: { ...options, model: tuning.model, effort: tuning.effort }, warnings };
}
/** Resolves the persona text, its project context and the session name, then builds the claude argv. */
export function prepare(catalog, options, extras = {}) {
    let prompt;
    let files = [];
    if (extras.personaTuning !== false) {
        const tuned = withPersonaTuning(catalog, options);
        for (const warning of tuned.warnings)
            console.error(`rein: ${warning}`);
        options = tuned.options;
    }
    if (options.persona) {
        const persona = catalog.get(options.persona);
        if (!persona)
            throw unknownPersona(options.persona, new Set(catalog.keys()));
        const { variant, fellBack } = resolveVariant(persona, options.lang);
        if (fellBack) {
            console.error(`rein: no "${options.lang}" version of ${persona.name}; using "${variant.lang}".`);
        }
        if (variant.source === 'project') {
            // Project personas come from the repository; say so, since they shape a session that may run in yolo mode.
            console.error(`rein: using project persona ${variant.path}`);
        }
        // Read-only: a project not yet recorded gets its record when its session opens (openSessionProject), not here.
        const { key } = lookupProject(extras.cwd ?? process.cwd(), extras.env);
        const rendered = renderPersona(variant.body, {
            userDir: userPersonaDir(),
            projectDir: projectPersonaDir(),
            catalog,
            team: extras.team,
            manual: extras.manual,
            adrDir: join(projectKeyDir(key, extras.env), 'adr'),
            tier: extras.tier,
            lang: options.lang,
            textLang: variant.lang,
        });
        ({ prompt, files } = withProjectContext(rendered, persona.name, variant.lang, key, extras));
    }
    else {
        prompt = extras.appendix;
    }
    if (extras.passthrough)
        options = { ...options, passthrough: extras.passthrough(files) };
    const name = !options.name && shouldNameSession(options) ? suggestSessionName(process.cwd(), options.persona) : undefined;
    return buildClaudeArgs(options, prompt, name);
}
