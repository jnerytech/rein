/** Context files and their guided session, review, offer and reading copies, and the guard, in both languages; `menu-texts.ts` joins the subjects (ADR 0009). */

import { commonEn, commonPt } from './common.js';

export const contextEn = {
  /** The guided session that writes this project's instructions for a persona. */
  context: {
    message: "Whose project instructions?",
    allHint: 'every persona of this project',
    has: (lines: number): string => `has ${lines} line${lines === 1 ? '' : 's'} of project instructions`,
  },
  /** What `rein context status` prints. */
  contextStatus: {
    project: 'Project:',
    root: 'Root:   ',
    skipped: (why: string): string => `skipped: ${why}`,
    noFiles: '(no files)',
    composed: 'Composed context per persona:',
    anyOther: 'any other persona',
    lines: (lines: number): string => `${lines} line${lines === 1 ? '' : 's'}`,
    over: (max: number): string => `(over ${max}: consider trimming it)`,
  },
  contextEdit: {
    finished: 'rein: press Enter when you have saved the file and closed the editor.',
  },
  /** What the commands that write or move a context file say (spec output-texts, step D). */
  contextSay: {
    alsoPrivate: (path: string): string => `You also have a private file for this project, ${path}: edit it with --project.`,
    editing: (path: string): string => `Editing ${path}`,
    removed: (path: string): string => `Nothing written, so ${path} was removed.`,
    moved: (from: string, to: string): string => `Moved ${from} to ${to}.`,
    replaced: (from: string, to: string): string => `Moved ${from} to ${to}, replacing the file there.`,
    shared: 'The repository shares it now: review it before you commit.',
    declined: (root: string): string => `A team's lead will not offer to set up ${root}.`,
    takeBack: 'To take it back:',
    offersAgain: (root: string): string => `A team's lead offers to set up ${root} again, while it has no project context.`,
    notDeclined: (root: string): string => `The setup of ${root} was not declined; nothing changed.`,
    linked: (root: string, key: string): string => `${root} now uses the private context of ${key}.`,
    layers: { repo: 'Instructions of the repository', project: 'Your instructions for this project', global: 'Your instructions for every project' },
    exists: 'already there',
    staysHere: 'git ignores .rein/, so this stays on this machine until you have git track it.',
    notRecorded: (why: string): string => `Could not record this project: ${why}`,
    repoAdds: (file: string, lines: string, persona: string | undefined): string => {
      const sessions = persona === undefined ? 'every session' : `every ${persona} session`;
      return `The repository adds project context ${file} (${lines}). It applies to ${sessions} here. Review it before you continue.`;
    },
    looksMoved: (path: string): string => `This looks like the project formerly at ${path}.`,
    keepContext: 'To keep its context:',
    nothingChanged: 'Nothing changed.',
    reviewPending: 'A review of an earlier session is pending.',
    reviewFirst: 'Run this first. Nothing changed.',
  },
  /** What `rein persona new` says before its session, and the refusal of a name rein's personas have. */
  personaSay: {
    places: { repo: 'Personas of this project, in the repository', project: 'Your personas for this project', global: 'Your personas for every project' },
    staysHere: 'git ignores .rein/, so this persona stays on this machine until you have git track it.',
    builtIn: (name: string): string => `"${name}" is a persona of rein.`,
    adds: 'A file with its name adds to it. For a new persona, use another name.',
    write: 'To write that file:',
  },
  contextReview: {
    /** Which file of how many, and what the session did to it. */
    title: (index: number, total: number, state: 'new' | 'changed' | 'removed', outside: boolean, path: string): string =>
      `File ${index} of ${total}, ${state}${outside ? ', outside the list' : ''}: ${path}`,
    total: (lines: number, limit: number | undefined): string => {
      const over = limit === undefined ? '' : ` (over ${limit}: consider trimming it)`;
      return `The file now has ${lines} line${lines === 1 ? '' : 's'}${over}.`;
    },
    unusable: (path: string, why: string): string => `${path} cannot be read as context (${why}). The previous text is restored.`,
    refused: (lines: string, chars: string): string => `Not accepted, so rein undoes it: a character you cannot see (${chars}), ${lines}.`,
    lines: (numbers: readonly number[]): string => `${numbers.length === 1 ? 'line' : 'lines'} ${numbers.join(', ')}`,
    look: 'Look at these before you decide:',
    /** One row for each kind that the text has. */
    kinds: {
      shell: 'may run or chain commands',
      unclosed: 'a backtick that does not close',
      word: 'tells the agent to do something',
      url: 'has a web address',
      angle: 'has < or >',
      letter: 'a letter that may pass for another',
      hidden: 'a character you cannot see, from before',
      code: 'commands or code in backticks',
    },
    question: {
      new: { title: 'Keep this new file, or remove it?', yes: 'Keep it', yesHint: 'later sessions read it', no: 'Remove it', noHint: 'the file is deleted', keys: { ...commonEn.keys, back: 'remove it' } },
      changed: { title: 'Keep the change, or go back to how the file was?', yes: 'Keep the change', yesHint: 'later sessions read it', no: 'Go back', noHint: 'the file returns to how it was', keys: { ...commonEn.keys, back: 'go back' } },
      removed: { title: 'Leave the file removed, or bring it back?', yes: 'Leave it removed', yesHint: 'no session reads it', no: 'Bring it back', noHint: 'the file returns as it was', keys: { ...commonEn.keys, back: 'bring it back' } },
    },
    summary: ({ kept, leftRemoved, restored, removed, stuck }: { kept: number; leftRemoved: number; restored: number; removed: number; stuck: number }): string => {
      const parts = [`${kept} kept`, ...(leftRemoved ? [`${leftRemoved} left removed`] : []), ...(restored ? [`${restored} put back`] : []), ...(removed ? [`${removed} removed`] : []), ...(stuck ? [`${stuck} rein could not put back`] : [])];
      return `Review done: ${parts.join(', ')}.`;
    },
    outcome: { kept: 'kept', leftRemoved: 'left removed', restored: 'put back', removed: 'removed', stuck: 'not put back' },
    changedWhileReading: 'The file changed while you were reading it. Here it is again.',
    changedAgain: 'The file kept changing, so the previous text is restored.',
    cannotRestore: (path: string, why: string): string => `rein could not restore ${path} (${why}). Check it by hand.`,
    cannotRestoreBig: (path: string): string => `${path} changed and is too big for rein to keep a copy. Check it by hand.`,
    originalKept: (path: string, copy: string): string => `The original of ${path} is in ${copy}.`,
    originalLost: (path: string): string => `rein has no good copy of the original of ${path} left: look for it in git, or in your editor.`,
    stillOpen: 'The review stays open. When the reason is solved, run rein context review: it asks again about each file that changed, and can put these back.',
    truncated: (max: number): string => `The context and persona folders hold more than ${max} files, so rein did not check them all.`,
    gitChanged: (n: number): string => `The session also changed ${n} other file${n === 1 ? '' : 's'} in this repository (git status). rein does not undo them: check them.`,
    gitMore: (n: number): string => `  ... and ${n} more.`,
    gitUnlisted: 'rein could not list what else the session changed in this repository, since git status failed: check it yourself.',
    changedMark: ' (changed)',
    personaFields: (fields: string): string => `rein reads this persona as: ${fields}.`,
    workspaceToMain: 'The workspace changed from worktree to main: this persona now works in your own checkout, not in a worktree of its own.',
    personaInvalid: (problem: string): string => `Error: ${problem}. rein does not use this field. Undo is the default.`,
    askBeforeTitle: 'This persona asks you before:',
    askBeforeNote: 'It does everything else without asking: whatever is not in this list.',
    askBeforeMissing: (heading: string): string => `Warning: this file has no "${heading}" list, so it does not say what it asks you first.`,
    nothingChanged: 'The session changed no context file.',
    pendingNote: 'A review was not finished. The copy kept on disk is a base the session may have changed: compare with git where you can.',
    pendingRefused: 'A review of an earlier session is pending and there is no terminal to ask. Run rein context review in a terminal. Nothing changed.',
    pendingLeft: 'There is no terminal to ask, so the review stays pending. Run rein context review.',
    nothingPending: 'No review is pending.',
    announce: {
      baseline: (files: string): string => `rein: context files taken as they are now: ${files}. rein tells you when one changes outside rein; rein context status shows them.`,
      changed: (files: string): string => `rein: the context of ${files} changed outside rein. rein context status shows what is there.`,
      notReviewed: (files: string): string => `rein: context not reviewed in rein: ${files}. rein context status shows what is there.`,
      personas: (files: string): string => `rein: project personas new or changed outside rein: ${files}.`,
    },
  },
  contextOffer: {
    about: 'rein: context is what every session is told about this project: what it is, how to build and test it, its rules. Yes opens a session that writes it with you, and you review it.',
    setup: 'This project has no context yet. Set it up now?',
    git: 'Should git track .rein/, so the team shares the context and the ADRs? Until you say yes, rein keeps them on this machine only.',
    gitDone: 'rein: git tracks .rein/ from now on.',
    gitRefused: (why: string): string => `rein: .rein/ was left as it was: ${why}`,
    declined: 'rein: not now. From now on, teams start in this folder without this question. Take it back with: rein context decline --undo',
    nothingKept: 'rein: nothing was kept, so rein will not ask again here. Take it back with: rein context decline --undo',
    otherFolder: (run: string, cwd: string): string => `Team ${run} belongs to ${cwd}: run rein team resume --context there. Nothing changed.`,
    needsTerminal: 'rein team resume --context needs a terminal of yours, outside any Claude Code session, to ask what to keep.',
    withPrint: '--context does not go with --print-cmd: the session writes files, and --print-cmd writes nothing.',
    keptDown: (names: string, run: string): string => `rein: context kept for ${names}. Resuming team ${run} with it.`,
    keptNothing: (run: string): string => `rein: no context was kept. Resuming team ${run} as it was.`,
    restart: 'Restart the idle members now so they take it?',
    busy: (member: string): string => `rein: ${member} is busy; run rein team refresh ${member} when it is idle.`,
    notTried: (members: string): string => `rein: not restarted: ${members}. Run rein team refresh for them once the host works.`,
    leadOpen: 'rein: the lead takes the new context when you type /restart in it.',
    sessionEnded: 'rein: the context session did not end well, so the team was not started.',
  },
  promptCopy: {
    /** After a session that made copies: what a copy is, and is not. */
    note: 'rein: a copy is a translation a model made so you can read the English text. It does not prove what is sent: the English file is what a model reads.',
    stamped: (path: string): string => `rein: copy saved at ${path}.`,
    refused: (path: string, chars: string): string => `rein: the copy at ${path} has a character you cannot see (${chars}), so rein deleted it.`,
    dropped: (path: string): string => `rein: you undid the English file, so rein deleted its copy at ${path}.`,
    pending: (path: string): string => `rein: the review of the English file is still pending, so rein did not keep the copy at ${path}. Run rein context review, then ask for the copy again.`,
    unusable: (path: string): string => `rein: what is at ${path} is not a plain file, so rein did not use it as a copy and removed it if it could.`,
    noSource: (path: string): string => `rein: the English file of the copy at ${path} is not there, so rein deleted the copy.`,
    outOfDate: (lang: string): string => `(${lang} copy out of date)`,
    unmarked: (lang: string): string => `(${lang} copy not made by rein)`,
    usage: 'Usage: rein persona copy <persona>... [--lang <lang>] [--mode <mode>|--safe]',
    english: 'The personas are in English, so there is nothing to copy. Name another language with --lang, e.g. --lang pt-BR.',
    notBuiltIn: (name: string): string => `${name} is not a built-in persona. A persona of your own or of the project is yours to translate where it is.`,
  },
  contextNew: {
    hooksOff: (file: string): string => `rein: ${file} turns hooks off or allows only managed ones, so the guard that keeps this session to its own file may not run. Read each question before you answer yes, and the review after the session shows what changed.`,
    yolo: 'rein: in yolo mode nothing asks before a write: redirections, cp, sed -i and the like run inside the project, and only the review after the session looks at the context and persona files.',
    auto: 'rein: in auto mode a classifier decides what runs: a redirection or a file command inside the project may pass without a question, and only the files of the context and the personas are covered by the review after the session.',
    remoteControl: 'rein: Remote Control is off in this session, so it is not offered to another device.',
    acceptEdits: 'rein: in acceptEdits mode, redirections and cp, sed -i, rm and touch inside the project pass without asking, and only the files of the context and the personas are covered by the review after the session.',
    versionDiffers: (installed: string, measured: string): string => `rein: the guard that keeps this session to its own files was tested with Claude Code ${measured}, and you have ${installed}: read each question before you answer yes.`,
    broadAllow: (file: string, rules: string): string => `rein: ${file} allows ${rules} without asking, so this session will not ask for what those rules cover. rein's own deny rules still hold; the review after the session shows what changed.`,
  },
  /** The Claude Code that the guard of a lead or of a guided session needs on Windows (ADR 0004). */
  guard: {
    versionOld: (installed: string, required: string): string =>
      `Claude Code ${installed} is too old for this on Windows: the guard that keeps the session from editing your files needs ${required} or later. Run claude update (for an npm install: npm install -g @anthropic-ai/claude-code@latest), then run the command again.`,
    versionUnread: (required: string): string => `rein: the version of Claude Code could not be read. On Windows the guard of this session needs ${required} or later; with an older one, it does not hold edits back.`,
  },
};

