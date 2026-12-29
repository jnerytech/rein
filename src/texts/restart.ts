/** The texts of what the person's terminal asks before a lead opens again (ADR 0033, section 5). */
import { commonEn, commonPt } from './common.js';

export const restartEn = {
  restart: {
    nothing: 'Nothing waits for you. Open the lead again?',
    again: 'Open the lead again? It loads the context files as they are now.',
    open: 'Open it again',
    openHint: 'same conversation',
    goOn: 'Go on as it is',
    leaveClosed: 'Leave it closed',
    changedOutside: 'These instructions changed outside a review. A lead or a member that starts again loads them.',
    changed: (path: string): string => `Changed: ${path}`,
    added: (path: string): string => `New: ${path}`,
    removed: (path: string): string => `Removed: ${path}`,
    unreadable: (path: string): string => `Cannot be read, so no session loads it: ${path}`,
    whole: 'rein kept no copy of what it saw last: this is the whole text now.',
    load: 'Load them: open the lead again',
    notNow: 'Not now',
    held: 'No member restarts while those files wait for your answer.',
    changedMeanwhile: 'A file changed while you read it. Nothing is loaded for now.',
    busy: (names: string, one: boolean): string => `${names} ${one ? 'is busy and keeps' : 'are busy and keep'} the old instructions.`,
    later: 'When the work is done:',
    notClosed: 'The lead did not close in time, so it was not opened again.',
    tryAgain: 'Once it has ended:',
    keys: { ...commonEn.keys, back: 'not now' },
  },
};

export const restartPt: typeof restartEn = {
  restart: {
    nothing: 'Nada espera por você. Abrir o líder de novo?',
    again: 'Abrir o líder de novo? Ele carrega os arquivos de contexto como estão agora.',
    open: 'Abrir de novo',
    openHint: 'mesma conversa',
    goOn: 'Seguir como está',
    leaveClosed: 'Deixar fechado',
    changedOutside: 'Estas instruções mudaram fora de uma revisão. Um líder ou um membro que começa de novo as carrega.',
    changed: (path) => `Alterado: ${path}`,
    added: (path) => `Novo: ${path}`,
    removed: (path) => `Removido: ${path}`,
    unreadable: (path) => `Não pode ser lido, então nenhuma sessão o carrega: ${path}`,
    whole: 'O rein não guardou cópia do que viu por último: este é o texto inteiro agora.',
    load: 'Carregar: abrir o líder de novo',
    notNow: 'Agora não',
    held: 'Nenhum membro reinicia enquanto esses arquivos esperam sua resposta.',
    changedMeanwhile: 'Um arquivo mudou enquanto você lia. Nada é carregado por agora.',
    busy: (names, one) => `${names} ${one ? 'está ocupado e continua' : 'estão ocupados e continuam'} com as instruções antigas.`,
    later: 'Quando o trabalho terminar:',
    notClosed: 'O líder não fechou a tempo, então não foi aberto de novo.',
    tryAgain: 'Depois que ele encerrar:',
    keys: { ...commonPt.keys, back: 'agora não' },
  },
};
