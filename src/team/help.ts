import { MENU_TEXTS, type MenuTexts } from '../menu-texts.js';

/** Help for `rein team`, also embedded in the lead's manual, which only says where to read the advanced part. */
export function teamHelpText(advanced = true, texts: MenuTexts = MENU_TEXTS.en): string {
  const { basic, advanced: more } = texts.teamHelp;
  return advanced ? `${basic}\n\n${more}` : basic;
}
