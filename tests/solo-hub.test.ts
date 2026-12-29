import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LaunchOptions } from '../src/options.js';
import { memoryForSolo } from '../src/memory/progress.js';
import { EFFORT_ENV, exportForHub, HUB_LANG_ENV, withSetupSkill, withSoloHub } from '../src/solo-hub.js';
import { buildClaudeArgs } from '../src/command.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { leadArgs, createRun, memberArgs } from '../src/team/launch.js';
import { teamFromPersonas } from '../src/team/definition.js';
import { hubDir, setupSkillArgs } from '../src/team/hub.js';

const DIR = '/pkg/mods/rein-hub';
const options = (passthrough: string[] = []): LaunchOptions => ({ persona: 'developer', lang: 'en', permission: 'default', session: 'new', passthrough });

describe('the rein hub in a single session', () => {
  it('adds --plugin-dir ahead of what is forwarded', () => {
    expect(withSoloHub(options(['fix the bug']), {}, DIR, () => true).passthrough).toEqual(['--plugin-dir', DIR, 'fix the bug']);
    const args = buildClaudeArgs(withSoloHub(options(), {}, DIR, () => true), undefined, undefined, {});
    expect(args.join(' ')).toContain(`--plugin-dir ${DIR}`);
  });

  it('is the same for a new and a resumed session', () => {
    const resumed: LaunchOptions = { ...options(), session: 'resume', resumeId: 'abc' };
    expect(withSoloHub(resumed, {}, DIR, () => true).passthrough).toEqual(['--plugin-dir', DIR]);
  });

  it('is left out with REIN_HUB=off, in print mode, and when already there', () => {
    expect(withSoloHub(options(), { REIN_HUB: 'off' }, DIR, () => true).passthrough).toEqual([]);
    expect(withSoloHub(options(['-p', 'hi']), {}, DIR, () => true).passthrough).toEqual(['-p', 'hi']);
    expect(withSoloHub(options(['--plugin-dir', DIR]), {}, DIR, () => true).passthrough).toEqual(['--plugin-dir', DIR]);
  });

  it('comes with the skill of the setup for a persona somebody talks to, and for nothing else', () => {
    const skill = setupSkillArgs();
    expect(existsSync(join(skill[1]!, 'skills/setup/SKILL.md'))).toBe(true);
    const of = (options: Partial<LaunchOptions>) => withSetupSkill({ lang: 'en', permission: 'default', session: 'new', passthrough: [], ...options } as LaunchOptions).passthrough;
    expect(of({ persona: 'developer' })).toEqual(skill);
    expect(of({})).toEqual([]);
    expect(of({ persona: 'developer', passthrough: ['-p', 'hi'] })).toEqual(['-p', 'hi']);
  });

  it('is not what a team member gets, and the lead keeps its own with the skill of the setup', () => {
    const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
    const run = createRun(teamFromPersonas(['tester']), 'team', '/repos/imgx');
    expect(memberArgs(run, run.members[0]!, catalog, undefined)).not.toContain('--plugin-dir');
    const lead = leadArgs(run, catalog, undefined);
    expect(lead.filter((_, i) => lead[i - 1] === '--plugin-dir')).toEqual([hubDir(), setupSkillArgs()[1]]);
  });

  it('hands the effort to the hub through the environment, and clears a stale one', () => {
    const env: NodeJS.ProcessEnv = {};
    exportForHub(['--model', 'opus', '--effort', 'high'], 'pt-BR', env);
    expect(env[HUB_LANG_ENV]).toBe('pt-BR');
    expect(env[EFFORT_ENV]).toBe('high');
    exportForHub(['--model', 'opus'], 'en', env);
    expect(env[HUB_LANG_ENV]).toBe('en');
    expect(env[EFFORT_ENV]).toBeUndefined();
  });

  it('tells the hub where the run of the memory is seen, only for a session with a persona, and never of another session', () => {
    const env: NodeJS.ProcessEnv = { REIN_HUB_MEMORY: '/of/another', REIN_HUB_NODE: '/node', REIN_HUB_PROFILE: 'theirs' };
    exportForHub([], 'en', env, memoryForSolo({}, '/nonexistent', env));
    expect([env.REIN_HUB_MEMORY, env.REIN_HUB_NODE, env.REIN_HUB_PROFILE]).toEqual([undefined, undefined, undefined]);
    exportForHub([], 'en', env, memoryForSolo({ persona: 'developer', profile: { name: 'work' } }, '/nonexistent', env));
    expect(env.REIN_HUB_PROFILE).toBe('work');
    expect(env.REIN_HUB_MEMORY).toMatch(/[\\/]review[\\/]progress\.json$/);
    expect(env.REIN_HUB_NODE).toBe(process.execPath);
  });
});
