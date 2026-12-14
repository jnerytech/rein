import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { unknownPersona } from './args.js';
import { readBlock } from './blocks.js';
import { buildClaudeArgs, forwardsFlag, shouldNameSession } from './command.js';
import { contextBlock, linesLabel, loadContext, MAX_CONTEXT_LINES, type ContextFile } from './context.js';
import { checkoutRoot } from './locations.js';
import { textsFor } from './menu-texts.js';
import type { LaunchOptions, Tier } from './options.js';
import {
  personaTuning,
  pickTuning,
  projectPersonaDir,
  renderPersona,
  resolveVariant,
  userPersonaDir,
  type PersonaCatalog,
} from './personas.js';
import { ignoreReinDir, projectPaths } from './project.js';
import { suggestSessionName } from './session-name.js';
import { REIN_DIR } from './storage.js';
import { findTemplate, templateWarning } from './templates.js';

export function claudeBin(env: NodeJS.ProcessEnv = process.env): string {
  return env.REIN_CLAUDE_BIN || 'claude';
}

export interface LaunchHooks {
  /** Extra environment for claude, merged over the current one; `undefined` values are removed. */
  env?: Record<string, string | undefined>;
  /** Runs after claude exits, before rein exits with its code. */
  onExit?: () => void;
}

/** Runs claude in the foreground and exits rein with claude's exit code. */
export function launch(bin: string, args: string[], hooks: LaunchHooks = {}): void {
  const env = { ...process.env };
  for (const [key, value] of Object.entries(hooks.env ?? {})) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const child = spawn(bin, args, { stdio: 'inherit', env });
  // The terminal sends Ctrl+C to claude too; rein just waits for it to finish.
  const ignore = (): void => {};
  process.on('SIGINT', ignore);
  process.on('SIGTERM', () => child.kill('SIGTERM'));

  child.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') {
      console.error(`rein: "${bin}" not found. Install Claude Code or set REIN_CLAUDE_BIN.`);
    } else {
      console.error(`rein: could not start ${bin}: ${err.message}`);
    }
    process.exit(127);
  });
  child.on('exit', (code, signal) => {
    process.off('SIGINT', ignore);
    hooks.onExit?.();
    if (signal) process.kill(process.pid, signal);
    else process.exit(code ?? 0);
  });
}

/** The most bytes one argument can carry on Linux (MAX_ARG_STRLEN, less the final NUL). */
const MAX_ARG_BYTES = 128 * 1024 - 1;

/**
 * `prompt`, then the project context of `persona`, then `appendix`: the system prompt argument, and
 * the context files it takes, which are also listed on stderr. One that would make the argument too
 * long for claude to start is left out whole, with those after it.
 */
function withProjectContext(
  prompt: string,
  persona: string,
  textLang: string,
  key: string,
  extras: PrepareExtras,
): { prompt: string; files: string[] } {
  const cwd = extras.cwd ?? process.cwd();
  const { files, warnings } = loadContext(checkoutRoot(cwd), key, persona, extras.env, textsFor(textLang).problems.repoFile);
  for (const warning of warnings) console.error(`rein: ${warning}`);
  const compose = (taken: ContextFile[]) =>
    [prompt, contextBlock(taken, textLang), extras.appendix].filter(Boolean).join('\n\n');
  let fit = files.length;
  while (fit > 0 && Buffer.byteLength(compose(files.slice(0, fit))) > MAX_ARG_BYTES) fit--;
  const taken = files.slice(0, fit);
  for (const file of taken) console.error(`rein: context ${file.path} (${file.layer}, ${linesLabel(file.lines)})`);
  for (const file of files.slice(fit)) {
    console.error(`rein: skipping context file ${file.path}: the system prompt would pass the ${MAX_ARG_BYTES} bytes one argument can carry`);
  }
  const lines = taken.reduce((sum, file) => sum + file.lines, 0);
  if (lines > MAX_CONTEXT_LINES) {
    console.error(
      `rein: the project context of this session is ${linesLabel(lines)}, over ${MAX_CONTEXT_LINES}; ` +
        `nothing is cut, but consider trimming it (rein context status ${persona})`,
    );
  }
  return { prompt: compose(taken), files: taken.map((file) => file.path) };
}

