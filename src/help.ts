/** The help of rein in a terminal: the basics, one command's part, or everything (ADR 0009). The whole text is the only source of a command's part. */
import { MENU_TEXTS, type MenuTexts } from './menu-texts.js';
import { userPersonaDir } from './personas.js';

/** The `rein context` and `rein project` lines of the help, which the lead's manual shares. */
export function contextHelpText(texts: MenuTexts = MENU_TEXTS.en): string {
  return texts.help.context;
}

/** Everything, as `rein help all` shows it. */
const wholeHelp = (texts: MenuTexts): string => texts.help.main(userPersonaDir(), contextHelpText(texts));

/** The lines of `command` in the whole help: each of its signatures, with the description under it. */
function partOf(whole: string, command: string): string[] {
  const part: string[] = [];
  let inside = false;
  for (const line of whole.split('\n')) {
    // A signature starts at two spaces, and what belongs to it is further in.
    if (!line.startsWith('   ')) inside = line.startsWith(`  rein ${command} `);
    if (inside) part.push(line);
  }
  return part;
}

/** `rein --help` with no `topic`; `rein help all`, and `rein help <command>` for one with no help of its own. */
export function helpText(texts: MenuTexts = MENU_TEXTS.en, topic?: string): string {
  if (topic === undefined) return texts.help.basic;
  const whole = wholeHelp(texts);
  const part = partOf(whole, topic);
  return part.length > 0 ? [texts.help.usage, ...part, '', texts.help.rest].join('\n') : whole;
}
