/** The memory of a project, in both languages; `menu-texts.ts` joins the subjects (ADR 0009). */

import { commonEn, commonPt } from './common.js';

/** What a review that ran by itself did; `undo` is the review's name when it changed something. */
export interface ReviewFigures {
  added: number;
  changed: number;
  replaced: number;
  /** The facts it replaced, by name. */
  names?: readonly string[];
  discarded: number;
  left: number;
  undo?: string;
  /** What its calls cost at list prices, when claude said. */
  usd?: number;
  uncommitted: boolean;
  /** The user took reviews back, so the line names the switch. */
  switchOff: boolean;
}

/** The names after a count, the first five. */
const namesOf = (names: readonly string[] = []): string => {
  const more = names.length > 5 ? ', …' : '';
  return names.length ? ` (${names.slice(0, 5).join(', ')}${more})` : '';
};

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
      drops: (count: number) => `${count} ${count === 1 ? 'fact waits' : 'facts wait'} for you to say whether ${count === 1 ? 'it stays' : 'they stay'}: run \`rein memory\` in a terminal.`,
      holdsKey: (name: string) => `${name} (holds what looks like a key)`,
      notLoaded: (names: string) => `Not loaded until you accept them: ${names}.`,
      cost: (months: readonly (readonly [month: string, usd: number])[]) => `Cost at list price: ${months.map(([month, usd]) => ['US$', Number(usd).toFixed(2), 'in', month].join(' ')).join(', ')}.`,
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
      from: (name: string, author: string) => `${name}, proposed by ${author}. Source:`,
      empties: (count: number) => `(${count} empty lines)`,
      above: 'A part of it is above. Read it from the start.',
      keep: 'Keep',
      keepHint: 'later sessions load it',
      discard: 'Discard',
      discardHint: 'the proposal is deleted',
      later: 'Decide later',
      laterHint: 'it waits',
      keys: { ...commonEn.keys, back: 'leave the rest for later' },
      keptSince: ({ day, names }: { day: string; names: readonly string[] }) => {
        const commands = names.map((name) => `\n    rein memory undo ${name}`).join('');
        return `On ${day}, ${names.length} ${names.length === 1 ? 'preference was' : 'preferences were'} kept. If that was not you, take ${names.length === 1 ? 'it' : 'them'} back:${commands}`;
      },
      summary: (kept: number, discarded: number, waiting: number) =>
        `Preferences: kept ${kept}, discarded ${discarded}, waiting ${waiting}.${waiting ? ' rein asks about those again in 14 days, or at once with `rein memory`.' : ''}`,
    },
    full: (name: string, folder: string) => `The preference ${name} waits: the accepted ones are at their limit. Delete a file in ${folder} to make room.`,
    none: (accepted: number, folder: string) => `No preference waits. ${accepted} accepted, in ${folder}.`,
    facts: {
      waiting: (count: number) => `${count} ${count === 1 ? 'fact of this project waits' : 'facts of this project wait'} for your yes: run \`rein memory\` in a terminal.`,
      committed: (who: string) => `In git, by ${who}`,
      edited: (who: string) => `In git by ${who}, and changed on this machine since`,
      local: (who: string) => `Not in git: its file says by ${who}`,
      title: (count: number) => `Load ${count} ${count === 1 ? 'fact' : 'facts'} of this project in its sessions?`,
      before: 'No session loads them before your yes on this machine.',
      item: ({ name, changed, from }: { name: string; changed: boolean; from: string }) => `${name}, ${changed ? 'changed since your yes' : 'new'}. ${from}.`,
      hidden: (count: number) => `This file has ${count} ${count === 1 ? 'character that does' : 'characters that do'} not show.`,
      folder: (folder: string) => `Each one is a file in ${folder}`,
      above: (count: number) => (count === 1 ? 'The fact is above. Read it from the start.' : `The ${count} facts are above. Read them from the first.`),
      load: 'Load them',
      tell: 'Load them, and from now on only tell me what changed',
      no: 'Do not load them',
      notNow: 'Decide later',
      again: { title: 'Ask you again before new and changed facts load?', now: 'Now they load without your yes, and rein only names them.', yes: 'Yes, ask me', no: 'No, keep only telling me' },
      keys: { ...commonEn.keys, back: 'decide later' },
      accepted: 'Accepted. Later sessions of this project load them.',
      telling: 'Accepted. From now on a fact that is new or changes loads, and rein names it at the start. `rein memory` turns this off.',
      asking: 'rein asks again before a new or changed fact loads. Those loaded already stay accepted.',
      declined: 'Not accepted: no session loads them, and their files are as they were. rein asks again about one that changes, or with `rein memory`.',
      later: 'Not now: they wait. rein asks again in 14 days, or at once with `rein memory`.',
      loaded: (names: string) => `facts new or changed since your yes, loaded now: ${names}.`,
    },
    /** The questions of what a review left for the person (`rein memory`), and what a start says of them. */
    judge: {
      title: (index: number, total: number) => `Fact ${index} of ${total}: keep it for later sessions of this project?`,
      dropTitle: (index: number, total: number) => `Fact ${index} of ${total}: does it stay? The sessions of this project load it today.`,
      keyTitle: (index: number, total: number) => `Fact ${index} of ${total}: it cannot be kept. Delete it now?`,
      refusedTitle: (index: number, total: number) => `Fact ${index} of ${total}: it cannot be kept. Discard it?`,
      name: (name: string, author: string | undefined) => {
        const by = author ? ` The file says it is by ${author}.` : '';
        return `Name: ${name}.${by}`;
      },
      description: 'Description, as the file says:',
      source: 'Source, as the file says:',
      paths: 'About these paths, as the file says:',
      check: 'Checked by this text of a file, as the file says:',
      replaces: 'It replaces:',
      changes: 'It changes:',
      to: 'to:',
      after: 'The fact after the change:',
      /** Why it is here, one sentence each. */
      why: {
        leftToYou: (what: string) => `The review left it to you: ${what}.`,
        holds: (where: string, what: string) => `${where} holds ${what}`,
        line: (line: number) => `line ${line} of the text`,
        fields: { description: 'the description', source: 'the source', paths: 'the list of paths', check: 'the check' },
        /** What `personalLines` found, said in the language. */
        what: (found: string): string => found,
        old: 'an earlier version of rein did not record why',
        discard: 'The review would discard it.',
        known: (fact: string) => `The review says fact ${fact} already says this.`,
        change: 'The review would change a fact, and only you can allow it.',
        silent: 'The review said nothing about it.',
        said: 'The review wrote:',
        look: 'The curator looked in the code and would discard it. It wrote:',
        drops: 'The curator looked in the code and would take it out. It wrote:',
        unchecked: (file: string) => `rein could not check ${file}.`,
        program: (program: string) => `The file says a member on another program wrote it (${program}).`,
        unfit: 'What the review proposed did not fit, so this would be a new fact.',
        long: (bytes: number, most: number) => `It is too long to be a fact: ${bytes} bytes, and the most is ${most}.`,
        refused: (why: string) => `rein cannot write it as a fact: ${why}.`,
      },
      noModel: 'No model has read this text.',
      unknownModel: 'rein does not know if a model has read it.',
      marked: 'Lines marked >! hold something personal.',
      hidden: (count: number) => (count === 1 ? '1 invisible character was removed.' : `${count} invisible characters were removed.`),
      gitSees: 'Git sees this folder: a personal line you keep can go into your next commit and be published.',
      targetChanged: 'The fact it would change is not as the review saw it, so this would be added as a new fact.',
      /** A part printed above the question, because it did not fit. */
      above: (what: string, lines: number) => `${what} above, ${lines} lines. Read it from the start.`,
      aboveParts: { text: 'The text is', old: 'What it replaces is', change: 'The change is', after: 'The fact after the change is', description: 'The description is', source: 'The source is', paths: 'The list of paths is', check: 'The check is', said: 'What the review wrote is' },
      empties: (count: number) => `(${count} empty lines)`,
      noName: 'a fact',
      holdsKey: (name: string) => `${name} holds what looks like a key, so nothing of it is shown.`,
      revoke: 'If the key is real, revoke it and make a new one: it was written to a file on this disk.',
      keep: 'Keep',
      keepHint: 'later sessions read it; it gives no permission',
      discard: 'Discard',
      discardHint: 'no session loads it',
      staysHint: 'it goes on loading, and no review changes it by itself',
      takeOut: 'Take it out',
      takeOutHint: 'no session loads it; its file goes to archive/',
      delete: 'Delete',
      deleteHint: 'the file is deleted at once',
      later: 'Decide later',
      laterHint: 'it waits',
      keys: { ...commonEn.keys, back: 'leave the rest for later' },
      /** What is said after the questions, and by a start. */
      changed: (name: string) => `Nothing was written for ${name}: its files changed while the question was open.`,
      changedText: 'Your answer was not applied. It stays where it was.',
      runningAtAnswer: 'A memory review is running, so your answers were not applied.',
      runningAtAnswerNext: 'When it ends, in a few minutes, answer again:',
      running: 'A memory review is running, so rein cannot ask now.',
      runningNext: 'When it ends, in a few minutes, run:',
      summary: (kept: number, discarded: number, waiting: number) => `Facts: ${kept} kept, ${discarded} discarded, ${waiting} waiting.`,
      undo: 'To undo what you changed:',
      gone: (folder: string) => `What you kept or discarded does not come back to this list, not even after an undo. Those proposals stay in ${folder} for 90 days.`,
      seeWaiting: 'To see the ones that wait:',
      waiting: (count: number) => `${count} ${count === 1 ? 'fact waits' : 'facts wait'} for your decision: run \`rein memory\` in a terminal.`,
      keptSince: ({ day, count, undo }: { day: string; count: number; undo: readonly string[] }) => {
        const commands = undo.map((id) => `\n    rein memory undo ${id}`).join('');
        return `On ${day}, ${count} ${count === 1 ? 'fact was' : 'facts were'} kept or taken out through \`rein memory\`. If that was not you, undo it:${commands}`;
      },
    },
    /** The line the next start says of the review that ran by itself. */
    reviewed: ({ added, changed, replaced, names, discarded, left, undo, usd, uncommitted, switchOff }: ReviewFigures) => {
      const parts = [
        `${added} ${added === 1 ? 'fact' : 'facts'} added`,
        ...(replaced ? [`${replaced} replaced${namesOf(names)}`] : []),
        ...(changed ? [`${changed} changed`] : []),
        `${discarded} discarded`,
        `${left} left for you`,
      ];
      const held = uncommitted ? '; not committed' : '';
      const cost = usd ? ` (US$ ${usd.toFixed(2)} at list price)` : '';
      const back = undo ? `. Undo: \`rein memory undo ${undo}\`` : '';
      const off = switchOff ? '. Turn it off: `rein memory curate --off`' : '';
      return `memory: ${parts.join(', ')}${held}${cost}${back}${off}`;
    },
    reviewFailed: (why: string) => `memory: the run failed: ${why}`,
    /** Once for a project, at its first start in a terminal. */
    looksAfter: "looks after this project's memory by itself, once a day at most, on a Claude plan of fixed price. Turn it off: `rein memory curate --off`",
    /** In place of a run by itself, where the account may be billed by use. */
    reviewBilled: (count: number) => `${count} ${count === 1 ? 'note of the memory waits' : 'notes of the memory wait'} for a look by rein. Your account may be billed by use, so it does not start by itself. Run it: \`rein memory curate\`. By itself from now on: \`rein memory curate --on\``,
    /** What the questions take for a yes besides `y` and `yes`, and what they show in brackets. */
    answers: { yes: ['y', 'yes'], hint: 'y/n' },
    /** What rein says about the files it writes in a repository (ADR 0026, section 4). */
    install: {
      done: 'installed its memory in this repository, and its files are hidden from git. Undo: `rein memory uninstall`.',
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
      drops: (count) => `${count} ${count === 1 ? 'fato espera' : 'fatos esperam'} você dizer se ${count === 1 ? 'fica' : 'ficam'}: rode \`rein memory\` num terminal.`,
      holdsKey: (name) => `${name} (guarda algo que parece uma chave)`,
      notLoaded: (names) => `Não são carregadas enquanto você não aceitar: ${names}.`,
      cost: (months) => `Custo no preço de tabela: ${months.map(([month, usd]) => ['US$', Number(usd).toFixed(2).replace('.', ','), 'em', month].join(' ')).join('; ')}.`,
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
      from: (name, author) => `${name}, proposta por ${author}. Fonte:`,
      empties: (count) => `(${count} linhas vazias)`,
      above: 'Uma parte está acima. Leia desde o começo.',
      keep: 'Guardar',
      keepHint: 'as próximas sessões a carregam',
      discard: 'Descartar',
      discardHint: 'a proposta é apagada',
      later: 'Decidir depois',
      laterHint: 'ela espera',
      keys: { ...commonPt.keys, back: 'deixar o resto para depois' },
      keptSince: ({ day, names }) => {
        const commands = names.map((name) => `\n    rein memory undo ${name}`).join('');
        return `Em ${day}, ${names.length} ${names.length === 1 ? 'preferência foi guardada' : 'preferências foram guardadas'}. Se não foi você, desfaça:${commands}`;
      },
      summary: (kept, discarded, waiting) =>
        `Preferências: guardadas ${kept}, descartadas ${discarded}, esperando ${waiting}.${waiting ? ' O rein pergunta de novo sobre as que esperam em 14 dias, ou na hora com `rein memory`.' : ''}`,
    },
    full: (name: string, folder: string) => `A preferência ${name} continua esperando: as aceitas chegaram ao limite. Apague um arquivo em ${folder} para abrir espaço.`,
    none: (accepted: number, folder: string) => `Nenhuma preferência espera. ${accepted} aceita(s), em ${folder}.`,
    facts: {
      waiting: (count: number) => `${count} ${count === 1 ? 'fato deste projeto espera' : 'fatos deste projeto esperam'} o seu sim: rode \`rein memory\` num terminal.`,
      committed: (who) => `No git, por ${who}`,
      edited: (who) => `No git, por ${who}, e mudou nesta máquina depois`,
      local: (who) => `Fora do git: o arquivo diz ${who}`,
      title: (count) => `Carregar ${count} ${count === 1 ? 'fato' : 'fatos'} deste projeto nas sessões dele?`,
      before: 'Nenhuma sessão os carrega antes do seu sim nesta máquina.',
      item: ({ name, changed, from }) => `${name}, ${changed ? 'mudou desde o seu sim' : 'novo'}. ${from}.`,
      hidden: (count) => `Este arquivo tem ${count} ${count === 1 ? 'caractere que não aparece' : 'caracteres que não aparecem'}.`,
      folder: (folder) => `Cada um é um arquivo em ${folder}`,
      above: (count) => (count === 1 ? 'O fato está acima. Leia desde o começo.' : `Os ${count} fatos estão acima. Leia desde o primeiro.`),
      load: 'Carregar',
      tell: 'Carregar, e daqui em diante só me avisar do que mudou',
      no: 'Não carregar',
      notNow: 'Decidir depois',
      again: { title: 'Voltar a perguntar antes de carregar fatos novos ou alterados?', now: 'Hoje eles carregam sem o seu sim, e o rein só diz os nomes.', yes: 'Sim, pergunte', no: 'Não, continue só avisando' },
      keys: { ...commonPt.keys, back: 'decidir depois' },
      accepted: 'Aceitos. As próximas sessões deste projeto os carregam.',
      telling: 'Aceitos. Daqui em diante um fato novo ou que mudar carrega, e o rein diz o nome no início. `rein memory` desliga isso.',
      asking: 'O rein volta a perguntar antes de carregar um fato novo ou mudado. Os que já carregaram continuam aceitos.',
      declined: 'Não aceitos: nenhuma sessão os carrega, e os arquivos ficam como estavam. O rein pergunta de novo sobre o que mudar, ou com `rein memory`.',
      later: 'Agora não: eles esperam. O rein pergunta de novo em 14 dias, ou já com `rein memory`.',
      loaded: (names: string) => `fatos novos ou mudados desde o seu sim, carregados agora: ${names}.`,
    },
    judge: {
      title: (index, total) => `Fato ${index} de ${total}: guardar para as próximas sessões deste projeto?`,
      dropTitle: (index, total) => `Fato ${index} de ${total}: ele fica? As sessões deste projeto o carregam hoje.`,
      keyTitle: (index, total) => `Fato ${index} de ${total}: não dá para guardar. Apagar agora?`,
      refusedTitle: (index, total) => `Fato ${index} de ${total}: não dá para guardar. Descartar?`,
      name: (name, author) => {
        const by = author ? ` O arquivo diz que é de ${author}.` : '';
        return `Nome: ${name}.${by}`;
      },
      description: 'Descrição, segundo o arquivo:',
      source: 'Fonte, segundo o arquivo:',
      paths: 'Sobre estes caminhos, segundo o arquivo:',
      check: 'Conferido por este trecho de um arquivo, segundo o arquivo:',
      replaces: 'Ele substitui:',
      changes: 'Ele muda:',
      to: 'para:',
      after: 'O fato depois da mudança:',
      why: {
        leftToYou: (what) => `A revisão deixou para você: ${what}.`,
        holds: (where, what) => `${where} tem ${what}`,
        line: (line) => `a linha ${line} do texto`,
        fields: { description: 'a descrição', source: 'a fonte', paths: 'a lista de caminhos', check: 'a conferência' },
        what: (found) =>
          ({
            'a home folder': 'uma pasta pessoal',
            'the name of your account in a path': 'o nome da sua conta num caminho',
            'an e-mail address': 'um endereço de e-mail',
            'your git e-mail': 'o seu e-mail do git',
            'the name of this machine': 'o nome desta máquina',
            'a private network address': 'um endereço de rede privada',
            'a host name of a private network': 'um nome de host de rede privada',
          })[found] ?? found,
        old: 'uma versão anterior do rein não registrou o motivo',
        discard: 'A revisão descartaria este fato.',
        known: (fact) => `A revisão diz que o fato ${fact} já diz isso.`,
        change: 'A revisão mudaria um fato, e só você pode permitir.',
        silent: 'A revisão não disse nada sobre ele.',
        said: 'A revisão escreveu:',
        look: 'O curador olhou no código e descartaria este fato. Ele escreveu:',
        drops: 'O curador olhou no código e tiraria este fato. Ele escreveu:',
        unchecked: (file) => `O rein não conseguiu conferir ${file}.`,
        program: (program) => `O arquivo diz que um membro em outro programa o escreveu (${program}).`,
        unfit: 'O que a revisão propôs não serviu, então este seria um fato novo.',
        long: (bytes, most) => `É longo demais para ser um fato: ${bytes} bytes, e o máximo é ${most}.`,
        refused: (why) => `O rein não consegue gravá-lo como fato: ${why}.`,
      },
      noModel: 'Nenhum modelo leu este texto.',
      unknownModel: 'O rein não sabe se um modelo o leu.',
      marked: 'As linhas com >! têm algo pessoal.',
      hidden: (count) => (count === 1 ? '1 caractere invisível foi removido.' : `${count} caracteres invisíveis foram removidos.`),
      gitSees: 'O git enxerga esta pasta: a linha pessoal que você guardar pode entrar no próximo commit e ser publicada.',
      targetChanged: 'O fato que ele mudaria não está mais como a revisão o viu, então este entraria como um fato novo.',
      above: (what, lines) => `${what} acima, com ${lines} linhas. Leia desde o começo.`,
      aboveParts: { text: 'O texto está', old: 'O que ele substitui está', change: 'A mudança está', after: 'O fato depois da mudança está', description: 'A descrição está', source: 'A fonte está', paths: 'A lista de caminhos está', check: 'A conferência está', said: 'O que a revisão escreveu está' },
      empties: (count) => `(${count} linhas vazias)`,
      noName: 'um fato',
      holdsKey: (name) => `${name} tem algo que parece uma chave, por isso nada dele aparece.`,
      revoke: 'Se a chave for de verdade, revogue-a e crie outra: ela foi gravada num arquivo deste disco.',
      keep: 'Guardar',
      keepHint: 'as próximas sessões o leem; ele não dá permissão',
      discard: 'Descartar',
      discardHint: 'nenhuma sessão o carrega',
      staysHint: 'ele continua carregando, e nenhuma revisão o muda sozinha',
      takeOut: 'Tirar',
      takeOutHint: 'nenhuma sessão o carrega; o arquivo vai para archive/',
      delete: 'Apagar',
      deleteHint: 'o arquivo é apagado na hora',
      later: 'Decidir depois',
      laterHint: 'ele espera',
      keys: { ...commonPt.keys, back: 'deixar o resto para depois' },
      changed: (name) => `Nada foi gravado sobre ${name}: os arquivos dele mudaram enquanto a pergunta estava aberta.`,
      changedText: 'A sua resposta não foi aplicada. Ele continua onde estava.',
      runningAtAnswer: 'Uma revisão da memória está rodando, então as suas respostas não foram aplicadas.',
      runningAtAnswerNext: 'Quando ela terminar, em alguns minutos, responda de novo:',
      running: 'Uma revisão da memória está rodando, então o rein não pode perguntar agora.',
      runningNext: 'Quando ela terminar, em alguns minutos, rode:',
      summary: (kept, discarded, waiting) => `Fatos: ${kept} guardados, ${discarded} descartados, ${waiting} esperando.`,
      undo: 'Para desfazer o que você mudou:',
      gone: (folder) => `O que você guardou ou descartou não volta a esta lista, nem depois de desfazer. Essas propostas ficam em ${folder} por 90 dias.`,
      seeWaiting: 'Para ver os que esperam:',
      waiting: (count) => `${count} ${count === 1 ? 'fato espera' : 'fatos esperam'} a sua decisão: rode \`rein memory\` num terminal.`,
      keptSince: ({ day, count, undo }) => {
        const commands = undo.map((id) => `\n    rein memory undo ${id}`).join('');
        return `Em ${day}, ${count} ${count === 1 ? 'fato foi guardado ou tirado' : 'fatos foram guardados ou tirados'} pelo \`rein memory\`. Se não foi você, desfaça:${commands}`;
      },
    },
    reviewed: ({ added, changed, replaced, names, discarded, left, undo, usd, uncommitted, switchOff }) => {
      const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
      const parts = [
        counted(added, 'fato adicionado', 'fatos adicionados'),
        ...(replaced ? [`${counted(replaced, 'substituído', 'substituídos')}${namesOf(names)}`] : []),
        ...(changed ? [counted(changed, 'mudado', 'mudados')] : []),
        counted(discarded, 'descartado', 'descartados'),
        counted(left, 'deixado para você', 'deixados para você'),
      ];
      const held = uncommitted ? '; sem commit' : '';
      const cost = usd ? ` (US$ ${usd.toFixed(2).replace('.', ',')} no preço de tabela)` : '';
      const back = undo ? `. Para desfazer: \`rein memory undo ${undo}\`` : '';
      const off = switchOff ? '. Para desligar: `rein memory curate --off`' : '';
      return `memória: ${parts.join(', ')}${held}${cost}${back}${off}`;
    },
    reviewFailed: (why) => `memória: a execução falhou: ${why}`,
    looksAfter: 'cuida sozinho da memória deste projeto, no máximo uma vez por dia, num plano do Claude de preço fixo. Para desligar: `rein memory curate --off`',
    reviewBilled: (count) => `${count} ${count === 1 ? 'nota da memória espera' : 'notas da memória esperam'} o rein olhar. A sua conta pode ser cobrada por uso, então isso não começa sozinho. Para rodar: \`rein memory curate\`. Para rodar sozinho daqui em diante: \`rein memory curate --on\``,
    answers: { yes: ['s', 'sim'], hint: 's/n' },
    install: {
      done: 'instalou a memória dele neste repositório, e os arquivos ficam escondidos do git. Para desfazer: `rein memory uninstall`.',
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
