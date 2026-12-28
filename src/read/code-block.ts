/**
 * A code block of the page of `rein read` (ADR 0031, section 6): the code as written, for the eyes and for a screen
 * reader, and beside it, for the player, what a voice says of it: one line that announces the block and, where there
 * are rules for the language, each line in words.
 */
import { escapeHtml, visible } from './html.js';
import type { ReadLang } from './page.js';

/** What the person sees and hears as the language of a block. Any other name is shown as it was written. */
const NAMES: Record<string, string> = {
  ts: 'TypeScript', typescript: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript',
  js: 'JavaScript', javascript: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  sh: 'Shell', bash: 'Shell', shell: 'Shell', json: 'JSON', yaml: 'YAML', yml: 'YAML', html: 'HTML', css: 'CSS', md: 'Markdown', markdown: 'Markdown', sql: 'SQL', diff: 'Diff', py: 'Python', python: 'Python',
};
const WITH_RULES = new Set(['TypeScript', 'JavaScript']);
/** A block with a longer line is only announced: no one listens to such a line, and the patterns below take too long on it. */
const LONGEST_LINE = 1000;

const WORDS = {
  en: {
    code: (name: string | undefined, lines: number) => `${name ? `${name} code` : 'Code'}, ${lines} ${lines === 1 ? 'line' : 'lines'}`,
    level: (depth: number) => `level ${depth},`,
    comment: 'comment', string: 'string',
    symbols: {
      '=>': 'arrow', '===': 'equals', '!==': 'not equal to', '==': 'equals', '!=': 'not equal to', '>=': 'greater than or equal to', '<=': 'less than or equal to',
      '&&': 'and', '||': 'or', '??': 'or, if missing,', '+=': 'plus equals', '-=': 'minus equals', '*=': 'times equals', '/=': 'divided equals', '++': 'plus one', '--': 'minus one',
      '=': 'gets', '+': 'plus', '-': 'minus', '*': 'times', '/': 'divided by', '%': 'modulo', '<': 'less than', '>': 'greater than', '!': 'not', '|': 'or', '&': 'and',
      '{': 'open block', '}': 'close block', '?.': 'optional dot', '?': 'question', ':': 'colon', '.': 'dot', '...': 'spread', '[]': 'list', '[': 'open bracket', ']': 'close bracket',
    } as Record<string, string>,
  },
  'pt-BR': {
    code: (name: string | undefined, lines: number) => `Código${name ? ` ${name}` : ''}, ${lines} ${lines === 1 ? 'linha' : 'linhas'}`,
    level: (depth: number) => `nível ${depth},`,
    comment: 'comentário', string: 'texto',
    symbols: {
      '=>': 'seta', '===': 'igual a', '!==': 'diferente de', '==': 'igual a', '!=': 'diferente de', '>=': 'maior ou igual a', '<=': 'menor ou igual a',
      '&&': 'e', '||': 'ou', '??': 'ou, se faltar,', '+=': 'soma', '-=': 'subtrai', '*=': 'multiplica por', '/=': 'divide por', '++': 'mais um', '--': 'menos um',
      '=': 'recebe', '+': 'mais', '-': 'menos', '*': 'vezes', '/': 'dividido por', '%': 'resto de', '<': 'menor que', '>': 'maior que', '!': 'não', '|': 'ou', '&': 'e',
      '{': 'abre bloco', '}': 'fecha bloco', '?.': 'ponto opcional', '?': 'interrogação', ':': 'dois pontos', '.': 'ponto', '...': 'espalha', '[]': 'lista', '[': 'abre colchete', ']': 'fecha colchete',
    } as Record<string, string>,
  },
};

const TOKEN = /\/\/.*|\/\*.*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\d+(?:\.\d+)?|[\p{L}_$][\p{L}\p{N}_$]*|\.{3}|[=!]==|=>|\?\.|[=!<>]=|&&|\|\||\?\?|[-+*/]=|\+\+|--|\[\]|[^\s]/gu;

/** `orderTotal2` as `order Total 2`: a voice reads the whole as one odd word. */
function nameInWords(name: string): string {
  return name
    .replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .replace(/(\p{L})(\d)/gu, '$1 $2')
    .replace(/[_$]+/g, ' ')
    .trim();
}

function tokenInWords(token: string, lang: ReadLang): string {
  const words = WORDS[lang];
  if (/^\/[/*]/.test(token)) return `${words.comment}: ${token.replace(/^\/[/*]+\s*|\s*\*+\/$/g, '')}`;
  if (/^['"`]./.test(token)) return `${words.string} ${nameInWords(token.slice(1, -1))}`;
  if (/^\d/.test(token)) return lang === 'pt-BR' ? token.replace('.', ',') : token;
  // A parenthesis, a comma and a semicolon are heard as a short pause.
  if (/^[(),;]$/.test(token)) return ',';
  return words.symbols[token] ?? nameInWords(token);
}

/** How deep each line is: the steps the indentation has taken so far, whatever their width. */
function depths(lines: readonly string[]): number[] {
  const open = [0];
  return lines.map((line) => {
    if (!line.trim()) return open.length - 1;
    const width = /^\s*/.exec(line)![0].replaceAll('\t', '    ').length;
    while (open.length > 1 && open.at(-1)! > width) open.pop();
    if (width > open.at(-1)!) open.push(width);
    return open.length - 1;
  });
}

/** Each line of TypeScript or JavaScript as a voice says it; an empty text for a line with nothing to say. The depth is said when it changes. */
export function linesInWords(code: string, lang: ReadLang): string[] {
  const lines = code.split('\n');
  const deep = depths(lines);
  let before = 0;
  return lines.map((line, i) => {
    const said = [...line.matchAll(TOKEN)]
      .map(([token]) => tokenInWords(token, lang))
      .join(' ')
      .replace(/\s+,/g, ',')
      .replace(/,(?:\s*,)+/g, ',')
      .replace(/^[,\s]+|[,\s]+$/g, '');
    if (!said) return '';
    const level = deep[i] === before ? '' : `${WORDS[lang].level(deep[i]!)} `;
    before = deep[i]!;
    return level + said;
  });
}

/** The whole block, ready for the page. `info` is what follows the fence, such as `ts title=x`; `lang` is the document's language. */
export function codeBlockHtml(code: string, info: string | undefined, lang: ReadLang): string {
  const text = visible(code, { code: true }).replace(/\n+$/, '');
  const word = info?.trim().split(/[\s{,]/)[0] ?? '';
  const name = (Object.hasOwn(NAMES, word.toLowerCase()) ? NAMES[word.toLowerCase()] : word.slice(0, 30)) || undefined;
  const label = escapeHtml(WORDS[lang].code(name, text.split('\n').length));
  const listenable = text.split('\n').every((line) => line.length <= LONGEST_LINE);
  const lines = name && WITH_RULES.has(name) && listenable ? ` lang="en" data-lines="${escapeHtml(JSON.stringify(linesInWords(text, lang)))}"` : '';
  return `<figure><figcaption>${label}</figcaption><pre tabindex="0" role="group" aria-label="${label}"><code data-said="${label}."${lines}>${escapeHtml(text, { code: true })}</code></pre></figure>\n`;
}
