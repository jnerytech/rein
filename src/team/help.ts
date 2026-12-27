import { MENU_TEXTS, type MenuTexts } from '../menu-texts.js';
import { commandLines } from '../text-lines.js';

/** Help for `rein team`, also embedded in the lead's manual, which only says where to read the advanced part. */
export function teamHelpText(advanced = true, texts: MenuTexts = MENU_TEXTS.en): string {
  const { basic, advanced: more } = texts.teamHelp;
  return advanced ? `${basic}\n\n${more}` : basic;
}

/** `rein team <command> --help`: that command's lines of the whole help; all of it for no command, or one with no line there. */
export function teamCommandHelp(command: string | undefined, texts: MenuTexts = MENU_TEXTS.en): string {
  const whole = teamHelpText(true, texts);
  const part = command === undefined ? [] : commandLines(whole, `team ${command}`);
  return part.length > 0 ? [texts.help.usage, ...part, '', texts.teamHelp.rest].join('\n') : whole;
}
