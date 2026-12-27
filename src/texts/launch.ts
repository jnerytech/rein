/** Starting claude: its path, the MCP configuration, and what stops a start, in both languages; `menu-texts.ts` joins the subjects (ADR 0009). */
import { AUTOCOMPACT_FORMATS, FORMATS_PT } from './common.js';
import type { PermissionMode } from '../options.js';
import { MAX_CALLS, MODEL_CALL_PROBLEMS } from '../shared/model-calls.js';
import { MAX_RESUMES_LIMIT, MAX_WAIT_HOURS_LIMIT, QUOTA_PROBLEMS, QUOTA_WINDOWS } from '../shared/quota.js';

const WINDOWS_PT = QUOTA_WINDOWS.join(' e ');

export const launchEn = {
  newerVersion: (latest: string, installed: string): string => `rein ${latest} is out (you have ${installed}). To update: npm install -g @jnerytech/rein@latest`,
  /** `rein mcp config` (ADR 0020, section 2): everything it says besides what is pasted. */
  mcpConfig: {
    windows: 'rein mcp config does not support native Windows yet. Run it inside WSL, with rein installed there.',
    noDistribution: 'WSL_DISTRO_NAME is not set, so wsl.exe could start another distribution. Run this command in a normal WSL terminal.',
    npxCache: 'rein is running from the npx cache, a path that disappears. Install it first: npm install -g @jnerytech/rein',
    notFullPath: (name: string): string => `${name} is not a full path. The client starts the server in another folder.`,
    controlCharacter: 'A path or a variable has a control character, so rein prints no configuration with it.',
    equalsInNode: (node: string): string => `Node is at ${node}, and a path with "=" cannot be printed in this command.`,
    notInPath: (name: string): string => `"${name}" is in no folder of PATH. Install it, or add its folder to PATH, and run this again.`,
    leftOut: (name: string, path: string, why: string): string => `"${name}" is at ${path}, in a folder rein leaves out of PATH: ${why}.`,
    notAProgram: (path: string): string => `REIN_CLAUDE_BIN (${path}) is not a program that can be run.`,
    unsafeClaude: (path: string, why: string): string => `REIN_CLAUDE_BIN (${path}) is not one to start without a person: ${why}.`,
    why: {
      relative: 'not a full path',
      missing: 'it does not exist',
      'node-modules': 'inside node_modules, which a project writes',
      project: 'inside a project or a team, which its agents write',
      writable: 'other users can change it',
    },
    seesAll: 'Without --only, the other program sees every team on this machine, new projects included.',
    dropped: (folder: string, why: string): string => `Left out of PATH: ${folder} (${why})`,
    droppedMany: (count: number, folder: string, why: string): string => `Left out of PATH: ${count} folders in ${folder} (${why})`,
    droppedMissing: (count: number): string => `Left out of PATH: ${count} ${count === 1 ? 'folder that does' : 'folders that do'} not exist`,
    uses: (name: string, path: string): string => `Will use ${name}: ${path}`,
    noTmux: 'Warning: tmux is in no folder of PATH that rein keeps, so the members of a team show as stopped.',
    unsafeFile: (file: string): string => `Warning: ${file} is in a project or can be changed by others: whoever writes there decides what the client runs.`,
    pasteDesktop: (file?: string): string => {
      const at = file ? ` (${file})` : '';
      return `Paste it in Claude Desktop: Settings, Developer, Edit Config${at}. If the file has "mcpServers" already, add only the "rein" entry. Then quit the app completely and open it again.`;
    },
    pasteCode: 'Run this line in your shell: it adds rein to Claude Code, in every folder.',
  },
  /** A word that is almost a command. */
  mistyped: {
    command: (word: string, command: string, prompt: string): string => `"${word}" is not a command of rein. Did you mean: rein ${command}? To send what you typed to Claude as the prompt: rein -- ${prompt}`,
    team: (word: string, command: string): string => `No saved team "${word}". Did you mean: rein team ${command}? The saved teams are in rein team list.`,
  },
  /** Why there is no `claude` that rein may start on native Windows (`claude-bin.ts`). */
  claudeBin: {
    notFound: (name: string): string => `"${name}" not found. Install Claude Code (npm install -g @anthropic-ai/claude-code, or see https://docs.claude.com/en/docs/claude-code/setup), run "claude" once to sign in, and try again. If it is already installed, set REIN_CLAUDE_BIN to its full path.`,
    noProgram: (cmd: string): string => `${cmd} is the launcher npm writes, and the claude.exe it starts is not where npm puts it. Set REIN_CLAUDE_BIN to the full path of a claude.exe.`,
    unfinished: (program: string): string => `${program} is not a program yet: the npm installation of Claude Code did not finish. Run npm install -g @anthropic-ai/claude-code again, or set REIN_CLAUDE_BIN to the full path of a claude.exe.`,
    unusable: (value: string): string => `rein cannot start REIN_CLAUDE_BIN (${value}) on Windows: give the full path of a claude.exe, or a name to look up in PATH.`,
  },
  /** Why a team definition cannot start, or is questionable. The command line shows the English ones. */
  /** What the terminal says once a team is confirmed, and the questions asked around it. */
  launch: {
    membersStarted: (run: string, count: number, mode: string): string =>
      `Team ${run}: ${count} member${count === 1 ? '' : 's'} started in the background (${mode}):`,
    noMembersYet: (run: string, mode: string): string => `Team ${run}: no members yet (${mode}).`,
    mode: (permission: PermissionMode): string => (permission === 'yolo' ? 'yolo' : `${permission} mode`),
    session: 'session',
    openMember: 'Open a member in another terminal with its attach command (detach: Ctrl+B then D).',
    dynamic: (max: number): string => `Dynamic: the lead recruits and removes members, up to ${max} active at once.`,
    statusAndStop: (run: string): string => `Status: rein team status · Stop: rein team stop ${run}`,
    worktreesFolder: (folder: string): string => `Worktrees in ${folder}`,
    startingLead: 'Starting the lead…',
    noTmux: 'tmux was not found, so the lead cannot recruit members: rein teams run members in tmux (e.g. sudo apt install tmux). On Windows, teams run in WSL.',
    teamTitle: (run: string): string => `Team ${run}`,
    /** `count` undefined: the record cannot be read. */
    stillRunning: (count: number | undefined): string => {
      if (count === undefined) return 'Its members keep running in the background.';
      if (count === 0) return 'No member is running now.';
      return count === 1 ? '1 member is still running in the background.' : `${count} members are still running in the background.`;
    },
    noMembers: 'This team has no members.',
    stopped: 'This team is stopped.',
    comeBack: 'Come back',
    see: 'See',
    stop: 'Stop',
    resumingLead: 'Resuming the lead…',
    resumedTeam: (run: string, summary: string): string => `Team ${run}: ${summary || 'no members'}`,
    kept: (names: string): string => `kept ${names}`,
    resumed: (names: string): string => `resumed ${names}`,
    startedFresh: (names: string): string => `started fresh ${names}`,
    revivedResumed: (names: string): string => `resumed: ${names}`,
    revivedFresh: (names: string): string => `started fresh: ${names}`,
    noneRevived: 'no member needed reviving',
    leadAlreadyOpen: (session: string, state: string, revived: string): string => `Lead ${session} is already open (${state}); ${revived}.`,
    leadNotOpen: (session: string, revived: string): string => `The lead ${session} is not open, and this is not a terminal (${revived}).`,
    openWith: (command: string): string => `Open it in a terminal with: ${command}`,
    whichTeam: 'Which team?',
    movedProject: (path: string): string => `Is this the project formerly at ${path}?`,
    notInGit: (root: string, command: string): string => `rein: ${root} is not in git, so a move is not noticed: after moving it, run: ${command}`,
    movedNotice: (path: string, command: string): string =>
      `this looks like the project formerly at ${path}; to keep its context, run: ${command}`,
    relativeFolders: (names: string): string => `not using ${names}: a relative path. The default folder is used.`,
  },
  problems: {
    unknownPersona: (persona: string, who: string, known: string): string =>
      `Unknown persona "${persona}" for ${who}. Available: ${known}.`,
    theLead: 'the lead',
    allowedRecruits: 'the allowed recruits',
    member: (name: string): string => `member "${name}"`,
    chosenLeader: 'A team cannot choose its leader: the lead always leads. Keep only lead: { model, effort, autocompact }.',
    noMemberList: 'The team has no member list.',
    noMembers: 'A team needs at least one member (or be dynamic, so the lead recruits them).',
    badLimit: (max: number): string => `The dynamic limit must be a whole number of at least 1, not ${max}.`,
    overLimit: (members: number, max: number): string => `The team starts with ${members} members, above its dynamic limit of ${max}.`,
    emptyAllow: 'The allowed personas of a dynamic team cannot be empty.',
    badMemberName: (name: string): string => `Invalid member name "${name}": use lowercase letters, digits and hyphens.`,
    leadName: (name: string): string => `"${name}" is reserved for the lead.`,
    twice: (name: string): string => `Member name "${name}" is used twice.`,
    programOutsideMember: 'The team file has a "program" outside a member. Only a member can run on another program: remove it.',
    unknownProgram: (member: string, program: string): string => `Member "${member}" asks for the program ${program}, which rein does not know. Remove "program" to run it on Claude Code.`,
    programField: (member: string, field: string): string =>
      `Member "${member}" runs on opencode and has the field ${field}, which a team file cannot set for it. Keep only name, persona, program, model and effort.`,
    programPersona: (member: string, persona: string): string => `Member "${member}" has the persona ${persona}, which needs Claude Code: remove "program", or choose another persona.`,
    programModel: (member: string): string => `Member "${member}" runs on opencode, so it needs a "model" written as provider/model.`,
    programEffort: (member: string): string => `The "effort" of member "${member}" must be a variant of its model, in lowercase letters, such as "low" or "high".`,
    programWorktrees: (member: string): string => `Member "${member}" runs on opencode and needs git worktrees: remove "worktrees": false from the team file, or start without --no-worktrees.`,
    programInFile: (member: string, persona: string, model: string): string =>
      `Member "${member}" runs on opencode, and rein does not start such a member from a team file yet. Take it out of the file, start the team, then add it: rein team add ${persona} --program opencode --model ${model}`,
    badPermission: (permission: string): string => `Invalid permission "${permission}".`,
    badTier: (tier: string): string => `Invalid tier "${tier}". Use low, medium or high.`,
    badWorktrees: 'The team\'s "worktrees" must be true or false.',
    badQuota: (what: string): string => `The team's "quota" is not usable: ${what}`,
    quota: QUOTA_PROBLEMS,
    modelCalls: MODEL_CALL_PROBLEMS,
    windowOfTeam: 'for the team',
    windowOfLead: 'for the lead',
    windowOfMember: (name: string): string => `for member "${name}"`,
    windowOfRecruits: 'for recruits',
    windowInEnv: 'in REIN_AUTOCOMPACT',
    usageHint: 'Run "rein --help" for usage.',
    badWindow: (typed: string, who: string): string => `Invalid auto-compact window "${typed}" ${who}. Use ${AUTOCOMPACT_FORMATS}.`,
    highLimit: (max: number): string =>
      `A dynamic limit of ${max} allows ${max + 1} Claude sessions at once. Idle members cost no tokens, but each one that works does, and each session uses memory (about 250 MB).`,
    manyMembers: (members: number): string =>
      `${members} members means ${members + 1} Claude sessions running at once; expect a high token cost.`,
    unreadable: (path: string, reason: string): string => `Could not read team file ${path}: ${reason}`,
    notATeam: 'The file is not a valid team definition.',
    reservedFile: (name: string, path: string): string => `"${name}" is a rein team subcommand: rename the file ${path}.`,
    templateRefused: (path: string, why: string): string => `using rein's template, not ${path}: ${why}`,
    repoFile: {
      skipping: (path: string, why: string): string => `skipping context file ${path}: ${why}`,
      link: (path: string): string => `${path} is a symbolic link, and rein does not read files through one`,
      leaves: (path: string, real: string): string => `${path} leads outside the repository (to ${real}), and rein does not read there`,
      notFile: 'not a file',
      tooBig: 'over 64 KB',
      nul: 'has a NUL byte',
    },
  },
};

