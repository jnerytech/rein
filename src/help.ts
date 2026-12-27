/** The help of rein in a terminal: the basics, one command's part, or everything (ADR 0009). The whole text is the only source of a command's part. */
import { MENU_TEXTS, type MenuTexts } from './menu-texts.js';
import { userPersonaDir } from './personas.js';
import { commandLines } from './text-lines.js';

/** The `rein context` and `rein project` lines of the help, which the lead's manual shares. */
export function contextHelpText(texts: MenuTexts = MENU_TEXTS.en): string {
  return texts.help.context;
}

/** Everything, as `rein help all` shows it. */
const wholeHelp = (texts: MenuTexts): string => texts.help.main(userPersonaDir(), contextHelpText(texts));

/** `rein --help` with no `topic`; `rein help all`, and `rein help <command>` for one with no help of its own. */
export function helpText(texts: MenuTexts = MENU_TEXTS.en, topic?: string): string {
  if (topic === undefined) return texts.help.basic;
  const whole = wholeHelp(texts);
  const part = commandLines(whole, topic);
  return part.length > 0 ? [texts.help.usage, ...part, '', texts.help.rest].join('\n') : whole;
}
