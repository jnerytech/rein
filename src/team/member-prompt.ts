/**
 * The prompt of a member that runs on a program other than Claude Code (ADR 0021, section 4): what a Claude member gets
 * (persona, writing rules, project context, team text) with that program's words, ready for its process. The program does
 * not read the project's files by itself, and what is about the person, not the project, is not sent to its company.
 */
import { closeSync, existsSync, fstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unknownPersona } from '../args.js';
import { readBlock, replyInstruction } from '../blocks.js';
import { globalInstructions } from '../bring.js';
import { secretsNote } from '../secret-switch.js';
import { contextBlock, contextFolder, linesLabel, loadContext, type ContextFile } from '../context.js';
import { openPlain } from '../fs-util.js';
import { checkoutRoot, contextRoot } from '../locations.js';
import { reinManual } from '../manual.js';
import { textsFor } from '../menu-texts.js';
import { DEFAULT_LANG } from '../options.js';
import { privatePersonaDir, projectPersonaDir, renderPersona, resolveVariant, userPersonaDir, type PersonaCatalog } from '../personas.js';
import { addToExclude } from '../profile-write.js';
import { ignoreReinDir, projectPaths, specsTracked } from '../project.js';
import { MAX_CONTEXT_FILE_BYTES } from '../shared/context-digest.js';
import { REIN_DIR } from '../storage.js';
import { findTemplate, templateWarning } from '../templates.js';
import { printErr } from '../terminal.js';
import { messageFile } from '../shared/mail.js';
import { memberKickoff, memberPreamble, specLang, teamDocuments } from './member.js';
import { needsClaudeCode, type MemberPrompt } from './program.js';
import { boardPath, memberCwd, specsPath, type RunMember, type TeamRun } from './registry.js';
import { teamText } from './texts.js';
import { usage } from '../say.js';

/**
 * The program gets the text in one environment variable of its settings, beside a few KiB of them: Linux takes 131,071
 * bytes there, counted as the JSON holds the text, escapes and all.
 */
const MAX_SYSTEM_BYTES = 120_000;

/** The first of these the repository has is added to the prompt. */
const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md'];

/** The repository chose these files: a link, which could lead anywhere, or anything but a small regular file is refused. */
function readInstructions(path: string): string {
  const fd = openPlain(path, 'read');
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_CONTEXT_FILE_BYTES) throw new Error(`not a regular file of at most ${MAX_CONTEXT_FILE_BYTES} bytes`);
    const text = readFileSync(fd, 'utf8');
    if (text.includes('\0')) throw new Error('it is not a text file');
    return text.trim();
  } finally {
    closeSync(fd);
  }
}

function projectInstructions(checkout: string, warn: (line: string) => void): string {
  for (const name of INSTRUCTION_FILES) {
    const path = join(checkout, name);
    try {
      const text = readInstructions(path);
      if (text) return `${teamText('team-repo-instructions', { FILE: name })}\n\n${text}`;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') warn(`rein: skipping ${path}: ${(err as Error).message}`);
    }
  }
  return '';
}

/** Throws unless a member on another program can have the persona. */
export function requireProgramPersona(persona: string): void {
  if (!needsClaudeCode(persona)) return;
  throw usage((t) => t.teamErrors.claudeOnlyPersona(persona));
}

/**
 * The system prompt of a member on another program: rein's own text, the repository's instructions, the context files
 * and the team's text. What does not fit is left out whole: the context files from the last one, then the instructions.
 */
function fitSystemPrompt(
  { own, team, instructions, files, reply }: { own: string; team: string; instructions: string; files: ContextFile[]; reply: string },
  persona: string,
  program: string | undefined,
  warn: (line: string) => void,
): string {
  const compose = (first: string, taken: ContextFile[]): string => [own, first, contextBlock(taken), team, reply].filter(Boolean).join('\n\n');
  const fits = (text: string): boolean => Buffer.byteLength(JSON.stringify(text)) <= MAX_SYSTEM_BYTES;
  if (!fits(compose('', []))) throw usage((t) => t.teamErrors.promptTooLong(persona, String(program)));
  let kept = files.length;
  while (kept > 0 && !fits(compose(instructions, files.slice(0, kept)))) kept--;
  const first = fits(compose(instructions, files.slice(0, kept))) ? instructions : '';
  if (instructions && !first) warn('rein: leaving out the repository\'s instructions: the system prompt would pass the longest rein builds');
  const taken = files.slice(0, kept);
  for (const file of taken) warn(`rein: context ${file.path} (${file.layer}, ${linesLabel(file.lines)})`);
  for (const file of files.slice(kept)) warn(`rein: skipping context file ${file.path}: the system prompt would pass the longest rein builds`);
  return compose(first, taken);
}

