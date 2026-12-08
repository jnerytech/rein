#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs, unknownPersona, UsageError } from './args.js';
import { buildClaudeArgs, formatCommand, shouldNameSession } from './command.js';
import { runInteractive } from './interactive.js';
import { loadPersonas, projectPersonaDir, renderPersona, resolveVariant, sourceTag, userPersonaDir, } from './personas.js';
import { resumableSessions, suggestSessionName, timeAgo } from './session-name.js';
const HELP = `rein - launch Claude Code with a persona

Usage:
  rein                        Interactive menu to configure the session
  rein --<persona> [args...]  Start claude with that persona (yolo by default)
  rein --plain [args...]      Start claude with rein's defaults, no persona

Options:
  --persona <name>   Same as --<name>
  --lang <tag>       Persona language (default: en, or $REIN_LANG); e.g. pt-BR
  --pt               Shortcut for --lang pt-BR
  --safe             Keep Claude's normal permission prompts (same as --mode default)
  --mode <mode>      yolo | default | acceptEdits | plan
  -i, --interactive  Open the menu even with other arguments
  --list             List available personas
  --last             Resume this folder's latest saved session of the persona
                     (starts a new one if there is none)
  --print-cmd        Print the claude command instead of running it
  -h, --help         Show this help
  --version          Show rein's version

Any other argument is passed to claude unchanged (e.g. -c, --model opus, "a prompt").
New persona sessions are named <folder>-<persona>-<NN> unless you pass --name, -c or --resume.
A session only keeps its number once you send it a message; empty ones are not saved.

Personas: built-in, then <lang>/<name>.md files in ${userPersonaDir()} (yours),
then in .rein/personas of the current project (shared through its repository); later ones win.
Environment: REIN_LANG (default persona language), REIN_CLAUDE_BIN (claude binary)`;
function version() {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return pkg.version;
}
function printList(catalog, lang) {
    if (catalog.size === 0) {
        console.log('No personas found.');
        return;
    }
    const width = Math.max(...[...catalog.keys()].map((n) => n.length));
    for (const persona of catalog.values()) {
        const { variant } = resolveVariant(persona, lang);
        const langs = [...persona.variants.keys()].join(', ');
        console.log(`  --${persona.name.padEnd(width)}  [${langs}]${sourceTag(variant.source)}  ${variant.description}`);
    }
}
function launch(bin, args) {
    const child = spawn(bin, args, { stdio: 'inherit' });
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
        if (signal)
            process.kill(process.pid, signal);
        else
            process.exit(code ?? 0);
    });
}
/** Resolves the persona text and session name, then builds the claude argv. */
function prepare(catalog, options) {
    let prompt;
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
        });
    }
    const name = !options.name && shouldNameSession(options) ? suggestSessionName(process.cwd(), options.persona) : undefined;
    return buildClaudeArgs(options, prompt, name);
}
/** For --last: switch to resuming the newest saved session of the persona, if there is one. */
function resumeLast(options) {
    const [latest] = resumableSessions(process.cwd(), options.persona);
    if (!latest) {
        console.error(`rein: no saved ${options.persona} session in this folder; starting a new one.`);
        return;
    }
    console.error(`rein: resuming ${latest.name} (${timeAgo(latest.updatedAt)}).`);
    options.session = 'resume';
    options.resumeId = latest.id;
}
async function main() {
    const bin = process.env.REIN_CLAUDE_BIN || 'claude';
    const catalog = loadPersonas(undefined, undefined, projectPersonaDir());
    const parsed = parseArgs(process.argv.slice(2), new Set(catalog.keys()));
    switch (parsed.action) {
        case 'help':
            console.log(HELP);
            return;
        case 'version':
            console.log(version());
            return;
        case 'list':
            printList(catalog, parsed.lang);
            return;
        case 'interactive': {
            if (!process.stdin.isTTY || !process.stdout.isTTY) {
                console.log(HELP);
                return;
            }
            const { options, confirmed } = await runInteractive(catalog, bin);
            if (!confirmed)
                return;
            launch(bin, prepare(catalog, options));
            return;
        }
        case 'launch': {
            if (parsed.last)
                resumeLast(parsed.options);
            const args = prepare(catalog, parsed.options);
            if (parsed.printCmd)
                console.log(formatCommand(bin, args));
            else
                launch(bin, args);
            return;
        }
    }
}
main().catch((err) => {
    if (err instanceof Error && err.name === 'ExitPromptError')
        process.exit(130);
    if (err instanceof UsageError) {
        console.error(`rein: ${err.message}\nRun "rein --help" for usage.`);
        process.exit(2);
    }
    console.error(err instanceof Error ? `rein: ${err.message}` : err);
    process.exit(1);
});
