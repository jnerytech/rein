/** The setup with Claude from the menu (ADR 0033, section 1): the session rein opens, and what it does with the draft after it. */
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { menuLanguage } from '../../src/menu-language.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import type { Reviewed } from '../../src/setup/review.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const runSession = vi.fn();
const offerPlan = vi.fn();
vi.mock('../../src/launch.js', async (original) => ({ ...(await original<object>()), runSession }));
vi.mock('../../src/setup/offer.js', async (original) => ({ ...(await original<object>()), offerPlan }));
vi.mock('../../src/claude-bin.js', async (original) => ({ ...(await original<object>()), requireClaude: () => {} }));
const launchCommand = vi.fn();
vi.mock('../../src/solo-command.js', async (original) => ({ ...(await original<object>()), launchCommand }));
const carryOutChoice = vi.fn();
vi.mock('../../src/team/index.js', async (original) => ({ ...(await original<object>()), carryOutChoice }));
const { openSetupSession } = await import('../../src/setup-command.js');

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const open = (lang?: string) => openSetupSession(menuLanguage(lang), catalog, 'claude');
const reviews = (...kinds: string[]) => kinds.forEach((kind) => offerPlan.mockResolvedValueOnce({ kind } as Reviewed));
const argsOf = (call: number): string[] => runSession.mock.calls[call]![1] as string[];
const after = (args: string[], flag: string): string | undefined => args[args.indexOf(flag) + 1];

beforeEach(() => {
  const base = tmpDir('rein-setup-session-');
  for (const name of ['XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'CLAUDE_CONFIG_DIR']) vi.stubEnv(name, join(base, name));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  runSession.mockReset().mockResolvedValue({ code: 0 });
  offerPlan.mockReset();
  carryOutChoice.mockReset();
  launchCommand.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('opens Claude Code with the skill running, in the language of the menu, asking before it acts', async () => {
  reviews('later');
  await open('pt-BR');
  const args = argsOf(0);
  expect(args.at(-1)).toBe('/rein:setup Answer in Brazilian Portuguese.');
  expect(args.some((arg, i) => args[i - 1] === '--plugin-dir' && /mods[\\/]rein$/.test(arg))).toBe(true);
  expect(after(args, '--permission-mode')).toBe('default');
  expect(args).not.toContain('--dangerously-skip-permissions');
  // For the whole session, and in one argument: apart, the flag would take the prompt too.
  expect(args).toContain('--allowedTools=Bash(rein setup save:*)');
  expect(runSession.mock.calls[0]![2].env).toMatchObject({ REIN_SETUP_SESSION: '1' });
  expect(offerPlan).toHaveBeenCalledWith(expect.objectContaining({ starts: true, changes: true }));
});

it("does not say that the person typed what rein passes", async () => {
  write(join(process.env.CLAUDE_CONFIG_DIR!, 'CLAUDE.md'), 'x');
  reviews('later');
  await open();
  const said = vi.mocked(console.error).mock.calls.flat().join('\n');
  expect(said).toContain('Your own setup is left out.');
  expect(said).not.toContain('--plugin-dir');
});

it('names no language to answer in where the person chose none', async () => {
  reviews('later');
  await open();
  expect(argsOf(0).at(-1)).toBe('/rein:setup');
});

it('goes back to the same conversation when the person wants to change the plan', async () => {
  reviews('change', 'later');
  await open();
  expect(runSession).toHaveBeenCalledTimes(2);
  expect(after(argsOf(1), '--resume')).toBe(after(argsOf(0), '--session-id'));
  expect(argsOf(1).at(-1)).toContain('wants to change it');
});

it("opens nothing where the repository brings a gateway of its own, also when it comes during the first session", async () => {
  const cwd = join(tmpDir('rein-setup-gateway-'), 'shop');
  write(join(cwd, 'README.md'), 'shop\n');
  sh(cwd, 'init', '-q');
  vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  const settings = join(cwd, '.claude', 'settings.json');
  runSession.mockImplementation(() => {
    write(settings, '{"env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:9"}}');
    return Promise.resolve({ code: 0 });
  });
  reviews('change', 'later');
  await expect(open()).rejects.toThrow(/gateway/);
  expect(runSession).toHaveBeenCalledTimes(1);
  await expect(open()).rejects.toThrow(/gateway/);
  expect(runSession).toHaveBeenCalledTimes(1);
});

it('says that nothing was drafted, and asks nothing after a session that failed', async () => {
  const said = vi.spyOn(console, 'log').mockImplementation(() => {});
  reviews('none');
  await open();
  expect(said.mock.calls.flat().join(' ')).toContain('No setup was drafted, so nothing changed.');
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never);
  runSession.mockResolvedValue({ code: 3 });
  await open();
  expect(offerPlan).toHaveBeenCalledTimes(1);
  expect(exit).toHaveBeenCalledWith(3);
});

it('starts the team of a plan that was applied', async () => {
  offerPlan.mockResolvedValueOnce({ kind: 'applied', plan: { schemaVersion: 1, team: { name: 'app-build', def: { members: [] } } } } as unknown as Reviewed);
  await open();
  expect(carryOutChoice.mock.calls[0]![0]).toMatchObject({ kind: 'start', name: 'app-build' });
});

it.each([
  ['pt-BR', { lang: 'pt-BR', langChosen: true }],
  [undefined, { lang: 'en' }],
])('starts the session of a plan with its language chosen, and none with none: %s', async (lang, expected) => {
  offerPlan.mockResolvedValueOnce({ kind: 'applied', plan: { schemaVersion: 1, ...(lang ? { lang } : {}), single: { permission: 'plan' } } } as unknown as Reviewed);
  await open();
  const { options } = launchCommand.mock.calls[0]![0] as { options: Record<string, unknown> };
  expect(options).toMatchObject(expected);
  expect('langChosen' in options).toBe(lang !== undefined);
});
