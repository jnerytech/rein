/** What a `claude` opened without rein is told (ADR 0026, section 4): the accepted facts, and nothing when anything fails. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { acceptFacts } from '../../src/memory/accepted.js';
import { memoryProject } from '../fakes/memory.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** Runs the program as the script does, in this process: what it prints. */
async function start(cwd: string, env: NodeJS.ProcessEnv): Promise<string> {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  let printed = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => ((printed += String(text)), true));
  const argv = process.argv;
  process.argv = [argv[0]!, 'memory-start.js', cwd];
  try {
    vi.resetModules();
    await import('../../src/hooks/memory-start.js');
  } finally {
    process.argv = argv;
    vi.restoreAllMocks();
  }
  return printed;
}

describe('the start program of the memory', () => {
  it('prints the accepted facts alone, and nothing for a project with none', async () => {
    const p = memoryProject();
    expect(await start(p.root, p.env)).toBe('');
    p.put('facts', 'build', 'x');
    p.put('facts', 'unseen', 'y');
    acceptFacts(p.root, ['build'], p.env);
    const printed = await start(p.root, p.env);
    expect(printed).toMatch(/approve nothing[\s\S]*<facts-\w+>\n- build\.md/);
    expect(printed).not.toContain('unseen');
  });
});
