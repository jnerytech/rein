/** What every screen shares, in both languages; `menu-texts.ts` joins the subjects (ADR 0009). */
import { AGO_EN, type AgoWords } from '../session-name.js';

/** What is said wherever a window is refused: the subjects that refuse one take both from here. */
export { AUTOCOMPACT_FORMATS } from '../command.js';
/** For a command a message suggests: a folder or a name with a space stays one word where it is pasted. */
export { quotedFolder } from '../command.js';
export const FORMATS_PT = 'tokens a partir de 100k (ex.: 200000, 500k, 1M), auto ou off (deixa com o Claude Code)';

export const commonEn = {
  cancelled: 'Cancelled.',
  inputClosed: 'Cancelled at the end of input (Ctrl+D): nothing was done.',
  yes: 'Yes',
  no: 'No',
  /** The key hints under a list. */
  keys: { navigate: 'to navigate', space: 'Space:', select: 'select', enter: 'Enter:', confirm: 'confirm', back: 'back' },
  ago: AGO_EN as AgoWords,
  /** A language tag that is not a plain one (`pt-BR`, `fr`); `tag` comes already quoted and escaped. */
  invalidLanguage: (tag: string): string => `${tag} is not a language tag rein can use (e.g. en, pt-BR).`,
  /** The "default" choice of a model or effort: the persona's value when it declares one. */
  defaultValue: (persona?: string): string => (persona ? `default (persona: ${persona})` : 'default'),
};

export const commonPt: typeof commonEn = {
  cancelled: 'Cancelado.',
  inputClosed: 'Cancelado no fim da entrada (Ctrl+D): nada foi feito.',
  yes: 'Sim',
  no: 'Não',
  keys: { navigate: 'navegar', space: 'Espaço:', select: 'marcar', enter: 'Enter:', confirm: 'confirmar', back: 'voltar' },
  ago: {
    now: 'agora há pouco',
    minutes: (n) => `há ${n} min`,
    hours: (n) => `há ${n} h`,
    days: (n) => `há ${n} d`,
  },
  invalidLanguage: (tag) => `${tag} não é um código de idioma que o rein possa usar (ex.: en, pt-BR).`,
  defaultValue: (persona) => (persona ? `padrão (persona: ${persona})` : 'padrão'),
};
