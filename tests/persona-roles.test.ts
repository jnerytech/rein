import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinBlockDir, builtinPersonaDir } from '../src/personas.js';
import { LEAD_DENIED_COMMANDS } from '../src/team/lead-settings.js';

// ADR 0004, sections 2 and 3: the lead only coordinates, the pm keeps the board, devops integrates.
const read = (lang: string, name: string) => readFileSync(join(builtinPersonaDir(), lang, `${name}.md`), 'utf8');
const BOARD = '$XDG_STATE_HOME/rein/teams/<run>/board.md';

describe.each(['en', 'pt-BR'])('roles in %s', (lang) => {
  const pt = lang === 'pt-BR';

  it('the lead delegates, staffs by size, reads the board and knows its guard', () => {
    const lead = read(lang, 'lead');
    expect(lead).toContain(BOARD);
    expect(lead).toContain('rein --lead');
    expect(lead).toContain('~/.config/rein/projects/');
    // The guard's own message, so the lead recognises a refusal.
    expect(lead).toContain('rein: the lead does not edit files');
    for (const cmd of ['git commit', 'git push', 'npm publish']) {
      expect(LEAD_DENIED_COMMANDS).toContain(cmd);
      expect(lead).toContain(cmd);
    }
    // Section 3's table: trivial, small and larger requests.
    expect(lead).toMatch(pt ? /Trivial:.*\| um developer/ : /Trivial:.*\| one developer/);
    expect(lead).toMatch(pt ? /1 a 3 tarefas \| \+ devops/ : /1 to 3 tasks \| \+ devops/);
    expect(lead).toMatch(pt ? /mais de 3 tarefas.*\+ pm.*\+ reviewer e tester/ : /more than 3 tasks.*\+ pm.*\+ reviewer and tester/);
    // It does not do the work: no instruction to run fixes or integrate itself.
    expect(lead).not.toMatch(pt ? /faça você mesma|integração você mesma/i : /do the work yourself|small integration fixes yourself/i);
  });

  it('the pm keeps the board', () => {
    const pm = read(lang, 'pm');
    expect(pm).toContain(BOARD);
    expect(pm).toContain('todo · doing · review · integrating · done · blocked · dropped');
  });

  it('the pm writes short specs next to the board in a team, and the full guide only on request', () => {
    const pm = read(lang, 'pm');
    expect(pm).toContain('`<run>/specs/SP-NN-<slug>.md`');
    expect(pm).toMatch(pt ? /sem desenho de implementação/ : /no implementation design/);
    expect(pm).toMatch(pt ? /spec completa \(guia\) só quando o usuário ou a líder pedirem/ : /full spec \(guide\) only when the user or the lead asks/);
  });

  it('the lead and the members are told where the specs are, like the board', () => {
    for (const block of ['team-description', 'team-preamble']) {
      const text = readFileSync(join(builtinBlockDir(), lang, `${block}.md`), 'utf8');
      expect(text, block).toMatch(/\{\{BOARD\}\}.*\n.*specs\//);
    }
  });

  it('devops integrates, only with the approval that came through the lead', () => {
    const devops = read(lang, 'devops');
    expect(devops).toContain(pt ? '## Num time: o integrador' : '## In a team: the integrator');
    expect(devops).toMatch(pt ? /aval da líder/ : /lead's approval/);
    expect(devops).toMatch(pt ? /aprovação do usuário/ : /user's approval/);
    expect(devops).toContain('--no-verify');
    // ADR 0005, step 4: merge, regenerate the committed outputs, check, sweep, report.
    expect(devops).toContain('rein team sweep <');
    expect(devops).toMatch(pt ? /regenere os arquivos que o projeto versiona/ : /regenerate the files the project commits/);
  });

  it('the lead drops a member\'s work only after asking the user', () => {
    const lead = read(lang, 'lead');
    expect(lead).toContain('rein team remove <');
    expect(lead).toContain('--discard');
    expect(lead).toContain('rein team prune --discard');
  });

  it('tester and reviewer know their way around branches (the developer gets it from the team preamble)', () => {
    expect(read(lang, 'tester')).toContain('git switch --detach <hash>');
    expect(read(lang, 'reviewer')).toContain('git diff <base>...<hash>');
  });
});
