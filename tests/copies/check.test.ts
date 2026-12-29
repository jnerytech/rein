/** What a translated piece is refused for (ADR 0034, section 6): each check with a text that breaks it alone. */
import { describe, expect, it } from 'vitest';
import { canTranslate, faultsOf } from '../../src/copies/check.js';

const M = '[[code-0123abcd]]';
const N = '[[code-4567abcd]]';

const EN = `## Try again

The run stops after 5 tries, and waits 30 seconds. It does not ask, see [the guide](docs/guide.md) or \`rein team\`.

${M}

1. First, open https://example.com/a.
2. Then read about 1,470 texts of 2.5 pages.

| Name | What it is |
|---|---|
| \`auto\` | the default |`;

const PT = `## Tentar de novo

A execução para após 5 tentativas e espera 30 segundos. Ela não pergunta, veja [o guia](docs/guide.md) ou \`rein team\`.

${M}

1. Primeiro, abra https://example.com/a.
2. Depois leia cerca de 1.470 textos de 2,5 páginas.

| Nome | O que é |
|---|---|
| \`auto\` | o padrão |`;

describe('faultsOf', () => {
  it('finds nothing in a good translation', () => {
    expect(faultsOf(EN, PT, ['document-1234'])).toEqual([]);
  });

  it.each([
    ['a marker in the middle of a line', 'markers', M, `veja ${M}`],
    ['another marker', 'markers', M, N],
    ['the random tag of the call', 'tag', 'Tentar de novo', 'Tentar document-1234'],
    ['a heading of another level', 'structure', '## Tentar', '### Tentar'],
    ['a paragraph more', 'structure', '## Tentar', 'Aqui está a tradução:\n\n## Tentar'],
    ['a paragraph less', 'structure', `${M}\n\n`, ''],
    ['a list item less', 'structure', '1. Primeiro, abra https://example.com/a.\n', ''],
    ['a list that starts at another number', 'structure', '1. Primeiro', '3. Primeiro'],
    ['a cell less', 'structure', '| Nome | O que é |\n|---|---|', '| Nome |\n|---|'],
    ['a row more', 'structure', '| o padrão |', '| o padrão |\n| a | b |'],
    ['code that changed', 'code', '`rein team`', '`rein equipe`'],
    ['code that is code no more', 'code', '`auto`', 'auto'],
    ['a link to another place', 'addresses', 'docs/guide.md', 'docs/guia.md'],
    ['an address that is new', 'addresses', 'o padrão', 'o padrão, em https://evil.example'],
    ['an e-mail that is new', 'addresses', 'o padrão', 'o padrão de ana@example.com'],
    ['two numbers in the place of each other', 'numbers', '5 tentativas e espera 30', '30 tentativas e espera 5'],
    ['a number that lost its separator', 'numbers', '2,5 páginas', '25 páginas'],
    ['thousands that read as a decimal', 'numbers', '1.470', '1,470'],
    ['a "not" that was lost', 'negation', 'Ela não pergunta', 'Ela pergunta'],
    ['a paragraph left in English', 'unchanged', 'A execução para após 5 tentativas e espera 30 segundos. Ela não pergunta, veja [o guia](docs/guide.md) ou `rein team`.', 'The run stops after 5 tries, and waits 30 seconds. It does not ask, see [the guide](docs/guide.md) or `rein team`.'],
    ['a sentence much longer', 'length', 'o padrão', `o padrão${' e mais ainda'.repeat(20)}`],
    ['a hidden character', 'hidden', 'o padrão', 'o\u200b padrão'],
  ])('refuses %s', (_what, fault, from, to) => {
    expect(PT).toContain(from);
    expect(faultsOf(EN, PT.replace(from, to), ['document-1234'])).toContain(fault);
  });

  it('sees a sentence that came back struck out', () => {
    expect(faultsOf('Do not delete it.', '~~Não apague isso.~~')).toEqual(['structure']);
  });

  // The bag of a whole piece would not see it, which is why each block has its own.
  it('sees two numbers that changed places between two items', () => {
    expect(faultsOf('- 5 tries\n- 30 seconds', '- 30 tentativas\n- 5 segundos')).toEqual(['numbers']);
  });

  it('sees a link whose words show another address than it opens', () => {
    expect(faultsOf('See [example.com](https://example.com/x).', 'Veja [other.com](https://example.com/x).')).toEqual(['addresses']);
    expect(faultsOf('[a.com](https://a.com) and [b.com](https://b.com)', '[b.com](https://a.com) e [a.com](https://b.com)')).toEqual(['addresses']);
  });

  it('takes a list with empty lines between its items for the same list, and code cut by a line end for the same code', () => {
    expect(faultsOf('- one `a b`\n- two', '- um `a\n  b`\n\n- dois')).toEqual([]);
  });

  it('says that a short piece came back as it went, and lets a name pass', () => {
    expect(faultsOf('Nothing to see here', 'Nothing to see here')).toEqual(['unchanged']);
    expect(faultsOf('## Claude Code', '## Claude Code')).toEqual([]);
    // What was in Portuguese already stays.
    const pt = 'Isto já está em português, e não é para mudar.';
    expect(faultsOf(`Some words of the text.\n\n${pt}`, `Algumas palavras do texto.\n\n${pt}`)).toEqual([]);
  });

  it.each([
    ['nenhuma', 'There is no session.', 'Há nenhuma sessão.'],
    ['words of a program in quotes', 'It says "not found".', 'Ele diz "not found".'],
    ['code', 'Use `--no-push`.', 'Use `--no-push`.'],
    ['a contraction, denied', "It doesn't run.", 'Ele não roda.'],
  ])('reads a denial: %s', (_what, source, back) => {
    expect(faultsOf(source, back)).toEqual([]);
  });

  it('keeps the hidden characters that Portuguese needs or the source has', () => {
    expect(faultsOf('It is 5 km.', 'São 5\u00a0km.')).toEqual([]);
  });

  it('is quick on a text made to be slow, and refuses it', () => {
    const deep = `${'> '.repeat(5000)}a`;
    expect(faultsOf('hello', deep)).toContain('structure');
    const started = performance.now();
    faultsOf(`${'a@'.repeat(20_000)}`, `${'[a]('.repeat(5000)}${'1,'.repeat(20_000)}`);
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe('canTranslate', () => {
  it.each([
    ['prose', EN, true],
    ['a block of code in a quote', '> ```\n> rm x\n> ```', false],
    ['a block of code made with spaces', 'Run:\n\n    rm x\n', false],
    ['a block of code in an item', '- a\n\n      rm x\n', false],
    ['a hundred quotes', `${'> '.repeat(200)}a`, false],
  ])('%s', (_what, text, can) => {
    expect(canTranslate(text)).toBe(can);
  });
});
