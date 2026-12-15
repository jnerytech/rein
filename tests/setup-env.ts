import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

// A test that asks for the current folder gets an empty one: the repository's own `.rein/` (git ignores
// it, so a clone has none) and the folders above it are never read. Removed when the worker ends.
const here = mkdtempSync(join(realpathSync(tmpdir()), 'rein-tests-cwd-'));
process.chdir(here);
process.on('exit', () => rmSync(here, { recursive: true, force: true }));
