/** Which facts load (ADR 0026, section 5): those this machine accepted, never one that holds a key. */
import { rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acceptFacts, factsOf } from '../../src/memory/accepted.js';
import { FILE_LINKS } from '../fakes/machine.js';
import { memoryProject } from '../fakes/memory.js';
import { write } from '../fakes/repo.js';

const KEY = `sk-ant-${'a'.repeat(30)}`;

describe('the facts of a project', () => {
  const state = (p: ReturnType<typeof memoryProject>) => {
    const { accepted, waiting } = factsOf(p.folder, p.key, p.env);
    return { accepted: accepted.map((fact) => fact.name), waiting: waiting.map(({ name, why }) => `${name}: ${why}`) };
  };

  it('wait for a yes when rein did not write them, and load after it', () => {
    const p = memoryProject();
    p.put('facts', 'build');
    p.put('facts', 'deploy');
    expect(state(p)).toEqual({ accepted: [], waiting: ['build: not-accepted', 'deploy: not-accepted'] });
    expect(acceptFacts(p.root, ['build', 'gone'], p.env)).toEqual(['build']);
    expect(state(p)).toEqual({ accepted: ['build'], waiting: ['deploy: not-accepted'] });
  });

  it('wait again when anything of the file changed, its front matter alone included', () => {
    const p = memoryProject();
    p.put('facts', 'build', 'text', { source: 'the README' });
    acceptFacts(p.root, ['build'], p.env);
    p.put('facts', 'build', 'text', { source: 'the user said so' });
    expect(state(p)).toEqual({ accepted: [], waiting: ['build: not-accepted'] });
  });

  it('keep the yes whatever line ends git gave the file', () => {
    const p = memoryProject();
    p.put('facts', 'build', 'one\ntwo');
    acceptFacts(p.root, ['build'], p.env);
    write(join(p.folder, 'facts', 'build.md'), p.text('facts/build.md').replaceAll('\n', '\r\n'));
    expect(state(p).accepted).toEqual(['build']);
  });

  it('never load with a key, and no yes changes that', () => {
    const p = memoryProject();
    p.put('facts', 'token', `the token is ${KEY}`);
    expect(acceptFacts(p.root, ['token'], p.env)).toEqual([]);
    expect(state(p)).toEqual({ accepted: [], waiting: ['token: key'] });
  });

  it.skipIf(!FILE_LINKS)('are not read through a link', () => {
    const p = memoryProject();
    p.put('facts', 'build');
    write(join(p.base, 'elsewhere.md'), 'secret\n');
    symlinkSync(join(p.base, 'elsewhere.md'), join(p.folder, 'facts', 'linked.md'), 'file');
    rmSync(join(p.folder, 'facts', 'build.md'));
    expect(state(p)).toEqual({ accepted: [], waiting: [] });
    expect(acceptFacts(p.root, ['linked'], p.env)).toEqual([]);
  });

  it('are all listed in INDEX.md for who has no rein, but none with a key or something personal', () => {
    const p = memoryProject();
    p.put('facts', 'build', 'npm run build', { source: 'package.json' });
    p.put('facts', 'deploy');
    p.put('facts', 'server', 'it is at 10.0.0.12');
    p.put('facts', 'token', KEY);
    acceptFacts(p.root, ['build'], p.env);
    expect(p.text('INDEX.md')).toBe(
      '# Facts\n\n- [build](facts/build.md) — about build (source: package.json; no check)\n- [deploy](facts/deploy.md) — about deploy (source: written before reviews; no check)\n',
    );
  });
});