export const launchPt: typeof launchEn = {
  newerVersion: (latest: string, installed: string): string => `O rein ${latest} saiu (você tem o ${installed}). Para atualizar: npm install -g @jnerytech/rein@latest`,
  mcpConfig: {
    windows: 'o rein mcp config ainda não funciona no Windows nativo. Rode dentro do WSL, com o rein instalado lá.',
    noDistribution: 'WSL_DISTRO_NAME não está definida, então o wsl.exe poderia abrir outra distribuição. Rode este comando em um terminal normal do WSL.',
    npxCache: 'o rein está rodando do cache do npx, um caminho que desaparece. Instale antes: npm install -g @jnerytech/rein',
    notFullPath: (name: string): string => `${name} não é um caminho completo. O programa abre o servidor em outra pasta.`,
    controlCharacter: 'um caminho ou uma variável tem um caractere de controle, então o rein não imprime a configuração com ele.',
    equalsInNode: (node: string): string => `o Node está em ${node}, e um caminho com "=" não pode ser impresso neste comando.`,
    notInPath: (name: string): string => `"${name}" não está em nenhuma pasta do PATH. Instale, ou acrescente a pasta ao PATH, e rode de novo.`,
    leftOut: (name: string, path: string, why: string): string => `"${name}" está em ${path}, numa pasta que o rein deixa fora do PATH: ${why}.`,
    notAProgram: (path: string): string => `REIN_CLAUDE_BIN (${path}) não é um programa que se possa executar.`,
    unsafeClaude: (path: string, why: string): string => `não é seguro iniciar REIN_CLAUDE_BIN (${path}) sem uma pessoa acompanhando: ${why}.`,
    why: {
      relative: 'não é um caminho completo',
      missing: 'não existe',
      'node-modules': 'fica em node_modules, que um projeto escreve',
      project: 'fica em um projeto ou em uma equipe, onde os agentes escrevem',
      writable: 'outros usuários podem alterar',
    },
    seesAll: 'Sem --only, o outro programa vê todas as equipes desta máquina, inclusive as de projetos novos.',
    dropped: (folder: string, why: string): string => `Fora do PATH: ${folder} (${why})`,
    droppedMany: (count: number, folder: string, why: string): string => `Fora do PATH: ${count} pastas em ${folder} (${why})`,
    droppedMissing: (count: number): string => `Fora do PATH: ${count} ${count === 1 ? 'pasta que não existe' : 'pastas que não existem'}`,
    uses: (name: string, path: string): string => `O ${name} usado: ${path}`,
    noTmux: 'Aviso: o tmux não está em nenhuma pasta do PATH que o rein mantém, então os membros de uma equipe aparecem como parados.',
    unsafeFile: (file: string): string => `Aviso: ${file} fica em um projeto ou pode ser alterado por outros: quem escreve ali decide o que o programa executa.`,
    pasteDesktop: (file?: string): string => {
      const at = file ? ` (${file})` : '';
      return `Cole no Claude Desktop: Settings, Developer, Edit Config${at}. Se o arquivo já tiver "mcpServers", acrescente só a entrada "rein". Depois feche o aplicativo por completo e abra de novo.`;
    },
    pasteCode: 'Rode esta linha no seu shell: ela adiciona o rein ao Claude Code, em todas as pastas.',
  },
  mistyped: {
    command: (word, command, prompt) => `"${word}" não é um comando do rein. Você quis dizer: rein ${command}? Para mandar o que você digitou ao Claude como pedido: rein -- ${prompt}`,
    team: (word, command) => `Não há equipe salva "${word}". Você quis dizer: rein team ${command}? As equipes salvas estão em rein team list.`,
  },
  claudeBin: {
    notFound: (name: string): string => `"${name}" não encontrado. Instale o Claude Code (npm install -g @anthropic-ai/claude-code, ou veja https://docs.claude.com/en/docs/claude-code/setup), rode "claude" uma vez para entrar na sua conta e tente de novo. Se ele já está instalado, defina REIN_CLAUDE_BIN com o caminho completo dele.`,
    noProgram: (cmd: string): string => `${cmd} é o lançador que o npm escreve, e o claude.exe que ele inicia não está onde o npm o põe. Defina REIN_CLAUDE_BIN com o caminho completo de um claude.exe.`,
    unfinished: (program: string): string => `${program} ainda não é um programa: a instalação do Claude Code pelo npm não terminou. Rode npm install -g @anthropic-ai/claude-code de novo, ou defina REIN_CLAUDE_BIN com o caminho completo de um claude.exe.`,
    unusable: (value: string): string => `o rein não consegue iniciar REIN_CLAUDE_BIN (${value}) no Windows: informe o caminho completo de um claude.exe, ou um nome para procurar no PATH.`,
  },
  launch: {
    membersStarted: (run, count, mode) =>
      `Equipe ${run}: ${count} ${count === 1 ? 'membro iniciado' : 'membros iniciados'} em segundo plano (${mode}):`,
    noMembersYet: (run, mode) => `Equipe ${run}: ainda sem membros (${mode}).`,
    mode: (permission) => (permission === 'yolo' ? 'yolo' : `modo ${permission}`),
    session: 'sessão',
    openMember: 'Abra um membro em outro terminal com o comando de attach dele (para sair: Ctrl+B e depois D).',
    dynamic: (max) => `Dinâmica: a líder recruta e remove membros, até ${max} ativos de uma vez.`,
    statusAndStop: (run) => `Situação: rein team status · Parar: rein team stop ${run}`,
    worktreesFolder: (folder) => `Worktrees em ${folder}`,
    startingLead: 'Iniciando a líder…',
    noTmux: 'O tmux não foi encontrado, então a líder não consegue recrutar membros: as equipes do rein rodam os membros no tmux (ex.: sudo apt install tmux). No Windows, as equipes rodam no WSL.',
    teamTitle: (run) => `Equipe ${run}`,
    stillRunning: (count) => {
      if (count === undefined) return 'Os membros dela continuam rodando em segundo plano.';
      if (count === 0) return 'Nenhum membro está rodando agora.';
      return count === 1 ? '1 membro continua rodando em segundo plano.' : `${count} membros continuam rodando em segundo plano.`;
    },
    noMembers: 'Esta equipe não tem membros.',
    stopped: 'Esta equipe está parada.',
    comeBack: 'Voltar',
    see: 'Ver',
    stop: 'Parar',
    resumingLead: 'Retomando a líder…',
    resumedTeam: (run, summary) => `Equipe ${run}: ${summary || 'sem membros'}`,
    kept: (names) => `mantidos: ${names}`,
    resumed: (names) => `retomados: ${names}`,
    startedFresh: (names) => `iniciados do zero: ${names}`,
    revivedResumed: (names) => `retomados: ${names}`,
    revivedFresh: (names) => `iniciados do zero: ${names}`,
    noneRevived: 'nenhum membro precisou voltar',
    leadAlreadyOpen: (session, state, revived) => `A líder ${session} já está aberta (${state}); ${revived}.`,
    leadNotOpen: (session, revived) => `A líder ${session} não está aberta, e isto não é um terminal (${revived}).`,
    openWith: (command) => `Abra-a em um terminal com: ${command}`,
    whichTeam: 'Qual equipe?',
    movedProject: (path) => `Este é o projeto que ficava em ${path}?`,
    notInGit: (root, command) => `rein: ${root} não está no git, então o rein não percebe se ela for movida: depois de mover, rode: ${command}`,
    movedNotice: (path, command) => `este parece ser o projeto que ficava em ${path}; para manter o contexto dele, rode: ${command}`,
    relativeFolders: (names) => `sem usar ${names}: é um caminho relativo. Vale a pasta padrão.`,
  },
  problems: {
    unknownPersona: (persona, who, known) => `Persona desconhecida "${persona}" para ${who}. Disponíveis: ${known}.`,
    theLead: 'a líder',
    allowedRecruits: 'os recrutas permitidos',
    member: (name) => `o membro "${name}"`,
    chosenLeader: 'Uma equipe não escolhe a líder: ela é sempre a persona lead. Deixe só lead: { model, effort, autocompact }.',
    noMemberList: 'A equipe não tem lista de membros.',
    noMembers: 'Uma equipe precisa de pelo menos um membro (ou ser dinâmica, para a líder recrutá-los).',
    badLimit: (max) => `O limite dinâmico deve ser um número inteiro de pelo menos 1, não ${max}.`,
    overLimit: (members, max) => `A equipe começa com ${members} membros, acima do limite dinâmico de ${max}.`,
    emptyAllow: 'As personas permitidas de uma equipe dinâmica não podem ser uma lista vazia.',
    badMemberName: (name) => `Nome de membro inválido "${name}": use letras minúsculas, números e hífens.`,
    leadName: (name) => `"${name}" é reservado para a líder.`,
    twice: (name) => `O nome de membro "${name}" aparece duas vezes.`,
    programOutsideMember: 'O arquivo da equipe tem um "program" fora de um membro. Só um membro pode rodar em outro programa: tire esse campo.',
    unknownProgram: (member, program) => `O membro "${member}" pede o programa ${program}, que o rein não conhece. Tire "program" para rodá-lo no Claude Code.`,
    programField: (member, field) =>
      `O membro "${member}" roda no opencode e tem o campo ${field}, que um arquivo de equipe não pode definir para ele. Deixe só name, persona, program, model e effort.`,
    programPersona: (member, persona) => `O membro "${member}" tem a persona ${persona}, que precisa do Claude Code: tire "program" ou escolha outra persona.`,
    programModel: (member) => `O membro "${member}" roda no opencode, então precisa de um "model" escrito como provedor/modelo.`,
    programEffort: (member) => `O "effort" do membro "${member}" precisa ser uma variante do modelo dele, em letras minúsculas, como "low" ou "high".`,
    programWorktrees: (member) => `O membro "${member}" roda no opencode e precisa de worktrees do git: tire "worktrees": false do arquivo da equipe, ou inicie sem --no-worktrees.`,
    programInFile: (member, persona, model) =>
      `O membro "${member}" roda no opencode, e o rein ainda não inicia um membro assim a partir de um arquivo de equipe. Tire-o do arquivo, inicie a equipe e depois adicione-o: rein team add ${persona} --program opencode --model ${model}`,
    badPermission: (permission) => `Permissão inválida "${permission}".`,
    badTier: (tier) => `Tier inválido "${tier}". Use low, medium ou high.`,
    badWorktrees: 'O campo "worktrees" da equipe deve ser true ou false.',
    badQuota: (what: string): string => `O campo "quota" da equipe não serve: ${what}`,
    quota: {
      limitText: (window, text) => {
        const what = window ? `O limite de ${window}` : 'O limite';
        return `${what} precisa ser um número inteiro de 1 a 99, e não "${text}".`;
      },
      notPair: (part) => `"${part}" não é <window>=<percent>; as janelas são ${WINDOWS_PT}, por exemplo 5h=80,7d=60.`,
      windowTwice: (window) => `A janela ${window} foi dada duas vezes.`,
      notWindow: (name) => `"${name}" não é uma janela; as janelas são ${WINDOWS_PT}.`,
      marginsText: (text) => `As margens são três números inteiros, como 10,5,2 (aviso, checkpoint, parada), e não "${text}".`,
      marginsFall: (window, margins) => {
        const where = window ? `de ${window}` : 'da equipe';
        return `As margens ${where} precisam descer: aviso, depois checkpoint, depois parada, como 10,5,2 (e não ${margins}).`;
      },
      marginsThree: (window) => {
        const where = window ? `de ${window}` : 'da equipe';
        return `As margens ${where} são três números inteiros, como 10,5,2.`;
      },
      noLimits: () => 'A cota não tem "limits".',
      limitWhole: (window) => `O limite de ${window} precisa ser um número inteiro de 1 a 99.`,
      noWindowLimit: () => 'A cota não tem limite para nenhuma janela.',
      windowMarginsShape: () => '"windowMargins" é um objeto com uma lista por janela.',
      resume: () => '"resume" é auto ou manual.',
      maxResumes: () => `"maxResumes" é um número inteiro de 0 a ${MAX_RESUMES_LIMIT}.`,
      maxWaitHours: () => `"maxWaitHours" é um número acima de 0, até ${MAX_WAIT_HOURS_LIMIT}.`,
      notObject: () => 'A cota é um objeto com "limits".',
      tooLow: (window, limit, margins) => `O limite de ${window} (${limit}) é baixo demais para as margens ${margins}: o aviso começaria abaixo de 1%.`,
    },
    modelCalls: {
      flagShape: (text) => `O limite de chamadas ao modelo é "warn=100,stop=200" (um ou os dois) ou "off", e não "${text}".`,
      notCalls: (key, number) => `${key} é um número inteiro de chamadas, de 1 a ${MAX_CALLS}, e não "${number}".`,
      warnAbove: (warn, stop) => `O aviso (${warn}) precisa ficar abaixo da parada (${stop}).`,
      shape: () => '"modelCalls" é um objeto como {"warn": 100, "stop": 200} ou {"off": true}.',
      noField: (name) => `"modelCalls" não tem o campo "${name}": ele guarda warn, stop ou off.`,
      offAlone: () => '"modelCalls" é só {"off": true}, ou warn e stop.',
      field: (key) => `"modelCalls.${key}" é um número inteiro de chamadas, de 1 a ${MAX_CALLS}.`,
    },
    windowOfTeam: 'para a equipe',
    windowOfLead: 'para a líder',
    windowOfMember: (name) => `para o membro "${name}"`,
    windowOfRecruits: 'para os recrutas',
    windowInEnv: 'em REIN_AUTOCOMPACT',
    usageHint: 'Rode "rein --help" para ver o uso.',
    badWindow: (typed, who) => `Janela de auto-compactação inválida "${typed}" ${who}. Use ${FORMATS_PT}.`,
    highLimit: (max) =>
      `Um limite dinâmico de ${max} permite ${max + 1} sessões do Claude ao mesmo tempo. Membros ociosos não gastam tokens, mas cada um que trabalha gasta, e cada sessão usa memória (uns 250 MB).`,
    manyMembers: (members) => `${members} membros são ${members + 1} sessões do Claude rodando ao mesmo tempo; espere um custo alto de tokens.`,
    unreadable: (path, reason) => `Não foi possível ler o arquivo de equipe ${path}: ${reason}`,
    notATeam: 'O arquivo não é uma definição de equipe válida.',
    reservedFile: (name, path) => `"${name}" é um subcomando de rein team: renomeie o arquivo ${path}.`,
    templateRefused: (path, why) => `usando o template do rein, não ${path}: ${why}`,
    repoFile: {
      skipping: (path, why) => `ignorando o arquivo de contexto ${path}: ${why}`,
      link: (path) => `${path} é um link simbólico, e o rein não lê arquivos através de um`,
      leaves: (path, real) => `${path} leva para fora do repositório (para ${real}), e o rein não lê lá`,
      notFile: 'não é um arquivo',
      tooBig: 'passa de 64 KB',
      nul: 'tem um byte NUL',
    },
  },
};
