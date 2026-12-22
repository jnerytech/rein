// Runs a command without the variables that choose git's repository, for checks that vitest's setup does not reach
// (tests/setup-env.ts). A git hook and `git rebase -x` set GIT_DIR, and it wins over the folder git runs in.
import { execFileSync, spawnSync } from 'node:child_process';

for (const name of execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).split(/\r?\n/)) {
  if (name) delete process.env[name];
}

// One line, for the shell that Windows needs to run a `.cmd`. The command comes from package.json.
const run = spawnSync(process.argv.slice(2).join(' '), { stdio: 'inherit', shell: true });
process.exit(run.status ?? 1);
