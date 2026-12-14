import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtinPersonaDir } from '../src/personas.js';
import { builtinBlockDir } from '../src/blocks.js';
import { LEAD_DENIED_COMMANDS } from '../src/team/lead-settings.js';

// ADR 0004, sections 2 and 3: the lead only coordinates, the pm keeps the board, devops integrates.
const read = (lang: string, name: string) => readFileSync(join(builtinPersonaDir(), lang, `${name}.md`), 'utf8');
// The board and the specs are named by the run (`{{BOARD}}`, `{{SPECS_DIR}}`), not by the persona.
const BOARD = '{{BOARD}}';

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
    // The sizes and the staffing triggers live in the team workflow; the lead points to them.
    expect(lead).toMatch(pt ? /fluxo da equipe diz: trivial, pequeno ou grande/ : /team workflow says: trivial, small or large/);
    expect(lead).not.toMatch(/Trivial:.*\|/);
    // It does not do the work: no instruction to run fixes or integrate itself.
    expect(lead).not.toMatch(pt ? /faça você mesma|integração você mesma/i : /do the work yourself|small integration fixes yourself/i);
  });

  it('the pm keeps the board', () => {
    const pm = read(lang, 'pm');
    expect(pm).toContain(BOARD);
    // The format, statuses included, is in the board rein writes from its template.
    expect(pm).toContain(pt ? 'Siga o formato que o rein escreveu lá' : 'Keep the format rein wrote there');
    expect(pm).toContain('{{SPEC_TEMPLATE}}');
  });

  it('the pm writes short specs in the specs folder in a team, and the full guide only on request', () => {
    const pm = read(lang, 'pm');
    expect(pm).toContain(pt ? 'em {{SPECS_DIR}}, com o nome `SP-NN-<slug>.md`' : 'in {{SPECS_DIR}}, named `SP-NN-<slug>.md`');
    // In repo mode the board is in the repository, so it is no longer said to be outside it.
    expect(pm).not.toMatch(/outside the repository|fora do repositório/);
    expect(pm).toMatch(pt ? /sem desenho de implementação/ : /no implementation design/);
    expect(pm).toMatch(pt ? /spec completa \(guia\) só quando o usuário ou a líder pedirem/ : /full spec \(guide\) only when the user or the lead asks/);
  });

  it('the lead and the members are told where the specs are, like the board', () => {
    for (const block of ['team-description', 'team-preamble']) {
      const text = readFileSync(join(builtinBlockDir(), lang, `${block}.md`), 'utf8');
      expect(text, block).toMatch(/\{\{BOARD\}\}.*\n.*\{\{SPECS\}\}\//);
    }
  });

  it('devops integrates, only with the approval that came through the lead', () => {
    const devops = read(lang, 'devops');
    expect(devops).toContain(pt ? '## Num time: o integrador' : '## In a team: the integrator');
    // ADR 0006 step 3: the lead's integrate message is the go, as the team workflow words it.
    expect(devops).toContain(pt ? '"integre `<tarefa>` em `<id>`, aprovado", da líder, é o aval' : `lead's "integrate \`<task>\` at \`<id>\`, approved" is the go`);
    expect(devops).toMatch(pt ? /aprovação do usuário/ : /user's approval/);
    expect(devops).toContain('--no-verify');
    // ADR 0005, step 4: merge, regenerate the committed outputs, check, sweep, report.
    expect(devops).toContain('rein team sweep <');
    expect(devops).toMatch(pt ? /regenere os arquivos que o projeto versiona/ : /regenerate the files the project commits/);
  });

  it('devops never cleans ignored files in the main checkout, and the architect tells a relative ADR folder from an absolute one (ADR 0007)', () => {
    expect(read(lang, 'devops')).toContain(pt ? 'Nunca rode `git clean -x` no checkout principal' : 'Never run `git clean -x` in the main checkout');
    const architect = read(lang, 'architect');
    expect(architect).toContain('`{{ADR_DIR}}/NNNN-<slug>.md`');
    expect(architect).toContain(pt ? 'Um `{{ADR_DIR}}` relativo está no repositório: faça o commit' : 'A relative `{{ADR_DIR}}` is in the repository: commit the ADR');
    expect(architect).toContain(pt ? 'Um absoluto é privado: não faça o commit.' : 'An absolute one is private: do not commit it.');
    // The folder is no longer always outside the repository.
    expect(architect).not.toContain(pt ? 'salve fora do repositório' : 'save it outside the repository');
  });

  it('the lead brief and messages use the words of the team workflow (ADR 0006 step 2)', () => {
    const lead = read(lang, 'lead');
    const block = readFileSync(join(builtinBlockDir(), lang, 'team-workflow.md'), 'utf8');
    const fields = pt ? ['Tarefa', 'Verificar com', 'Integrar com'] : ['Task', 'Verify by', 'Integrate by'];
    for (const field of fields) {
      expect(lead).toContain(`**${field}:**`);
      expect(block).toContain(`**${field}**`);
    }
    expect(lead).toContain(pt ? '"ninguém"' : '"none"');
    expect(block).toContain(pt ? '"ninguém"' : '"none"');
    expect(lead).toContain(pt ? '"líder"' : '"lead"');
    // The go and the verdict, as the block spells them.
    const go = pt ? 'integre `<tarefa>` em `<id>`, aprovado' : 'integrate `<task>` at `<id>`, approved';
    const verdict = pt ? 'verificado em `<id>`' : 'verified at `<id>`';
    for (const text of [go, verdict]) {
      expect(lead).toContain(text);
      expect(block).toContain(text);
    }
    expect(lead).toContain('AskUserQuestion');
    expect(lead).toMatch(pt ? /push, publish, deploy, release/ : /push, publish, deploy, release/);
    // The old report-back line and the shared-tree principle are gone.
    expect(lead).not.toMatch(pt ? /me mande o que mudou|dividem uma árvore/ : /send me what changed|share one working tree/);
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
