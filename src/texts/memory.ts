/** The memory of a project, in both languages; `menu-texts.ts` joins the subjects (ADR 0009). */

import { commonEn, commonPt } from './common.js';

/** What a review that ran by itself did; `undo` is the review's name when it changed something. */
export interface ReviewFigures {
  added: number;
  changed: number;
  replaced: number;
  discarded: number;
  left: number;
  undo?: string;
  uncommitted: boolean;
  /** The user took reviews back, so the line names the switch. */
  switchOff: boolean;
}

export const memoryEn = {
  /** What a person is told and asked about the memory (ADR 0026, section 2), `rein: ` first. */
  memory: {
    /** What `rein memory status` prints. */
    status: {
      none: (folder: string) => `No note with a subject in ${folder}.`,
      count: (notes: number, folder: string, toCheck: number, unchecked: number) => `${notes} ${notes === 1 ? 'note' : 'notes'} with a subject in ${folder}: ${toCheck} to check, ${unchecked} with no check.`,
      line: (name: string, source: string, why: string) => `- ${name} (source: ${source}): ${why}`,
      unsourced: 'written before reviews',
      why: {
        unchecked: 'rein could not check it',
        notFound: (file: string) => `its check does not find the text in ${file} as committed`,
        changed: 'a commit changed its paths since it was written',
        older: (days: number) => `older than ${days} days`,
      },
      candidates: (candidates: number, left: number) => `${candidates} ${candidates === 1 ? 'candidate' : 'candidates'} in the inbox, ${left} left for you.`,
      holdsKey: (name: string) => `${name} (holds what looks like a key)`,
      notLoaded: (names: string) => `Not loaded until you accept them: ${names}.`,
      reviews: (reviews: number, known: number, undone: number) => `Reviews: ${reviews}; already known: ${known}; undone: ${undone}.`,
      outside: (count: number, folder: string) =>
        `${count} ${count === 1 ? 'fact' : 'facts'} left outside the repository, in ${folder}, ${count === 1 ? 'does not load' : 'do not load'} here. rein project store repo, in a terminal, moves what can go: a fact with a key never does. rein project store external reads ${count === 1 ? 'it where it is' : 'them where they are'}.`,
    },
    native: (count: number, folder: string) =>
      `Claude Code's memory is off in rein's sessions. Its ${count} ${count === 1 ? 'note' : 'notes'} in ${folder} ${count === 1 ? 'is' : 'are'} no longer read, and the rules and permissions in them no longer apply here.`,
    waiting: (count: number) => `${count} ${count === 1 ? 'preference waits' : 'preferences wait'} for your yes: run \`rein memory\` in a terminal.`,
    /** The screen of one preference that waits. */
    preference: {
      title: (index: number, total: number) => `Preference ${index} of ${total}: keep it for later sessions of this project?`,
      replaces: 'It replaces:',
      from: (name: string, author: string, source: string) => `${name}, proposed by ${author}. Source: ${source}`,
      keep: 'Keep',
      keepHint: 'later sessions load it',
      discard: 'Discard',
      discardHint: 'the proposal is deleted',
      later: 'Decide later',
      laterHint: 'it waits',
      keys: { ...commonEn.keys, back: 'leave the rest for later' },
      summary: (kept: number, discarded: number, waiting: number) =>
        `Preferences: kept ${kept}, discarded ${discarded}, waiting ${waiting}.${waiting ? ' rein asks about those again in 14 days, or at once with `rein memory`.' : ''}`,
    },
    full: (name: string, folder: string) => `The preference ${name} waits: the accepted ones are at their limit. Delete a file in ${folder} to make room.`,
    none: (accepted: number, folder: string) => `No preference waits. ${accepted} accepted, in ${folder}.`,
    facts: {
      waiting: (count: number) => `${count} ${count === 1 ? 'fact of this project waits' : 'facts of this project wait'} for your yes: run \`rein memory\` in a terminal.`,
      line: ({ name, about, from, changed }: { name: string; about: string; from: string; changed: boolean }) => `  ${name}${changed ? ' (changed)' : ''}: ${about} [${from}]`,
      committed: (who: string) => `committed by ${who}`,
      edited: (who: string) => `changed on this machine since ${who} committed it`,
      local: (who: string) => `not from git; the file says by ${who}`,
      question: (lines: readonly string[], folder: string) =>
        [
          `rein: no session loads these facts of this project before your yes on this machine. Each is a file in ${folder}:`,
          ...lines,
          'Load them? y loads them; t loads them, and from now on what is new or changes too, only telling you; n does not. Enter or Esc leaves them waiting.',
        ].join('\n'),
      accepted: 'Accepted. Later sessions of this project load them.',
      telling: 'Accepted. From now on a fact that is new or changes loads, and rein names it at the start. `rein memory` turns this off.',
      stopTelling: 'rein: in this project, new and changed facts load without your yes, and rein only names them. Ask you about them again?',
      asking: 'rein asks again before a new or changed fact loads. Those loaded already stay accepted.',
      declined: 'Not accepted: no session loads them, and their files are as they were. rein asks again about one that changes, or with `rein memory`.',
      later: 'Not now: they wait. rein asks again in 14 days, or at once with `rein memory`.',
      loaded: (names: string) => `facts new or changed since your yes, loaded now: ${names}.`,
    },
    /** The line the next start says of the review that ran by itself. */
    reviewed: ({ added, changed, replaced, discarded, left, undo, uncommitted, switchOff }: ReviewFigures) => {
      const parts = [
        `${added} ${added === 1 ? 'fact' : 'facts'} added`,
        ...(replaced ? [`${replaced} replaced`] : []),
        ...(changed ? [`${changed} changed`] : []),
        `${discarded} discarded`,
        `${left} left for you`,
      ];
      const held = uncommitted ? '; not committed' : '';
      const back = undo ? `. Undo: \`rein memory undo ${undo}\`` : '';
      const off = switchOff ? '. Turn it off: `rein memory review --off`' : '';
      return `memory review: ${parts.join(', ')}${held}${back}${off}`;
    },
    reviewFailed: (why: string) => `memory review failed: ${why}`,
    /** What the questions take for a yes besides `y` and `yes`, and what they show in brackets. */
    answers: { yes: ['y', 'yes'], hint: 'y/n', factsHint: 'y/t/n' },
    /** What rein says about the files it writes in a repository (ADR 0026, section 4). */
    install: {
      done: (hidden: boolean) => `installed its memory in this repository, ${hidden ? 'and its files are hidden from git' : 'not committed'}. Undo: \`rein memory uninstall\`.`,
      left: (files: string) => `left these as they are, so its memory in this repository is not complete: ${files}. Once they are right, run \`rein memory install\`.`,
      why: { changed: 'not a version rein wrote', link: 'a link', unreadable: 'rein cannot read it', tracked: 'git tracks it', failed: 'rein could not write it' },
      failed: (problem: string) => `could not install its memory in this repository: ${problem}. The start goes on.`,
    },
    /** A script of the repository that this machine does not know (ADR 0026, section 5). */
    script: {
      unknown: (path: string) => `${path} is not a script rein wrote, and it runs at each start of a session here.`,
      question: (path: string) => `rein: ${path} is not a script rein wrote, and it runs at each start of a session here. Read it first. Go on? y goes on, and rein does not ask about this text again; n or Enter starts nothing.`,
      older: (path: string) => `${path} is an older version of rein's script. \`rein memory install\` writes today's, for you to commit.`,
      stopped: 'Nothing was started. Read the script and see who changed it, then start again.',
    },
  },
};

