/** The memory review a team asks for by itself, when candidates make one due. */
import { describe, expect, it } from 'vitest';
import { START_MS, TRIGGER_COUNT } from '../../src/memory/auto.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { writeNote } from '../../src/team/notes.js';
import { type TeamPorts } from '../../src/team/ports.js';
import { catalog, NOW, RUN, world } from '../fakes/notes-world.js';

describe('the review a team asks for by itself', () => {
  const due = () => {
    const w = world();
    const started: (readonly string[])[] = [];
    const ports = (name: string): TeamPorts => ({ ...w.inside(name), startReview: (_cwd, _env, args) => void started.push(args) });
    const propose = (name: string, i: number) => writeNote({ subject: `s${i}`, description: 'd', text: 't', source: 'x' }, ports(name));
    return { ...w, started, propose };
  };

  it('starts when a candidate a session writes makes one due, as that session', () => {
    const w = due();
    w.ports.runs.update(RUN, (latest) => {
      latest.members[1]!.gateway = 'work';
    });
    for (let i = 1; i < TRIGGER_COUNT; i++) w.propose('lead', i);
    writeNote({ description: 'd', text: 't', source: 'x' }, { ...w.inside('lead'), startReview: (_cwd, _env, args) => void w.started.push(args) });
    expect(w.started).toEqual([]);
    w.propose('developer-01', TRIGGER_COUNT);
    expect(w.started).toEqual([['memory', 'curate', '--auto', '--profile', 'work']]);
  });

  it('starts one for many notes written while it has not begun, and another only if it never marks its day', () => {
    const w = due();
    for (let i = 1; i <= TRIGGER_COUNT + 5; i++) w.propose('lead', i);
    expect(w.started).toHaveLength(1);
    const later = new Date(NOW.getTime() + START_MS);
    writeNote({ subject: 'late', description: 'd', text: 't', source: 'x' }, { ...w.inside('lead'), now: () => later, startReview: (_cwd, _env, args) => void w.started.push(args) });
    expect(w.started).toHaveLength(2);
  });

  it('starts none while the team is stopped over its quota limit', () => {
    const w = due();
    w.ports.runs.update(RUN, (latest) => {
      latest.quotaState = { level: 'stopped', since: NOW.getTime(), windows: {} };
    });
    for (let i = 1; i <= TRIGGER_COUNT; i++) w.propose('lead', i);
    expect(w.started).toEqual([]);
  });

  it('is asked for at a team start', () => {
    const w = due();
    for (let i = 1; i <= TRIGGER_COUNT; i++) w.propose('lead', i);
    w.started.length = 0;
    // Long after the one the tenth note started, which here never ran.
    const later = new Date(NOW.getTime() + START_MS);
    startTeam({ ...teamFromPersonas(['developer']), lang: 'en' }, 'team', catalog, { cwd: w.cwd }, { ...w.ports, now: () => later, startReview: (_cwd, _env, args) => void w.started.push(args) });
    expect(w.started).toEqual([['memory', 'curate', '--auto', '--no-env']]);
  });
});
