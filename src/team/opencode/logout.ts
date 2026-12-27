/**
 * `rein opencode logout` (ADR 0021, section 6): deletes what a project keeps of opencode for one provider, the saved
 * login and the members' conversations in `db/<provider>/` and `data/<provider>/`, and with them whatever a member left
 * there. The key stays valid at the provider. rein reads none of it.
 */
import { lstatSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { RefusedError } from '../../errors.js';
import { insideSession } from '../../connection.js';
import { plain } from '../../fs-util.js';
import { MENU_TEXTS } from '../../menu-texts.js';
import type { Ask } from '../../project-connection.js';
import { printOut } from '../../terminal.js';
import { forgetLogin, projectStateDir } from './consent.js';
import { PROVIDER_NAME } from './guards.js';
import { textsFor as opencodeTexts } from './texts.js';

const en = {
  needsPerson: (command: string) => `Only a person removes a login: run \`${command}\` in a terminal outside any session.`,
  inUse: (provider: string, members: string) => `Nothing was removed: ${provider} is in use by ${members}. Remove them (rein team remove <name>) or stop their team, then run this again.`,
  notAFolder: (path: string) => `Nothing was removed: ${path} is not a folder of rein's, but a link or a file. Look at it, delete it by hand and run this again.`,
  noLogin: (provider: string) => `There is no login of ${provider} in this project: nothing was removed.`,
  question: (provider: string) =>
    `Delete what this project keeps of opencode for ${provider}: the saved key and the conversations of its members on ${provider}, removed members included?`,
  needsYes: (command: string) => `Without a terminal nobody can be asked: run \`${command} --yes\`.`,
  declined: 'Nothing was removed.',
  unrecorded: (provider: string) => `No finished login of ${provider} was recorded here.`,
  removed: (provider: string, paths: string) =>
    `Removed:\n${paths}\nAny key saved here and the conversations of this project's members on ${provider} are gone. The key itself still works, since rein cannot revoke it: ` +
    `if someone else may have it, revoke it at ${provider}. Each project keeps its own login.`,
};

const ptBR: typeof en = {
  needsPerson: (command) => `Só uma pessoa remove um login: rode \`${command}\` num terminal fora de qualquer sessão.`,
  inUse: (provider, members) => `Nada foi removido: ${provider} está em uso por ${members}. Remova quem está nessa lista (rein team remove <nome>) ou pare a equipe e rode de novo.`,
  notAFolder: (path) => `Nada foi removido: ${path} não é uma pasta do rein, e sim um link ou um arquivo. Veja o que é, apague à mão e rode de novo.`,
  noLogin: (provider) => `Não há login de ${provider} neste projeto: nada foi removido.`,
  question: (provider) =>
    `Apagar o que este projeto guarda do opencode para ${provider}: a chave salva e as conversas dos membros dele no ${provider}, inclusive as de membros removidos?`,
  needsYes: (command) => `Sem um terminal não há a quem perguntar: rode \`${command} --yes\`.`,
  declined: 'Nada foi removido.',
  unrecorded: (provider) => `Nenhum login concluído de ${provider} estava registrado aqui.`,
  removed: (provider, paths) =>
    `Removido:\n${paths}\nQualquer chave salva aqui e as conversas dos membros deste projeto no ${provider} foram apagadas. A chave em si continua valendo, porque o rein não consegue revogá-la: ` +
    `se outra pessoa pode tê-la, revogue no ${provider}. Cada projeto guarda o próprio login.`,
};

export interface LogoutOptions {
  cwd: string;
  provider: string;
  env: NodeJS.ProcessEnv;
  /** Whether a person is at a terminal. */
  terminal: boolean;
  /** `--yes`: nothing is asked. */
  yes: boolean;
  lang?: string;
  /** Asks a yes or no question; undefined without a terminal. */
  ask?: Ask;
  out?: (line: string) => void;
  /** The open members of this project on `provider` (`openMembersOn`), which the caller gives: the team is not imported here. */
  openMembers: (provider: string) => string[];
}

/** The folders of `provider` that are there. Throws when one, or a folder on the way to it, is not a folder itself. */
function providerFolders(root: string, provider: string, notAFolder: (path: string) => string): string[] {
  const isFolder = (path: string): boolean => {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    // A link would have rein delete what it points at.
    if (stat && !stat.isDirectory()) throw new RefusedError(notAFolder(plain(path)));
    return stat !== undefined;
  };
  if (!isFolder(root)) return [];
  return ['db', 'data'].flatMap((kind) => (isFolder(join(root, kind)) && isFolder(join(root, kind, provider)) ? [join(root, kind, provider)] : []));
}

export function logoutOpencode(options: LogoutOptions): void {
  const { cwd, provider, env, lang, ask } = options;
  const out = options.out ?? printOut;
  const t = lang === 'pt-BR' ? ptBR : en;
  const command = `rein opencode logout ${plain(provider)}`;
  if (insideSession(env)) throw new RefusedError(t.needsPerson(command));
  if (!PROVIDER_NAME.test(provider)) throw new RefusedError(opencodeTexts(lang).badProvider(plain(provider)));
  const refuseOpen = (): void => {
    const open = options.openMembers(provider);
    if (open.length > 0) throw new RefusedError(t.inUse(provider, open.join(', ')));
  };
  const folders = (): string[] => providerFolders(projectStateDir(cwd, env), provider, t.notAFolder);
  refuseOpen();
  if (folders().length === 0) {
    forgetLogin(cwd, provider, env);
    return out(t.noLogin(provider));
  }
  if (!options.yes) {
    if (!ask) throw new RefusedError(t.needsYes(command));
    const words = MENU_TEXTS[lang === 'pt-BR' ? 'pt-BR' : 'en'].connection;
    if (!ask(t.question(provider), words.answerHint, words.yesAnswers)) throw new RefusedError(t.declined);
  }
  // Again: a member may have been added while the question waited.
  refuseOpen();
  const removed = folders();
  for (const folder of removed) rmSync(folder, { recursive: true, force: true });
  const said = t.removed(provider, removed.map((folder) => `  ${plain(folder)}`).join('\n'));
  out(forgetLogin(cwd, provider, env) ? said : `${t.unrecorded(provider)}\n${said}`);
}