export const contextPt: typeof contextEn = {
  context: {
    message: 'Instruções do projeto de qual persona?',
    allHint: 'todas as personas deste projeto',
    has: (lines) => `tem ${lines} ${lines === 1 ? 'linha' : 'linhas'} de instruções do projeto`,
  },
  contextStatus: {
    project: 'Projeto:',
    root: 'Raiz:   ',
    skipped: (why) => `ignorado: ${why}`,
    noFiles: '(nenhum arquivo)',
    composed: 'Contexto composto por persona:',
    anyOther: 'demais personas',
    lines: (lines) => `${lines} ${lines === 1 ? 'linha' : 'linhas'}`,
    over: (max) => `(acima de ${max}: considere enxugar)`,
  },
  contextEdit: {
    finished: 'rein: aperte Enter quando tiver salvado o arquivo e fechado o editor.',
  },
  contextSay: {
    alsoPrivate: (path) => `Há também um arquivo privado deste projeto, ${path}: edite com --project.`,
    editing: (path) => `Editando ${path}`,
    removed: (path) => `Nada foi escrito, então ${path} foi apagado.`,
    moved: (from, to) => `${from} foi movido para ${to}.`,
    replaced: (from, to) => `${from} foi movido para ${to}, no lugar do arquivo que estava lá.`,
    shared: 'O repositório passa a compartilhar o arquivo: revise antes de commitar.',
    declined: (root) => `A líder de uma equipe não vai mais oferecer a configuração de ${root}.`,
    takeBack: 'Para voltar atrás:',
    offersAgain: (root) => `A líder de uma equipe volta a oferecer a configuração de ${root}, enquanto o projeto não tiver contexto.`,
    notDeclined: (root) => `A configuração de ${root} não tinha sido recusada; nada mudou.`,
    linked: (root, key) => `${root} passa a usar o contexto privado de ${key}.`,
    layers: { repo: 'Instruções do repositório', project: 'Suas instruções para este projeto', global: 'Suas instruções para todo projeto' },
    exists: 'já existe',
    staysHere: 'o git ignora o .rein/, então isto fica só nesta máquina até o git passar a versionar a pasta.',
    notRecorded: (why) => `Não foi possível registrar este projeto: ${why}`,
    repoAdds: (file, lines, persona) => {
      const sessions = persona === undefined ? 'toda sessão' : `toda sessão de ${persona}`;
      return `O repositório acrescenta o contexto de projeto ${file} (${lines}). Ele vale para ${sessions} aqui. Revise antes de continuar.`;
    },
    looksMoved: (path) => `Este parece ser o projeto que ficava em ${path}.`,
    keepContext: 'Para manter o contexto dele:',
    nothingChanged: 'Nada mudou.',
    reviewPending: 'A revisão de uma sessão anterior está pendente.',
    reviewFirst: 'Rode isto antes. Nada mudou.',
  },
  personaSay: {
    places: { repo: 'Personas deste projeto, no repositório', project: 'Suas personas deste projeto', global: 'Suas personas de todo projeto' },
    staysHere: 'o git ignora o .rein/, então esta persona fica só nesta máquina até o git passar a versionar a pasta.',
    builtIn: (name) => `"${name}" é uma persona do rein.`,
    adds: 'Um arquivo com o nome dela acrescenta a ela. Para uma persona nova, use outro nome.',
    write: 'Para escrever esse arquivo:',
  },
  contextReview: {
    title: (index: number, total: number, state: 'new' | 'changed' | 'removed', outside: boolean, path: string): string => {
      const what = { new: 'novo', changed: 'alterado', removed: 'removido' }[state];
      return `Arquivo ${index} de ${total}, ${what}${outside ? ', fora da lista' : ''}: ${path}`;
    },
    total: (lines: number, limit: number | undefined): string => {
      const over = limit === undefined ? '' : ` (mais de ${limit}: pense em enxugar)`;
      return `O arquivo agora tem ${lines} linha${lines === 1 ? '' : 's'}${over}.`;
    },
    unusable: (path: string, why: string): string => `${path} não pode ser lido como contexto (${why}). O texto anterior foi restaurado.`,
    refused: (lines: string, chars: string): string => `Não aceito, então o rein desfaz: um caractere que não se vê (${chars}), ${lines}.`,
    lines: (numbers: readonly number[]): string => `${numbers.length === 1 ? 'linha' : 'linhas'} ${numbers.join(', ')}`,
    look: 'Olhe isto antes de decidir:',
    kinds: {
      shell: 'pode executar ou encadear comandos',
      unclosed: 'crase que não fecha',
      word: 'manda o agente fazer algo',
      url: 'tem um endereço da web',
      angle: 'tem < ou >',
      letter: 'letra que pode se passar por outra',
      hidden: 'caractere invisível, de antes',
      code: 'comandos ou código entre crases',
    },
    question: {
      new: { title: 'Manter este arquivo novo, ou removê-lo?', yes: 'Manter', yesHint: 'as próximas sessões o leem', no: 'Remover', noHint: 'o arquivo é apagado', keys: { ...commonPt.keys, back: 'remover' } },
      changed: { title: 'Manter a mudança, ou voltar ao que o arquivo era?', yes: 'Manter a mudança', yesHint: 'as próximas sessões o leem', no: 'Voltar atrás', noHint: 'o arquivo volta ao que era', keys: { ...commonPt.keys, back: 'voltar atrás' } },
      removed: { title: 'Deixar o arquivo removido, ou trazê-lo de volta?', yes: 'Deixar removido', yesHint: 'nenhuma sessão o lê', no: 'Trazer de volta', noHint: 'o arquivo volta como era', keys: { ...commonPt.keys, back: 'trazer de volta' } },
    },
    summary: ({ kept, leftRemoved, restored, removed, stuck }: { kept: number; leftRemoved: number; restored: number; removed: number; stuck: number }): string => {
      const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
      const parts = [
        counted(kept, 'mantido', 'mantidos'),
        ...(leftRemoved ? [counted(leftRemoved, 'deixado removido', 'deixados removidos')] : []),
        ...(restored ? [counted(restored, 'restaurado', 'restaurados')] : []),
        ...(removed ? [counted(removed, 'removido', 'removidos')] : []),
        ...(stuck ? [`${stuck} que o rein não conseguiu restaurar`] : []),
      ];
      return `Revisão terminada: ${parts.join(', ')}.`;
    },
    outcome: { kept: 'mantido', leftRemoved: 'deixado removido', restored: 'restaurado', removed: 'removido', stuck: 'não restaurado' },
    changedWhileReading: 'O arquivo mudou enquanto você lia. Aqui está de novo.',
    changedAgain: 'O arquivo continuou mudando, então o texto anterior foi restaurado.',
    cannotRestore: (path: string, why: string): string => `o rein não conseguiu restaurar ${path} (${why}). Confira à mão.`,
    cannotRestoreBig: (path: string): string => `${path} mudou e é grande demais para o rein guardar uma cópia. Confira à mão.`,
    originalKept: (path: string, copy: string): string => `O original de ${path} está em ${copy}.`,
    originalLost: (path: string): string => `O rein não tem mais uma cópia boa do original de ${path}: procure no git ou no seu editor.`,
    stillOpen: 'A revisão continua aberta. Quando o motivo estiver resolvido, rode rein context review: ele pergunta de novo sobre cada arquivo que mudou e pode restaurar estes.',
    truncated: (max: number): string => `As pastas de contexto e de persona têm mais de ${max} arquivos, então o rein não conferiu todos.`,
    gitChanged: (n: number): string => `A sessão também mudou ${n} outro${n === 1 ? '' : 's'} arquivo${n === 1 ? '' : 's'} neste repositório (git status). O rein não desfaz: confira.`,
    gitMore: (n: number): string => `  ... e mais ${n}.`,
    gitUnlisted: 'O rein não conseguiu listar o que mais a sessão mudou neste repositório, porque o git status falhou: confira você mesmo.',
    changedMark: ' (mudou)',
    personaFields: (fields: string): string => `o rein lê esta persona assim: ${fields}.`,
    workspaceToMain: 'O workspace mudou de worktree para main: esta persona agora trabalha no seu próprio checkout, não numa worktree só dela.',
    personaInvalid: (problem: string): string => `Erro: ${problem}. O rein não usa este campo. Desfazer é o padrão.`,
    askBeforeTitle: 'Esta persona pergunta antes de:',
    askBeforeNote: 'Ela faz tudo o mais sem perguntar: o que não está nesta lista.',
    askBeforeMissing: (heading: string): string => `Aviso: este arquivo não tem a lista "${heading}", então não diz o que pergunta antes.`,
    nothingChanged: 'A sessão não mudou nenhum arquivo de contexto.',
    pendingNote: 'Uma revisão não terminou. A cópia guardada em disco é uma base que a sessão pode ter mudado: compare com o git onde der.',
    pendingRefused: 'A revisão de uma sessão anterior está pendente e não há terminal para perguntar. Rode rein context review num terminal. Nada mudou.',
    pendingLeft: 'Não há terminal para perguntar, então a revisão fica pendente. Rode rein context review.',
    nothingPending: 'Nenhuma revisão pendente.',
    announce: {
      baseline: (files: string): string => `rein: arquivos de contexto tomados como estão agora: ${files}. O rein avisa quando um mudar fora do rein; rein context status mostra todos.`,
      changed: (files: string): string => `rein: o contexto de ${files} mudou fora do rein. rein context status mostra o que há.`,
      notReviewed: (files: string): string => `rein: contexto que não passou pela revisão do rein: ${files}. rein context status mostra o que há.`,
      personas: (files: string): string => `rein: personas do projeto novas ou alteradas fora do rein: ${files}.`,
    },
  },
  contextOffer: {
    about: 'rein: contexto é o que toda sessão fica sabendo sobre este projeto: o que é, como compilar e testar, as regras. Sim abre uma sessão que o escreve com você, e você revisa.',
    setup: 'Este projeto ainda não tem contexto. Preparar agora?',
    git: 'O git deve acompanhar o .rein/, para a equipe compartilhar o contexto e os ADRs? Até você dizer sim, o rein os guarda só nesta máquina.',
    gitDone: 'rein: o git acompanha o .rein/ a partir de agora.',
    gitRefused: (why: string): string => `rein: o .rein/ ficou como estava: ${why}`,
    declined: 'rein: agora não. Daqui em diante, as equipes iniciam nesta pasta sem esta pergunta. Para voltar atrás: rein context decline --undo',
    nothingKept: 'rein: nada foi mantido, então o rein não pergunta de novo aqui. Para voltar atrás: rein context decline --undo',
    otherFolder: (run: string, cwd: string): string => `A equipe ${run} é de ${cwd}: rode rein team resume --context lá. Nada mudou.`,
    needsTerminal: 'rein team resume --context precisa de um terminal seu, fora de qualquer sessão do Claude Code, para perguntar o que manter.',
    withPrint: '--context não combina com --print-cmd: a sessão escreve arquivos, e --print-cmd não escreve nada.',
    keptDown: (names: string, run: string): string => `rein: contexto mantido para ${names}. Retomando a equipe ${run} com ele.`,
    keptNothing: (run: string): string => `rein: nenhum contexto foi mantido. Retomando a equipe ${run} como estava.`,
    restart: 'Reiniciar agora os membros ociosos para que usem o contexto?',
    busy: (member: string): string => `rein: ${member} está ocupado; rode rein team refresh ${member} quando ele estiver ocioso.`,
    notTried: (members: string): string => `rein: não reiniciados: ${members}. Rode rein team refresh para eles quando o host funcionar.`,
    leadOpen: 'rein: a líder usa o contexto novo quando você digitar /restart nela.',
    sessionEnded: 'rein: a sessão de contexto não terminou bem, então a equipe não foi iniciada.',
  },
  promptCopy: {
    note: 'rein: a cópia é uma tradução que um modelo fez para você ler o texto em inglês. Ela não prova o que é enviado: o arquivo em inglês é o que um modelo lê.',
    stamped: (path: string): string => `rein: cópia salva em ${path}.`,
    refused: (path: string, chars: string): string => `rein: a cópia em ${path} tem um caractere invisível (${chars}), então o rein a apagou.`,
    dropped: (path: string): string => `rein: você desfez o arquivo em inglês, então o rein apagou a cópia dele em ${path}.`,
    pending: (path: string): string => `rein: a revisão do arquivo em inglês ainda está pendente, então o rein não guardou a cópia em ${path}. Rode rein context review e peça a cópia de novo.`,
    unusable: (path: string): string => `rein: o que está em ${path} não é um arquivo comum, então o rein não o usou como cópia e o removeu, se pôde.`,
    noSource: (path: string): string => `rein: o arquivo em inglês da cópia em ${path} não está lá, então o rein apagou a cópia.`,
    outOfDate: (lang: string): string => `(cópia ${lang} desatualizada)`,
    unmarked: (lang: string): string => `(cópia ${lang} não feita pelo rein)`,
    usage: 'Uso: rein persona copy <persona>... [--lang <idioma>] [--mode <modo>|--safe]',
    english: 'As personas estão em inglês, então não há o que copiar. Indique outro idioma com --lang, por exemplo --lang pt-BR.',
    notBuiltIn: (name: string): string => `${name} não é uma persona embutida. Uma persona sua ou do projeto é sua para traduzir onde ela está.`,
  },
  contextNew: {
    hooksOff: (file: string): string => `rein: ${file} desliga os hooks ou permite só os gerenciados, então a proteção que mantém esta sessão no próprio arquivo pode não rodar. Leia cada pergunta antes de responder sim; a revisão depois da sessão mostra o que mudou.`,
    yolo: 'rein: no modo yolo nada pergunta antes de escrever: redireções, cp, sed -i e parecidos rodam dentro do projeto, e só a revisão depois da sessão olha os arquivos de contexto e de persona.',
    auto: 'rein: no modo auto um classificador decide o que roda: uma redireção ou um comando de arquivo dentro do projeto pode passar sem pergunta, e só os arquivos de contexto e de persona são cobertos pela revisão depois da sessão.',
    remoteControl: 'rein: o Remote Control está desligado nesta sessão, então ela não é oferecida a outro aparelho.',
    acceptEdits: 'rein: no modo acceptEdits, redireções e cp, sed -i, rm e touch dentro do projeto passam sem perguntar, e só os arquivos de contexto e de persona são cobertos pela revisão depois da sessão.',
    versionDiffers: (installed: string, measured: string): string => `rein: a proteção que mantém esta sessão nos próprios arquivos foi testada com o Claude Code ${measured}, e o seu é ${installed}: leia cada pergunta antes de responder sim.`,
    broadAllow: (file: string, rules: string): string => `rein: ${file} permite ${rules} sem perguntar, então esta sessão não vai perguntar o que essas regras cobrem. As regras de bloqueio do próprio rein continuam valendo; a revisão depois da sessão mostra o que mudou.`,
  },
  guard: {
    versionOld: (installed: string, required: string): string =>
      `O Claude Code ${installed} é antigo demais para isto no Windows: a proteção que impede a sessão de editar os seus arquivos precisa da ${required} ou mais nova. Rode claude update (instalação pelo npm: npm install -g @anthropic-ai/claude-code@latest) e rode o comando de novo.`,
    versionUnread: (required: string): string => `rein: não foi possível ler a versão do Claude Code. No Windows a proteção desta sessão precisa da ${required} ou mais nova; com uma mais antiga, ela não segura as edições.`,
  },
};
