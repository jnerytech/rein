import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Runs before every test file: the environment a test sees holds none of the account, network or rein
 * variables of the terminal it was started from. A rein session opens with some of them fixed, empty
 * when there is no gateway, and rein reports the ones it finds ("# without ..."); a test that needs one
 * sets it itself. Matched by what a name looks like, not listed, so a variable rein starts to read later
 * is covered too.
 */
const OF_THE_TERMINAL = [
  /^ANTHROPIC_/i,
  /^CLAUDE/i,
  /^REIN_/,
  /^(HTTPS?|ALL|NO)_PROXY$/i,
  /^NODE_(EXTRA_CA_CERTS|TLS_REJECT_UNAUTHORIZED|USE_ENV_PROXY)$/,
  /^(SSL_CERT_FILE|SSL_CERT_DIR|REQUESTS_CA_BUNDLE|CURL_CA_BUNDLE)$/,
];

for (const name of Object.keys(process.env)) {
  if (OF_THE_TERMINAL.some((pattern) => pattern.test(name))) delete process.env[name];
}

// No test writes rein's log but those of the log itself, which turn it on for their own environment.
process.env.REIN_LOG = '0';

// Nor those that choose git's repository. A git hook and `git rebase -x` set GIT_DIR, and it wins over the folder git runs in:
// the tests would commit, branch and configure in the real repository instead of their temporary ones. Git lists them itself.
for (const name of execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).split(/\r?\n/)) {
  if (name) delete process.env[name];
}

// A test that runs a real tmux gets a server of its own: never the one the tests run in, which may hold a team.
delete process.env.TMUX;
delete process.env.TMUX_PANE;
process.env.TMUX_TMPDIR = join(process.env.HOME!, 'tmux');
mkdirSync(process.env.TMUX_TMPDIR, { recursive: true });

// No test opens the person's own editor. It would wait for keys nobody types, and no test timeout ends that wait. A test
// that edits sets VISUAL or EDITOR itself.
delete process.env.VISUAL;
process.env.EDITOR = 'false';

// A test that asks for the current folder gets an empty one: the repository's own `.rein/` (git ignores
// it, so a clone has none) and the folders above it are never read. It lives in the home the config
// makes for the run, which the config removes at the end.
const here = join(realpathSync(process.env.HOME!), 'cwd');
mkdirSync(here, { recursive: true });
process.chdir(here);
