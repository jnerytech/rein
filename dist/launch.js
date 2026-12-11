import { spawn } from 'node:child_process';
import { unknownPersona } from './args.js';
import { buildClaudeArgs, forwardsFlag, shouldNameSession } from './command.js';
import { checkoutRoot, loadContext } from './context.js';
import { personaTuning, pickTuning, projectPersonaDir, renderPersona, resolveVariant, userPersonaDir, } from './personas.js';
import { lookupProject } from './project.js';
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
        prompt = renderPersona(variant.body, {
            userDir: userPersonaDir(),
            projectDir: projectPersonaDir(),
            catalog,
            team: extras.team,
            manual: extras.manual,
            lang: options.lang,
            textLang: variant.lang,
        });
        const cwd = extras.cwd ?? process.cwd();
        const context = loadContext(checkoutRoot(cwd), lookupProject(cwd, extras.env).key, persona.name, extras.env);
        for (const warning of context.warnings)
            console.error(`rein: ${warning}`);
        // Like a project persona, these come from the repository: say so.
        for (const file of context.files)
            if (file.layer === 'repo')
                console.error(`rein: using project context ${file.path}`);
        if (context.text)
            prompt = `${prompt}\n\n${context.text}`;
    }
    if (extras.appendix)
        prompt = prompt ? `${prompt}\n\n${extras.appendix}` : extras.appendix;
    const name = !options.name && shouldNameSession(options) ? suggestSessionName(process.cwd(), options.persona) : undefined;
    return buildClaudeArgs(options, prompt, name);
}