/**
 * The system text and first message of `member`. Left out: the user's own `CLAUDE.md`, which the program is told not to
 * read, and rein's `global` context layer. Throws a UsageError for a persona that only Claude Code can run.
 */
export function programMemberPrompt(
  run: TeamRun,
  member: RunMember,
  catalog: PersonaCatalog,
  env: NodeJS.ProcessEnv = process.env,
  warn: (line: string) => void = printErr,
): MemberPrompt {
  const persona = catalog.get(member.persona);
  if (!persona) throw unknownPersona(member.persona, new Set(catalog.keys()));
  const { lang } = run.options;
  const { variant } = resolveVariant(persona, lang);
  requireProgramPersona(persona.name);
  const cwd = memberCwd(run, member);
  // A folder with a repository of its own is no checkout of the project, and the member writes it: what rein reads for
  // the prompt comes from the project's folder (ADR 0021, section 5).
  const ownRepository = member.worktree?.own === true;
  const project = ownRepository ? run.cwd : cwd;
  const paths = projectPaths(project, env, warn);
  const board = boardPath(run, env);
  // A prompt that names .rein/ is built only once git leaves it out (ADR 0011, section 1).
  if (paths.context === contextFolder(join(paths.root, REIN_DIR)) || existsSync(join(paths.root, REIN_DIR))) ignoreReinDir(paths.root, env);
  // The member's message files stay out of its commits.
  const messages = messageFile('*', '*');
  // Its own repository leaves them out from the start, and git outside does not open its folder.
  if (!ownRepository && addToExclude(cwd, `**/${messages}`, env) === 'refused') warn(`rein: ${messages} could not be left out of git: its exclude file is a link`);
  const spec = variant.body.includes('{{SPEC_TEMPLATE}}') ? findTemplate(paths.root, 'spec', specLang(run, env)) : undefined;
  const refused = spec && templateWarning(spec, lang);
  if (refused) warn(`rein: ${refused}`);
  const rendered = renderPersona(variant.body, {
    userDir: userPersonaDir(env),
    // Context and personas are the project folder's, whatever copy the member's own folder holds (ADR 0007).
    projectDir: projectPersonaDir(run.cwd),
    privateDir: privatePersonaDir(paths.key, env),
    catalog,
    manual: reinManual(project),
    board,
    specs: specsPath(run, board),
    research: paths.research,
    specTemplate: spec?.path,
    adrDir: paths.adr,
    tier: run.options.tier,
    lang,
    program: member.program?.name,
  });
  const own = [rendered, readBlock('writing', DEFAULT_LANG), secretsNote(env)].filter(Boolean).join('\n\n');
  const team = memberPreamble(run, member, catalog, board, specsTracked(contextRoot(run.cwd), env), undefined, { ...teamDocuments(run, env), research: paths.research });

  const loaded = loadContext(checkoutRoot(run.cwd), paths.key, persona.name, env, textsFor(lang).problems.repoFile, globalInstructions(run.options.repoOnly, run.cwd, env));
  for (const warning of loaded.warnings) warn(`rein: ${warning}`);
  // Those for every project go to another program only where the person brought them to this project.
  const files = loaded.files.filter((file) => file.layer !== 'global' || run.options.repoOnly);
  const instructions = projectInstructions(checkoutRoot(project), warn);
  const system = fitSystemPrompt({ own, team, instructions, files, reply: replyInstruction(lang, run.options.langChosen === true) }, persona.name, member.program?.name, warn);
  return { system, kickoff: memberKickoff(run, member) };
}
