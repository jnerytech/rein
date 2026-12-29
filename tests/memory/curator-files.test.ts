/** Where the files of a run of the memory curator are, and what its server reads (ADR 0026, note of 2026-12-28). */
import { existsSync, mkdirSync, readFileSync, renameSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { curatorFiles, readJob } from '../../src/memory/curator-files.js';
import { askCurator } from '../../src/memory/curator.js';
import { lookupProject, projectKeyDir } from '../../src/project.js';
import { FILE_LINKS } from '../fakes/machine.js';
import { WHO } from '../fakes/memory.js';
import { fakeProgram } from '../fakes/program.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

/** The server as it is built: `npm run build` before these. */
const SERVER = fileURLToPath(new URL('../../dist/mcp/curator-server.js', import.meta.url));
const envOf = (base: string): NodeJS.ProcessEnv => ({ ...process.env, XDG_CONFIG_HOME: join(base, 'config') });

/** A project whose folder has a space and an accent in its name. */
function world() {
  const base = tmpDir('rein-curator-files-');
  const root = join(base, 'Minha Loja é');
  mkdirSync(root);
  sh(root, 'init', '-q');
  const env = envOf(base);
  return { base, root, env, key: lookupProject(root, env).key };
}

describe('the files of a run', () => {
  it('are in the private folder of the project, whatever characters its name has', () => {
    const { env, key } = world();
    expect(key).toMatch(/^Minha Loja .+-[0-9a-f]{8}$/);
    const files = curatorFiles(key, env);
    expect(files.dir).toBe(join(projectKeyDir(key, env), 'review', 'curator'));
    for (const file of [files.job, files.persona, files.log]) expect(dirname(file)).toBe(files.dir);
  });

  it('are nowhere for what is not the name of one folder', () => {
    const { env, key } = world();
    for (const bad of ['', '.', '..', '../other', `${key}/..`, `${key}/review`, '/etc/passwd', 'a\0b']) expect(() => curatorFiles(bad, env)).toThrow('not the key of a project');
  });

  it('are read by the key: the job with the file of its calls beside it, never one the job names', () => {
    const { env, key, root } = world();
    const { job, log } = curatorFiles(key, env);
    expect(() => readJob(key, env)).toThrow('missing');
    write(job, JSON.stringify({ root, items: ['fact:one'], tag: 'ab12', log: '/somewhere/else' }));
    expect(readJob(key, env)).toEqual({ root, items: ['fact:one'], tag: 'ab12', log });
  });

  it.runIf(FILE_LINKS)('are not read through a link', () => {
    const { base, env, key } = world();
    const { job } = curatorFiles(key, env);
    write(job, '{}');
    renameSync(job, join(base, 'elsewhere.json'));
    symlinkSync(join(base, 'elsewhere.json'), job);
    expect(() => readJob(key, env)).toThrow('link');
  });

  it('are there while claude runs, which gives its server the key and the folder of the run, and are gone after it', async () => {
    const { base, root, env, key } = world();
    const seen = join(base, 'seen.json');
    const { job, log } = curatorFiles(key, env);
    const program = fakeProgram(
      join(base, 'claude'),
      `#!/usr/bin/env node
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const { mcpServers } = JSON.parse(process.argv[process.argv.indexOf('--mcp-config') + 1]);
writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ given: mcpServers.curator.args.slice(1), env: mcpServers.curator.env, job: JSON.parse(readFileSync(${JSON.stringify(job)}, 'utf8')) }));
appendFileSync(${JSON.stringify(log)}, '{"tool":"find_in_code"}');
console.log('{"total_cost_usd":0.1}');`,
    );
    // The person's settings can give the call another folder than the run's.
    const other = { ...env, XDG_CONFIG_HOME: join(base, 'other') };
    const run = await askCurator({ program, env: other }, { key, env, root, items: [], facts: [], who: WHO, persona: { body: 'Look.' }, server: SERVER });
    expect(run).toEqual({ proposals: [], calls: 1, usd: 0.1 });
    expect(JSON.parse(readFileSync(seen, 'utf8'))).toEqual({ given: [key], env: { XDG_CONFIG_HOME: join(base, 'config') }, job: { root, items: [], tag: expect.any(String) } });
    for (const file of [job, log]) expect(existsSync(file)).toBe(false);
  });
});

/** A `claude` that writes down that it ran, and starts the server of `--mcp-config` as it does, or not. */
function claudeThat(base: string, starts: boolean) {
  const ran = join(base, 'ran');
  const program = fakeProgram(
    join(base, 'claude'),
    `#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
require('node:fs').writeFileSync(${JSON.stringify(ran)}, '');
const { curator } = JSON.parse(process.argv[process.argv.indexOf('--mcp-config') + 1]).mcpServers;
if (${starts}) spawnSync(curator.command, curator.args, { env: { ...process.env, ...curator.env }, input: '' });
console.log('{"total_cost_usd":0.1}');`,
  );
  return { program, ran };
}

describe('the server of a run', () => {
  const ask = (program: string, { env, key, root }: ReturnType<typeof world>, server: string) =>
    askCurator({ program, env }, { key, env, root, items: [], facts: [], who: WHO, persona: { body: 'Look.' }, server });

  it.each([
    ['says why on its own line', "console.error('rein: the job of the run cannot be read (missing)'); process.exit(1);", 'the job of the run cannot be read (missing)'],
    ['dies as it loads', "import 'no-such-package';", "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'no-such-package'"],
    ['gives no tool', '', 'it ended with 0'],
  ])('that %s ends the run before claude is paid', async (_what, source, why) => {
    const w = world();
    const server = join(w.base, 'server.mjs');
    write(server, source);
    const { program, ran } = claudeThat(w.base, true);
    const run = await ask(program, w, server);
    expect(run.failed).toContain(`the curator's server did not start: ${why}`);
    expect([run.calls, run.usd, existsSync(ran)]).toEqual([0, undefined, false]);
    for (const file of [curatorFiles(w.key, w.env).job, curatorFiles(w.key, w.env).log]) expect(existsSync(file)).toBe(false);
  });

  it('that claude does not start is told from one that was used for nothing', async () => {
    const w = world();
    const without = claudeThat(w.base, false);
    expect(await ask(without.program, w, SERVER)).toEqual({ proposals: [], calls: 0, usd: 0.1, failed: "Claude Code did not start the curator's server" });
    const unused = claudeThat(w.base, true);
    expect(await ask(unused.program, w, SERVER)).toEqual({ proposals: [], calls: 0, usd: 0.1 });
  });
});
