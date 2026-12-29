/** Where a setup that waits is shown by itself, and where it never is (ADR 0033, section 4). */
import { mkdirSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { lookupProject, projectKeyDir } from '../../src/project.js';
import { canAnswer, offerPlan } from '../../src/setup/offer.js';
import { hasPlan, savePlan } from '../../src/setup/plan.js';
import { sh, write } from '../fakes/repo.js';
import { terminal } from '../fakes/terminal.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const texts = MENU_TEXTS.en;
const wasTTY = process.stdout.isTTY;

const project = (): string => {
  const cwd = join(tmpDir('rein-offer-'), 'shop');
  write(join(cwd, 'README.md'), 'shop\n');
  sh(cwd, 'init', '-q', '-b', 'main');
  return cwd;
};

/** A person's terminal, unless a test says otherwise. */
function person(isTTY = true) {
  const shown = terminal();
  Object.assign(shown.input, { isTTY });
  Object.defineProperty(process.stdout, 'isTTY', { value: isTTY, configurable: true });
  return shown;
}

beforeEach(() => {
  const base = tmpDir('rein-offer-home-');
  vi.stubEnv('XDG_CONFIG_HOME', join(base, 'config'));
  vi.stubEnv('XDG_STATE_HOME', join(base, 'state'));
  for (const name of ['CLAUDECODE', 'REIN_TEAM_MEMBER', 'REIN_TEAM_RUN', 'REIN_RUN']) vi.stubEnv(name, undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Object.defineProperty(process.stdout, 'isTTY', { value: wasTTY, configurable: true });
});

describe('a setup that waits', () => {
  const offer = (cwd: string) => offerPlan({ cwd, catalog, texts, starts: true });

  it('is shown to a person in a terminal', async () => {
    const cwd = project();
    savePlan({ schemaVersion: 1, storage: 'external' }, { cwd, env: process.env });
    const { type, screen } = person();
    const answer = offer(cwd);
    await type('\r');
    expect(await answer).toEqual({ kind: 'later' });
    expect(screen()).toContain('A Claude session left a setup for shop.');
  });

  it('is nothing with no draft, and says nothing', async () => {
    const { screen } = person();
    expect(await offer(project())).toEqual({ kind: 'none' });
    expect(screen()).toBe('');
  });

  it.each(['CLAUDECODE', 'REIN_TEAM_MEMBER', 'REIN_TEAM_RUN'])('is never shown inside a session (%s), nor deleted', async (name) => {
    const cwd = project();
    savePlan({ schemaVersion: 1, storage: 'external' }, { cwd, env: process.env });
    vi.stubEnv(name, '1');
    const { screen } = person();
    expect(canAnswer()).toBe(false);
    expect(await offer(cwd)).toEqual({ kind: 'none' });
    expect(screen()).toBe('');
    expect(hasPlan({ cwd, env: process.env })).toBe(true);
  });

  it('is never shown to a pipe', async () => {
    const cwd = project();
    savePlan({ schemaVersion: 1, storage: 'external' }, { cwd, env: process.env });
    const { screen } = person(false);
    expect(await offer(cwd)).toEqual({ kind: 'none' });
    expect(screen()).toBe('');
  });

  it('that is a link is told, and does not stop the command', async () => {
    const cwd = project();
    const file = join(projectKeyDir(lookupProject(cwd, process.env).key, process.env), 'setup', 'plan.json');
    const elsewhere = join(tmpDir('rein-else-'), 'plan.json');
    write(elsewhere, '{"schemaVersion":1,"storage":"external"}');
    mkdirSync(dirname(file), { recursive: true });
    symlinkSync(elsewhere, file);
    const { screen } = person();
    expect(await offer(cwd)).toEqual({ kind: 'none' });
    expect(screen()).not.toContain('What do you want to do?');
  });
});
