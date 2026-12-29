/**
 * Every text of the interactive menu, one object per language, joined from `texts/`: one file per subject, with both
 * languages side by side. Technical values (persona, model, effort, flag and permission mode names) are the same in all
 * of them, so they are not here.
 */
import { matchLang } from './lang.js';
import { accountEn, accountPt } from './texts/account.js';
import { commandErrorsEn, commandErrorsPt } from './texts/command-errors.js';
import { commonEn, commonPt } from './texts/common.js';
import { contextErrorsEn, contextErrorsPt } from './texts/context-errors.js';
import { contextEn, contextPt } from './texts/context.js';
import { helpEn, helpPt } from './texts/help.js';
import { launchEn, launchPt } from './texts/launch.js';
import { logEn, logPt } from './texts/log.js';
import { memoryEn, memoryPt } from './texts/memory.js';
import { menuEn, menuPt } from './texts/menu.js';
import { personasEn, personasPt } from './texts/personas.js';
import { profilesEn, profilesPt } from './texts/profiles.js';
import { readEn, readPt } from './texts/read.js';
import { restartEn, restartPt } from './texts/restart.js';
import { bringEn, bringPt } from './texts/bring.js';
import { secretEn, secretPt } from './texts/secret.js';
import { setupEn, setupPt } from './texts/setup.js';
import { storageEn, storagePt } from './texts/storage.js';
import { teamErrorsEn, teamErrorsPt } from './texts/team-errors.js';
import { teamChangeEn, teamChangePt } from './texts/team-change.js';
import { teamEndEn, teamEndPt } from './texts/team-end.js';
import { teamHelpEn, teamHelpPt } from './texts/team-help.js';
import { teamViewEn, teamViewPt } from './texts/team-view.js';
import { teamEn, teamPt } from './texts/team.js';

const en = {
  ...commonEn,
  ...personasEn,
  ...menuEn,
  ...storageEn,
  ...setupEn,
  ...restartEn,
  ...secretEn,
  ...bringEn,
  ...contextEn,
  ...memoryEn,
  ...teamEn,
  ...teamChangeEn,
  ...teamEndEn,
  ...teamViewEn,
  ...launchEn,
  ...accountEn,
  ...profilesEn,
  ...readEn,
  ...logEn,
  ...commandErrorsEn,
  ...teamErrorsEn,
  ...helpEn,
  ...teamHelpEn,
  ...contextErrorsEn,
};

export type MenuTexts = typeof en;

/** How the notes of the `.env` profile reader are worded (ADR 0018). */
export type EnvProfileTexts = MenuTexts['envProfile'];

export type { AccountSource } from './texts/account.js';

/** How a repository file that rein does not read is worded: a context file's warning, or a team file's error. */
export type RepoFileTexts = MenuTexts['problems']['repoFile'];

const ptBR: MenuTexts = {
  ...commonPt,
  ...personasPt,
  ...menuPt,
  ...storagePt,
  ...setupPt,
  ...restartPt,
  ...secretPt,
  ...bringPt,
  ...contextPt,
  ...memoryPt,
  ...teamPt,
  ...teamChangePt,
  ...teamEndPt,
  ...teamViewPt,
  ...launchPt,
  ...accountPt,
  ...profilesPt,
  ...readPt,
  ...logPt,
  ...commandErrorsPt,
  ...teamErrorsPt,
  ...helpPt,
  ...teamHelpPt,
  ...contextErrorsPt,
};

export const MENU_TEXTS = { en, 'pt-BR': ptBR } satisfies Record<string, MenuTexts>;

/** The texts for a language, as `matchLang` picks it; English when there are none. */
export function textsFor(lang: string): MenuTexts {
  const found = matchLang(lang, Object.keys(MENU_TEXTS)) as keyof typeof MENU_TEXTS | undefined;
  return MENU_TEXTS[found ?? 'en'];
}
