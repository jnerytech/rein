import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinPersonaDir } from '../src/personas.js';

// ADR 0006, step 3: each member persona follows the team workflow block and no longer contradicts it.
const read = (lang: string, name: string) => readFileSync(join(builtinPersonaDir(), lang, `${name}.md`), 'utf8');

describe.each(['en', 'pt-BR'])('member personas in %s follow the team workflow', (lang) => {
  const pt = lang === 'pt-BR';

  it('the reviewer sends findings to the author and the verdict to the lead', () => {
    expect(read(lang, 'reviewer')).toMatch(pt ? /Num time,\*\* envie os achados ao autor e o veredito à líder/ : /In a team,\*\* send findings to the author and the verdict to the lead/);
  });

  it('the tester commits its tests before it switches, and sends its bugs to the author', () => {
    const tester = read(lang, 'tester');
    expect(tester).toMatch(pt ? /faça commit dos seus testes, rode `git switch --detach <hash>`/ : /commit your own tests, run `git switch --detach <hash>`/);
    expect(tester).toMatch(pt ? /Num time,\*\* envie os bugs que achar ao autor e o veredito à líder/ : /In a team,\*\* send the bugs you find to the author and the verdict to the lead/);
  });

  it('security sends findings to the author and fixes only what the lead assigns', () => {
    expect(read(lang, 'security')).toMatch(pt ? /Num time, envie os achados ao autor; corrija só o que a líder atribuir a você/ : /In a team, send findings to the author; fix only what the lead assigns you/);
  });

  it('devops sends a conflict or failed checks to the author, and sweeps in the same line as the build output', () => {
    const devops = read(lang, 'devops');
    expect(devops).toMatch(pt ? /verificações que falham depois do merge, voltam ao autor, com uma linha à líder/ : /checks that fail after the merge, go back to its author, with one line to the lead/);
    // A failed merge is aborted, so the main checkout the other members read stays clean.
    expect(devops).toContain(pt ? '`git merge --abort`) para o checkout principal ficar limpo' : '`git merge --abort`) so the main checkout stays clean');
    // The rule is generic: the project context names the files, and this project's own folder is not the example.
    expect(devops).not.toContain('`dist/`');
    // One line, not two (ADR 0006, D8).
    expect(devops).toMatch(pt ? /faça o commit deles junto com o merge e rode `rein team sweep <membro>`/ : /commit them with the merge, then run `rein team sweep <member>`/);
    expect(devops).not.toMatch(/^- \*\*(Then run|Em seguida rode) `rein team sweep/m);
  });

  it('the persona creator asks through the lead in a team', () => {
    expect(read(lang, 'persona-creator')).toMatch(pt ? /Num time, pergunte pela líder: o usuário não está no seu terminal/ : /In a team, ask through the lead: the user is not at your terminal/);
  });

  it('the pm updates the board from the members\' copies and tells the lead only open questions', () => {
    const pm = read(lang, 'pm');
    expect(pm).toMatch(pt ? /a partir das cópias de uma linha que os membros enviam/ : /from the one-line copies members send you/);
    expect(pm).toMatch(pt ? /Avise a líder em uma linha só de uma pergunta em aberto/ : /Tell the lead in one line only an open question/);
    expect(pm).not.toMatch(pt ? /abandonada, e avise a líder em uma linha\./ : /is dropped, and tell the lead in one line\./);
  });
});
