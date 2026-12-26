import { MENU_TEXTS, type MenuTexts } from './menu-texts.js';
import { userPersonaDir } from './personas.js';

/** The `rein context` and `rein project` lines of the help, which the lead's manual shares. */
export function contextHelpText(texts: MenuTexts = MENU_TEXTS.en): string {
  return texts.help.context;
}

/** rein's main help. */
export function helpText(texts: MenuTexts = MENU_TEXTS.en): string {
  return texts.help.main(userPersonaDir(), contextHelpText(texts));
}
