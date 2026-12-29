/** Where the files of a run of the memory curator are, and what its server reads (ADR 0026, note of 2026-12-28). */
import { existsSync, mkdirSync, readFileSync, renameSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { curatorFiles, readJob } from '../../src/memory/curator-files.js';
import { askCurator } from '../../src/memory/curator.js';
import { lookupProject, projectKeyDir } from '../../src/project.js';
import { FILE_LINKS } from '../fakes/machine.js';
import { WHO } from '../fakes/memory.js';
import { fakeProgram } from '../fakes/program.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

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
    const run = await askCurator({ program, env: other }, { key, env, root, items: [], facts: [], who: WHO, persona: { body: 'Look.' } });
    expect(run).toEqual({ proposals: [], calls: 1, usd: 0.1 });
    expect(JSON.parse(readFileSync(seen, 'utf8'))).toEqual({ given: [key], env: { XDG_CONFIG_HOME: join(base, 'config') }, job: { root, items: [], tag: expect.any(String) } });
    for (const file of [job, log]) expect(existsSync(file)).toBe(false);
  });
});