export const memoryPt: typeof memoryEn = {
  memory: {
    status: {
      none: (folder) => `Nenhuma nota com assunto em ${folder}.`,
      count: (notes, folder, toCheck, unchecked) => `${notes} ${notes === 1 ? 'nota' : 'notas'} com assunto em ${folder}: ${toCheck} a conferir, ${unchecked} sem checagem.`,
      line: (name, source, why) => `- ${name} (fonte: ${source}): ${why}`,
      unsourced: 'escrita antes das revisões',
      why: {
        unchecked: 'o rein não conseguiu conferir',
        notFound: (file) => `a checagem não acha o texto em ${file} como está no commit`,
        changed: 'um commit mudou os caminhos dela depois que foi escrita',
        older: (days) => `tem mais de ${days} dias`,
      },
      candidates: (candidates, left) => `${candidates} ${candidates === 1 ? 'candidata' : 'candidatas'} na caixa de entrada, ${left} para você.`,
      holdsKey: (name) => `${name} (guarda algo que parece uma chave)`,
      notLoaded: (names) => `Não são carregadas enquanto você não aceitar: ${names}.`,
      reviews: (reviews, known, undone) => `Revisões: ${reviews}; já conhecidas: ${known}; desfeitas: ${undone}.`,
      outside: (count, folder) => {
        const [left, load, where] = count === 1 ? ['1 fato ficou', 'é carregado', 'onde está'] : [`${count} fatos ficaram`, 'são carregados', 'onde estão'];
        return `${left} fora do repositório, em ${folder}, e não ${load} aqui. rein project store repo, num terminal, move o que pode ir: um fato com uma chave nunca vai. rein project store external lê ${where}.`;
      },
    },
    native: (count: number, folder: string) => {
      const notes = count === 1 ? 'A nota' : `As ${count} notas`;
      return `A memória do Claude Code fica desligada nas sessões do rein. ${notes} em ${folder} não ${count === 1 ? 'é mais lida' : 'são mais lidas'}, e as regras e permissões ${count === 1 ? 'dela' : 'delas'} não valem mais aqui.`;
    },
    waiting: (count: number) => `${count} ${count === 1 ? 'preferência espera' : 'preferências esperam'} o seu sim: rode \`rein memory\` num terminal.`,
    preference: {
      title: (index, total) => `Preferência ${index} de ${total}: guardar para as próximas sessões deste projeto?`,
      replaces: 'Ela substitui:',
      from: (name, author, source) => `${name}, proposta por ${author}. Fonte: ${source}`,
      keep: 'Guardar',
      keepHint: 'as próximas sessões a carregam',
      discard: 'Descartar',
      discardHint: 'a proposta é apagada',
      later: 'Decidir depois',
      laterHint: 'ela espera',
      keys: { ...commonPt.keys, back: 'deixar o resto para depois' },
      summary: (kept, discarded, waiting) =>
        `Preferências: guardadas ${kept}, descartadas ${discarded}, esperando ${waiting}.${waiting ? ' O rein pergunta de novo sobre as que esperam em 14 dias, ou na hora com `rein memory`.' : ''}`,
    },
    full: (name: string, folder: string) => `A preferência ${name} continua esperando: as aceitas chegaram ao limite. Apague um arquivo em ${folder} para abrir espaço.`,
    none: (accepted: number, folder: string) => `Nenhuma preferência espera. ${accepted} aceita(s), em ${folder}.`,
    facts: {
      waiting: (count: number) => `${count} ${count === 1 ? 'fato deste projeto espera' : 'fatos deste projeto esperam'} o seu sim: rode \`rein memory\` num terminal.`,
      line: ({ name, about, from, changed }: { name: string; about: string; from: string; changed: boolean }) => `  ${name}${changed ? ' (mudou)' : ''}: ${about} [${from}]`,
      committed: (who: string) => `commit de ${who}`,
      edited: (who: string) => `mudado nesta máquina depois do commit de ${who}`,
      local: (who: string) => `não veio do git; o arquivo diz que é de ${who}`,
      question: (lines: readonly string[], folder: string) =>
        [
          `rein: nenhuma sessão carrega estes fatos do projeto antes do seu sim nesta máquina. Cada um é um arquivo em ${folder}:`,
          ...lines,
          'Carregar? s carrega; t carrega, e daqui em diante também o que for novo ou mudar, só avisando; n não carrega. Enter ou Esc os deixa esperando.',
        ].join('\n'),
      accepted: 'Aceitos. As próximas sessões deste projeto os carregam.',
      telling: 'Aceitos. Daqui em diante um fato novo ou que mudar carrega, e o rein diz o nome no início. `rein memory` desliga isso.',
      stopTelling: 'rein: neste projeto, fatos novos ou mudados carregam sem o seu sim, e o rein só diz os nomes. Voltar a perguntar antes?',
      asking: 'O rein volta a perguntar antes de carregar um fato novo ou mudado. Os que já carregaram continuam aceitos.',
      declined: 'Não aceitos: nenhuma sessão os carrega, e os arquivos ficam como estavam. O rein pergunta de novo sobre o que mudar, ou com `rein memory`.',
      later: 'Agora não: eles esperam. O rein pergunta de novo em 14 dias, ou já com `rein memory`.',
      loaded: (names: string) => `fatos novos ou mudados desde o seu sim, carregados agora: ${names}.`,
    },
    reviewed: ({ added, changed, replaced, discarded, left, undo, uncommitted, switchOff }) => {
      const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
      const parts = [
        counted(added, 'fato adicionado', 'fatos adicionados'),
        ...(replaced ? [counted(replaced, 'substituído', 'substituídos')] : []),
        ...(changed ? [counted(changed, 'mudado', 'mudados')] : []),
        counted(discarded, 'descartado', 'descartados'),
        counted(left, 'deixado para você', 'deixados para você'),
      ];
      const held = uncommitted ? '; sem commit' : '';
      const back = undo ? `. Para desfazer: \`rein memory undo ${undo}\`` : '';
      const off = switchOff ? '. Para desligar: `rein memory review --off`' : '';
      return `revisão da memória: ${parts.join(', ')}${held}${back}${off}`;
    },
    reviewFailed: (why) => `a revisão da memória falhou: ${why}`,
    answers: { yes: ['s', 'sim'], hint: 's/n', factsHint: 's/t/n' },
    install: {
      done: (hidden: boolean) => `instalou a memória dele neste repositório, ${hidden ? 'e os arquivos ficam escondidos do git' : 'sem commit'}. Para desfazer: \`rein memory uninstall\`.`,
      left: (files: string) => `deixou estes como estavam, então a memória dele neste repositório não está completa: ${files}. Quando estiverem certos, rode \`rein memory install\`.`,
      why: { changed: 'não é uma versão que o rein escreveu', link: 'é um link', unreadable: 'o rein não consegue ler', tracked: 'o git o rastreia', failed: 'o rein não conseguiu escrever' },
      failed: (problem: string) => `não conseguiu instalar a memória dele neste repositório: ${problem}. O início continua.`,
    },
    script: {
      unknown: (path: string) => `${path} não é um script que o rein escreveu, e roda a cada início de sessão aqui.`,
      question: (path: string) => `rein: ${path} não é um script que o rein escreveu, e roda a cada início de sessão aqui. Leia antes. Continuar? s continua, e o rein não pergunta de novo sobre este texto; n ou Enter não inicia nada.`,
      older: (path) => `${path} é uma versão antiga do script do rein. \`rein memory install\` grava a de hoje, para você fazer o commit.`,
      stopped: 'Nada foi iniciado. Leia o script e veja quem o mudou, e então inicie de novo.',
    },
  },
};