export interface PrepareExtras {
  /** Text for the `{{TEAM}}` placeholder. */
  team?: string;
  /** Text for the `{{BOARD}}` placeholder: the team's board file. */
  board?: string;
  /** Text for the `{{SPECS_DIR}}` placeholder: the project's specs folder. */
  specs?: string;
  /** Text for the `{{REIN_MANUAL}}` placeholder. */
  manual?: string;
  /** The team's cost tier, whose model and effort `{{PERSONAS}}` lists (default `medium`). */
  tier?: Tier;
  /** Appended after the persona text and the project context, e.g. a team member's preamble. */
  appendix?: string;
  /** The session's folder, whose project context it gets (default: the current one). Team sessions pass their run's. */
  cwd?: string;
  /** Where the user's context files are found from (default: `process.env`). */
  env?: NodeJS.ProcessEnv;
  /**
   * Whether the persona's model and effort fill what `options` leaves unset (default true). Team
   * sessions pass false: their run records the values resolved when the member was created.
   */
  personaTuning?: boolean;
  /** Replaces `options.passthrough` when it depends on the context files the system prompt took. */
  passthrough?: (contextFiles: string[]) => string[];
}

/**
 * A solo session's model and effort: what the user chose (`options`, or `--model`/`--effort`
 * forwarded to claude before any `--`), else the persona's. A forwarded flag is never doubled.
 */
export function withPersonaTuning(catalog: PersonaCatalog, options: LaunchOptions): { options: LaunchOptions; warnings: string[] } {
  const persona = options.persona ? catalog.get(options.persona) : undefined;
  if (!persona) return { options, warnings: [] };
  const { warnings, ...declared } = personaTuning(persona, options.lang);
  const forwarded = {
    model: forwardsFlag(options.passthrough, '--model') ? 'default' : undefined,
    effort: forwardsFlag(options.passthrough, '--effort') ? 'default' : undefined,
  };
  const tuning = pickTuning({ model: options.model, effort: options.effort }, forwarded, declared);
  return { options: { ...options, model: tuning.model, effort: tuning.effort }, warnings };
}

/**
 * Resolves the persona text, its project context and the session name, then builds the claude argv.
 * Every persona's text is followed by the writing rules (`blocks/<lang>/writing.md`), which no
 * persona file has to ask for, so a user's or a project's persona gets them too.
 */
export function prepare(catalog: PersonaCatalog, options: LaunchOptions, extras: PrepareExtras = {}): string[] {
  let prompt: string | undefined;
  let files: string[] = [];
  if (extras.personaTuning !== false) {
    const tuned = withPersonaTuning(catalog, options);
    for (const warning of tuned.warnings) console.error(`rein: ${warning}`);
    options = tuned.options;
  }
  if (options.persona) {
    const persona = catalog.get(options.persona);
    if (!persona) throw unknownPersona(options.persona, new Set(catalog.keys()));
    const { variant, fellBack } = resolveVariant(persona, options.lang);
    if (fellBack) {
      console.error(`rein: no "${options.lang}" version of ${persona.name}; using "${variant.lang}".`);
    }
    if (variant.source === 'project') {
      // Project personas come from the repository; say so, since they shape a session that may run in yolo mode.
      console.error(`rein: using project persona ${variant.path}`);
    }
    // A project not yet recorded gets its record when its session opens (openSessionProject), not here.
    const paths = projectPaths(extras.cwd ?? process.cwd(), extras.env);
    // A prompt that names .rein/ is built only once git leaves it out, under --print-cmd too: the
    // printed command opens the same session (ADR 0011, section 1).
    if (paths.context === join(paths.root, REIN_DIR, 'context')) ignoreReinDir(paths.root, extras.env);
    // Only a persona that names the spec template hears that the project's own is not used.
    const spec = variant.body.includes('{{SPEC_TEMPLATE}}') ? findTemplate(paths.root, 'spec', options.lang) : undefined;
    const refused = spec && templateWarning(spec, options.lang);
    if (refused) console.error(`rein: ${refused}`);
    const rendered = renderPersona(variant.body, {
      userDir: userPersonaDir(),
      projectDir: projectPersonaDir(),
      catalog,
      team: extras.team,
      manual: extras.manual,
      board: extras.board,
      specs: extras.specs,
      specTemplate: spec?.path,
      adrDir: paths.adr,
      tier: extras.tier,
      lang: options.lang,
      textLang: variant.lang,
    });
    const text = [rendered, readBlock('writing', variant.lang)].filter(Boolean).join('\n\n');
    ({ prompt, files } = withProjectContext(text, persona.name, variant.lang, paths.key, extras));
  } else {
    prompt = extras.appendix;
  }
  if (extras.passthrough) options = { ...options, passthrough: extras.passthrough(files) };
  const name =
    !options.name && shouldNameSession(options) ? suggestSessionName(process.cwd(), options.persona!) : undefined;
  return buildClaudeArgs(options, prompt, name);
}
