/**
 * What only a person answers in Claude Code before the first team of a machine or a project (ADR 0033, section 1): the
 * login, the trust in the folder and the warning about skipped permission checks. rein says which are missing, opens
 * Claude Code for them and goes on after it. It reads whether they were answered, and answers none.
 */
import { definedLang } from '../menu-language.js';
import { claudeBin } from '../claude-bin.js';
import { insideSession, isAccountVar } from '../connection.js';
import { MenuCancelled } from '../errors.js';
import { runSession, type SessionEnd } from '../launch.js';
import { textsFor } from '../menu-texts.js';
import { DEFAULT_LANG } from '../options.js';
import { askOnScreen, type Question } from '../question-screen.js';
import { atTerminal } from '../typed-input.js';
import { checkFolder, NoAccountError, teamFolder } from './account.js';
import { refuseProjectFiles } from './connection-check.js';
import type { TeamDef } from './definition.js';
import { realPorts, type TeamPorts } from './ports.js';
import { asksAboutBypass } from './start-checks.js';

type Missing = 'login' | 'trust' | 'bypass';

export interface AnswerDeps {
  /** Runs `claude` in this terminal, in the folder this process is in. */
  open(args: string[], env: Record<string, undefined>): Promise<SessionEnd>;
  ask(question: Question<'yes' | 'no'>): Promise<'yes' | 'no' | 'leave' | 'cancel'>;
  /** Whether a person can answer here. */
  canAnswer: boolean;
}

const realDeps = (ports: TeamPorts): AnswerDeps => ({
  open: (args, env) => runSession(claudeBin(ports.env), args, { env }),
  ask: askOnScreen,
  canAnswer: atTerminal() && !insideSession(ports.env),
});

/**
 * The session is there for its questions alone. Without the project's settings and servers nothing of the repository runs or
 * says where its text goes, and without tools nothing is done in a mode that skips the checks. Tried with 2.1.358: the trust
 * and the acceptance are kept as those of any other session.
 */
const FOR_ANSWERS = ['--setting-sources', 'user', '--strict-mcp-config', '--tools', ''];

/** The error of a folder with no account; any other problem of it is left to the checks of the start. */
function loginError(ports: TeamPorts): NoAccountError | undefined {
  try {
    checkFolder(teamFolder(ports.env), (dir) => ports.signedIn(dir));
  } catch (err) {
    if (err instanceof NoAccountError) return err;
  }
  return undefined;
}

function missingFor(def: TeamDef, cwd: string, ports: TeamPorts): { missing: Missing[]; login?: NoAccountError } {
  const login = loginError(ports);
  const missing: Missing[] = login ? ['login'] : [];
  // The lead opens in a terminal, where it can be answered.
  if (def.members.length > 0) {
    if (!ports.claude.isTrusted(cwd)) missing.push('trust');
    if (asksAboutBypass(def, cwd, ports)) missing.push('bypass');
  }
  return { missing, login };
}

/**
 * Before a new team starts: opens Claude Code once when it has questions for the person, with their yes, and goes on after
 * it. What is still missing then stops the start, as it does where nobody can answer. Returns how the session ended when
 * a signal ended it: the team must not start.
 */
export async function askInClaude(def: TeamDef, cwd: string, lang: string = def.lang ?? DEFAULT_LANG, ports: TeamPorts = realPorts(), deps: AnswerDeps = realDeps(ports)): Promise<SessionEnd | undefined> {
  if (!deps.canAnswer) return undefined;
  ports.requireClaude();
  const { missing, login } = missingFor(def, cwd, ports);
  if (missing.length === 0) return undefined;
  // Answering would be for nothing: the start stops at such a file.
  // What is said here; `en` that nobody chose follows rein's screens.
  const said = definedLang(def, lang);
  refuseProjectFiles(ports, cwd, said, def.repoOnly);
  const words = textsFor(said);
  const t = words.firstAnswers;
  const answer = await deps.ask({
    about: 'claude',
    parts: [t.why, ...missing.map((what) => `- ${t.missing[what]}`), t.after],
    options: [
      { value: 'yes', label: t.open },
      { value: 'no', label: t.notNow },
    ],
    initialValue: 'yes',
    keys: { ...words.keys, back: t.back },
  });
  // Nothing is said of what is missing to who only leaves.
  if (answer === 'cancel' || answer === 'leave') throw new MenuCancelled();
  if (answer !== 'yes') {
    // Said now: the start looks at the account only after it saved the team.
    if (login) throw login;
    return undefined;
  }
  // The account of a team is its folder's, so an account the terminal exports must not hide that it has none.
  const env = Object.fromEntries(Object.keys(ports.env).filter(isAccountVar).map((name) => [name, undefined]));
  const end = await deps.open([...(missing.includes('bypass') ? ['--dangerously-skip-permissions'] : []), ...FOR_ANSWERS], env);
  if ('signal' in end) return end;
  const still = loginError(ports);
  if (still) throw still;
  return undefined;
}
