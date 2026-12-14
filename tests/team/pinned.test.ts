import { describe, expect, it } from 'vitest';
import { teamFromPersonas, type TeamDef } from '../../src/team/definition.js';
import { createRun, newMember } from '../../src/team/run-factory.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0010, section 2: the record keeps what was set by hand, apart from what the tier gave.

const NOW = new Date('2026-12-11T12:00:00Z');

function record(def: TeamDef) {
  const env = { XDG_CONFIG_HOME: tmpDir('rein-config-'), XDG_STATE_HOME: tmpDir('rein-state-') };
  return createRun(def, 'team', tmpDir('rein-cwd-'), { tuningOf: () => ({ model: 'sonnet', effort: 'low' }) }, fakePorts(NOW, env));
}

describe('the values pinned in a run record', () => {
  it('are the session\'s own, else the team\'s, `default` included', () => {
    const def: TeamDef = { ...teamFromPersonas(['developer', 'tester', 'reviewer']), effort: 'max', lead: { effort: 'default' } };
    def.members[0] = { ...def.members[0]!, model: 'opus' };
    def.members[1] = { ...def.members[1]!, model: 'default', effort: 'high' };
    const run = record(def);
    expect(run.lead.pinned).toEqual({ effort: 'default' });
    expect(run.lead).toMatchObject({ model: 'sonnet' });
    expect(run.lead.effort).toBeUndefined();
    expect(run.members.map((m) => m.pinned)).toEqual([{ model: 'opus', effort: 'max' }, { model: 'default', effort: 'high' }, { effort: 'max' }]);
    expect(run.members[1]!.model).toBeUndefined();
    expect(run.members[2]).toMatchObject({ model: 'sonnet', effort: 'max' });
  });

  it('are empty when the tier gave everything', () => {
    const run = record(teamFromPersonas(['developer']));
    expect([run.lead.pinned, run.members[0]!.pinned]).toEqual([{}, {}]);
  });

  it('are the recruits\' for a recruit, else the team\'s', () => {
    const run = record({ members: [], dynamic: { model: 'haiku' }, model: 'opus', effort: 'high' });
    expect(newMember(run, 'developer', undefined, NOW).pinned).toEqual({ model: 'haiku', effort: 'high' });
  });
});
