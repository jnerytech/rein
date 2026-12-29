/**
 * What the guards, the consent and the login of an opencode member say to the user, in both languages (ADR 0021,
 * sections 5 and 6). What is sent to a model is not here.
 */

const en = {
  leadWithoutMark: (run: string) => `The lead of ${run} was opened by an older rein, or without the hub, and cannot lead a member on opencode. Close the lead and run \`rein team resume ${run}\`; after that, run this command again if it was another one.`,
  membersWithoutMark: (names: string) => `These members were started before rein could work with opencode: ${names}. Run \`rein team refresh --all\`, and then run this command again.`,
  leftDown: (name: string) => `${name} stays down: it was not checked for this resume. Run \`rein team resume\` again.`,
  staysDown: (name: string, why: string) => `${name} stays down: ${why}`,
  notChecked: (names: string) => `Not checked with --print-cmd, for ${names}: opencode itself, what this system can hide, and the provider's addresses and login.`,
  messagesWait: 'The hub is off: what a member on opencode writes waits until the lead runs with it.',
  failedNotices: (count: number, folder: string) => `notices that could not be sent to the lead: ${count}, in ${folder} (files ending in .failed; delete them once read)`,
  devopsWarning: 'This member can build and run checks, but cannot merge into main. Keep a Claude member, or yourself, for that.',
  startNeedsHub: (member: string) => `${member} is not started, so neither is the team: without the hub, the lead cannot work with a member on opencode. Turn the hub on, or start the team from a file without that member.`,
  teamItself: 'the team',
  teamFile: (file: string) => `the project's team file (${file})`,
  startAsks: (who: string, member: string, model: string) => `${who} has ${member} on opencode, with the model ${model}: what it reads of this project goes to that provider`,
  acceptedBefore: (provider: string, hosts: string) => `${provider} (${hosts}) was accepted before in this project`,
  startStopped: (member: string, why: string) => `${why} ${member} runs on opencode, so the team was not started. To start it without that member, take it out of the file or save the team under another name.`,
  added: (lead: string, name: string) => `write to it with \`rein team tell ${name}\`, not SendMessage; it will introduce itself to ${lead}`,
  claudeTooOld: 'This Claude Code cannot give an open session the current prompt, so a member on opencode cannot be in this team. Update Claude Code, then run this command again.',
  settingsOther: (path: string) => `rein takes only providers from its opencode settings folder. Move ${path} away.`,
  settingsUnreadable: (path: string, why: string) => `${path} could not be read as opencode settings: ${why}`,
  settingsKey: (path: string, key: string) => `rein takes only providers from ${path}. Remove "${key}" from it.`,
  settingsPackage: (path: string, name: string) => `A provider in ${path} may only run opencode's own code. Set "package" to one of @opencode/ai/..., not "${name}".`,
  remotesUnread: (why: string) => `rein cannot tell where git would push: ${why}`,
  pushOpen: (remote: string) =>
    `a push to the remote "${remote}" would not be blocked, because of its push address (pushurl) or a pushInsteadOf in your git settings. Remove it to have a member on opencode here.`,
  notOpenYet: 'rein opens no connection for this member until its checks have passed.',
  noLogin: (provider: string) => `the provider "${provider}" has no login here, and no key: run \`rein opencode login ${provider}\`.`,
  noAddress: (provider: string) => `opencode gives no address for the provider "${provider}": it is not logged in here (rein opencode login ${provider}), or rein cannot tell where it sends.`,
  settingsAddress: (provider: string) => `rein cannot tell where "${provider}" sends: a baseURL for it in rein's opencode settings folder is not a whole http or https address. A placeholder such as {env:NAME} is not read there: write the address itself.`,
  notAllowed: (provider: string, host: string) => `Nobody has allowed ${provider} (${host}) in this project. Run \`rein team resume\`, or \`rein team refresh\` for a member that is running, from a terminal outside any session, and answer the question.`,
  consent: (provider: string, host: string, link: string | undefined) => {
    const terms = link ? `Read them first: ${link}.` : 'Read its terms first.';
    return `The members on opencode will send to ${provider} (${host}): the code they read, this project's context, its private notes included, and the team's messages. ` +
    'If this is a router, it can pass them on to other companies. Its terms decide whether it keeps this or trains models on it; free and trial keys often allow both. ' +
    `${terms} Allow it in this project?`;
  },
  consentNeedsTerminal: (provider: string, host: string, command: string) =>
    `${provider} (${host}) is not allowed in this project, and only a person can allow it: run \`${command}\` in a terminal outside any session.`,
  declined: (provider: string) => `${provider} was not allowed.`,
  consentOpens: (address: string) => `${address} is on this machine or on your network: a yes also lets the members on it reach that address.`,
  openNeedsTerminal: 'Only a person can open an address to the members, from a terminal outside any session.',
  badAddress: (address: string) => `"${address}" is not one host and one port, written host:port.`,
  neverOpened: (address: string) => `${address} is a link-local or a cloud metadata address, which nothing opens.`,
  open: (address: string) => `The opencode members of this project will reach ${address}, on this machine or on your network, with whatever it lets anyone do who connects to it. Open it?`,
  notOpened: (address: string) => `${address} was not opened. Nothing was changed.`,
  opened: (address: string) => `${address} is open to the opencode members of this project. A member that is already running does not reach it: remove the member and add it again.`,
  closed: (address: string) => `${address} is closed again. A member that is already running still reaches it: remove the member and add it again.`,
  notListed: (address: string) => `${address} is not in the list, so nothing was changed.`,
  noneOpen: 'No address of this machine or of your network is open to the opencode members of this project.',
  openList: (addresses: string) => `Open to the opencode members of this project:\n${addresses}`,
  nameNeedsTerminal: 'Only a person can give the members more variables, from a terminal outside any session.',
  badName: (name: string) => `"${name}" is not the name of an environment variable.`,
  loginNeedsTerminal: (command: string) => `A login is typed by a person: run \`${command}\` in a terminal outside any session.`,
  variableHoldsSecret: (name: string) => `${name} holds a password or a login, and every command of an opencode member would read it, so rein does not start one with it. Give ${name} a value without it, or unset it for this command.`,
  badProvider: (provider: string) => `"${provider}" is not the name of a provider.`,
  loginFailed: (provider: string) => `opencode saved no new login for ${provider}.`,
  folderNeedsTerminal: 'Only a person can show the members another folder, from a terminal outside any session.',
  folderMissing: (folder: string) => `${folder} is not a folder.`,
  folderGivesAway: (folder: string, holds: string) => `${folder} is not shown to a member: it would give away ${holds}.`,
  folderWindows: (folder: string) => `${folder} is on a Windows drive, which a member on opencode does not see.`,
  reason: {
    platform: 'this system is not Linux',
    unshare: 'unshare of util-linux 2.39 or later is not installed',
    namespaces: 'this Linux does not let a user make namespaces',
    network: 'it cannot be given a network of its own: the `ip` command of iproute2 is missing or cannot set one up',
    sockets: 'the filter of the sockets it opens cannot be installed: it needs `perl`, on a x86-64 or ARM 64 processor',
    timeout: 'the trial of the isolation did not end within 15 seconds',
  },
  unisolated: (why: string) => `rein cannot hide your logins from this member here (${why}). It could push or publish with them, and reach the services of this machine and of your network, if it tried. Work like that in this project?`,
  unisolatedNeedsTerminal: (why: string, command: string) =>
    `rein cannot hide your logins from this member here (${why}). It could push or publish with them, and reach the services of this machine and of your network, if it tried. Only a person can accept that: run \`${command}\` in a terminal outside any session.`,
  unisolatedDeclined: 'Not accepted. Nothing was changed.',
  unfinished: (why: string, command?: string) => {
    const again = command ? `To try again: \`${command}\`` : 'Run the command again.';
    return `rein cannot tell whether it can hide your logins here: ${why}. ${again}`;
  },
  refusedLocal: (target: string, address: string) =>
    `rein does not let this member reach ${target}: ${address} is on this machine or on your network. Only the user can open it, by running \`rein opencode allow ${target}\` in a terminal; it then counts once the member is removed and added again.`,
  refusedForGood: (target: string, address: string) => `rein does not let this member reach ${target} (${address}), and nothing opens it.`,
  needsWorktree: (member: string) => `${member} is not started: a member on opencode needs a team with worktrees, in a project under git.`,
  worktreesOff: (member: string, run: string) => `${member} is not started: new members of this team get no worktree, and a member on opencode needs one here. Turn them on first, with rein team set --worktrees --run ${run}.`,
  trackedLogin: (file: string, line: number) => `${file} holds a login for publishing on line ${line}, and git tracks the file: a member on opencode would read it. Take the login out of the file.`,
  pathUnread: (path: string) => `rein cannot read ${path}, so it cannot tell that no login for publishing is there. Give yourself access to it, or remove it.`,
  gitMissing: 'git was not found in a folder that PATH names in full',
  partialProject: 'rein cannot give a member on opencode a repository of its own from a shallow or partial clone. Fetch the whole history (git fetch --unshallow) or use a full clone.',
  folderTaken: (path: string) => `${path} is there already: rein does not write over it`,
  noCopyOfOwnFolder: (path: string, branch: string) =>
    `${path} holds a member's own repository, which git does not open from outside, so there is no copy of it. What the member committed is on the branch ${branch}; the rest stays in the folder.`,
  notOwnFolder: (path: string) => `${path} is not the folder rein made for a member with a repository of its own, so nothing was done with it`,
  offBranch: (branch: string) => `you are not on your branch ${branch}: go back to it (finish or abort a rebase that stopped) and send again`,
  movedOutside: (branch: string) => `the branch ${branch} was moved outside since your work was last brought over, so rein does not move it: ask the lead`,
  syncFailed: (why: string) => {
    const reason = why ? `: ${why}` : ': git brought nothing';
    return `your commits could not be brought over${reason}`;
  },
  syncTooBig: (megabytes: number) => `your commits are over ${megabytes} MB unpacked, so they were not brought over`,
  repositoryNeedsIsolation: (member: string) => `${member} has a repository of its own, which is only opened where the user's logins can be hidden, and this system cannot do that now. Remove it and add it again.`,
  needsRepository: (member: string) => `${member} works in a git worktree, which does not open where the user's logins are hidden. Remove it and add it again, so that it gets a repository of its own.`,
  branchUnread: (branch: string, why: string) => `rein cannot read the files of the branch ${branch}: ${why}`,
  limits: 'You work where the user\'s logins and files cannot be seen: there is no Docker, no sudo, and no private repository or package. The internet is reached through a proxy of rein\'s, set in your environment; services of this machine and of the local network are refused unless the user opened them. Your folder has a git repository of its own: commit your work on your branch and stay on that branch. rein brings it into the project when you send a message and when your turn ends. You cannot push.',
  // What a member's repository holds that the project does not, in the lines of `stop`, `sweep` and `remove`.
  held: {
    gone: 'its repository is gone, so what its folder holds cannot be told',
    unread: (why: string) => `what its repository holds could not be read: ${why}`,
    notBroughtOver: (branch: string) => `commits of ${branch} that were not brought over`,
    offBranch: 'commits that are not on a branch of the project',
    otherBranch: (branch: string) => `commits of its branch ${branch}`,
    stash: 'a stash',
    submodules: 'commits of submodules',
  },
  // Why the branch of a repository could not be reset.
  reset: {
    notTaken: (base: string, why: string) => `its repository could not take ${base} in: ${why}`,
    failed: (why: string) => `git reset in its repository: ${why || 'the branch moved'}`,
    notAtBase: (branch: string, base: string) => `the branch ${branch} is not at ${base} after the reset`,
  },
};

export type OpencodeTexts = typeof en;

const ptBR: OpencodeTexts = {
  leadWithoutMark: (run) => `O lead de ${run} foi aberto por um rein mais antigo, ou sem o hub, e não consegue conduzir um membro no opencode. Feche o lead e rode \`rein team resume ${run}\`; depois, rode este comando de novo se for outro.`,
  membersWithoutMark: (names) => `Estes membros foram iniciados antes de o rein saber trabalhar com o opencode: ${names}. Rode \`rein team refresh --all\` e depois rode este comando de novo.`,
  leftDown: (name) => `${name} continua parado: não foi conferido nesta retomada. Rode \`rein team resume\` de novo.`,
  staysDown: (name, why) => `${name} continua parado: ${why}`,
  notChecked: (names) => `Com --print-cmd não são conferidos, para ${names}: o próprio opencode, o que este sistema consegue esconder, e os endereços e o login do provedor.`,
  messagesWait: 'O hub está desligado: o que um membro no opencode escrever fica esperando até o lead rodar com ele.',
  failedNotices: (count, folder) => `avisos que não puderam ser enviados ao lead: ${count}, em ${folder} (arquivos terminados em .failed; apague depois de ler)`,
  devopsWarning: 'Este membro pode compilar e rodar as checagens, mas não pode fazer merge na main. Deixe um membro Claude, ou você, para isso.',
  startNeedsHub: (member) => `${member} não foi iniciado, e a equipe também não: sem o hub, o lead não consegue trabalhar com um membro no opencode. Ligue o hub, ou inicie a equipe de um arquivo sem esse membro.`,
  teamItself: 'a equipe',
  teamFile: (file) => `o arquivo de equipe do projeto (${file})`,
  startAsks: (who, member, model) => `${who} tem ${member} no opencode, com o modelo ${model}: o que ele lê deste projeto vai para esse provedor`,
  acceptedBefore: (provider, hosts) => `${provider} (${hosts}) já tinha sido autorizado neste projeto`,
  startStopped: (member, why) => `${why} ${member} roda no opencode, então a equipe não foi iniciada. Para iniciá-la sem esse membro, tire-o do arquivo ou salve a equipe com outro nome.`,
  added: (lead, name) => `escreva para ele com \`rein team tell ${name}\`, não com SendMessage; ele vai se apresentar a ${lead}`,
  claudeTooOld: 'Este Claude Code não consegue dar o prompt atual a uma sessão aberta, então um membro no opencode não pode estar nesta equipe. Atualize o Claude Code e rode este comando de novo.',
  settingsOther: (path) => `O rein só aceita provedores na pasta de configurações do opencode dele. Tire ${path} de lá.`,
  settingsUnreadable: (path, why) => `Não foi possível ler ${path} como configurações do opencode: ${why}`,
  settingsKey: (path, key) => `O rein só aceita provedores em ${path}. Remova "${key}" desse arquivo.`,
  settingsPackage: (path, name) => `Um provedor em ${path} só pode rodar o código do próprio opencode. Use em "package" um de @opencode/ai/..., não "${name}".`,
  remotesUnread: (why) => `o rein não consegue saber para onde o git faria push: ${why}`,
  pushOpen: (remote) =>
    `um push para o remoto "${remote}" não seria bloqueado, por causa do endereço de push dele (pushurl) ou de um pushInsteadOf nas suas configurações do git. Remova para ter um membro no opencode aqui.`,
  notOpenYet: 'o rein não abre conexão para este membro antes de as verificações passarem.',
  noLogin: (provider) => `o provedor "${provider}" não tem login aqui, nem chave: rode \`rein opencode login ${provider}\`.`,
  noAddress: (provider) => `o opencode não informa o endereço do provedor "${provider}": não há login dele aqui (rein opencode login ${provider}), ou o rein não consegue saber para onde ele envia.`,
  settingsAddress: (provider) => `o rein não consegue saber para onde "${provider}" envia: um baseURL dele na pasta de configurações do opencode do rein não é um endereço http ou https completo. Um marcador como {env:NOME} não é lido ali: escreva o próprio endereço.`,
  notAllowed: (provider, host) => `Ninguém autorizou ${provider} (${host}) neste projeto. Rode \`rein team resume\`, ou \`rein team refresh\` para um membro que está rodando, em um terminal fora de qualquer sessão e responda à pergunta.`,
  consent: (provider, host, link) => {
    const terms = link ? `Leia os termos antes: ${link}.` : 'Leia os termos dele antes.';
    return `Os membros no opencode vão enviar para ${provider} (${host}): o código que lerem, o contexto deste projeto, notas privadas incluídas, e as mensagens da equipe. ` +
    'Se for um roteador, ele pode repassar tudo a outras empresas. Os termos dele dizem se ele guarda esse conteúdo ou treina modelos com ele; chaves gratuitas e de teste costumam permitir as duas coisas. ' +
    `${terms} Autorizar neste projeto?`;
  },
  consentNeedsTerminal: (provider, host, command) =>
    `${provider} (${host}) não está autorizado neste projeto, e só uma pessoa pode autorizar: rode \`${command}\` num terminal fora de qualquer sessão.`,
  declined: (provider) => `${provider} não foi autorizado.`,
  consentOpens: (address) => `${address} é desta máquina ou da sua rede: um sim também deixa os membros que o usam alcançarem esse endereço.`,
  openNeedsTerminal: 'Só uma pessoa pode abrir um endereço aos membros, por um terminal fora de qualquer sessão.',
  badAddress: (address) => `"${address}" não é um host e uma porta, escritos como host:porta.`,
  neverOpened: (address) => `${address} é um endereço link-local ou de metadados de nuvem, que nada abre.`,
  open: (address) => `Os membros opencode deste projeto vão alcançar ${address}, desta máquina ou da sua rede, com tudo o que ele deixa fazer quem se conecta. Abrir?`,
  notOpened: (address) => `${address} não foi aberto. Nada mudou.`,
  opened: (address) => `${address} está aberto aos membros opencode deste projeto. Um membro já em execução não o alcança: remova o membro e adicione-o de novo.`,
  closed: (address) => `${address} está fechado de novo. Um membro já em execução ainda o alcança: remova o membro e adicione-o de novo.`,
  notListed: (address) => `${address} não está na lista, então nada mudou.`,
  noneOpen: 'Nenhum endereço desta máquina ou da sua rede está aberto aos membros opencode deste projeto.',
  openList: (addresses) => `Abertos aos membros opencode deste projeto:\n${addresses}`,
  nameNeedsTerminal: 'Só uma pessoa pode dar mais variáveis aos membros, por um terminal fora de qualquer sessão.',
  badName: (name) => `"${name}" não é o nome de uma variável de ambiente.`,
  loginNeedsTerminal: (command) => `O login é digitado por uma pessoa: rode \`${command}\` num terminal fora de qualquer sessão.`,
  variableHoldsSecret: (name) => `${name} tem uma senha ou um login, e todo comando de um membro opencode leria esse valor, então o rein não inicia um membro com ela. Dê a ${name} um valor sem isso, ou remova a variável para este comando.`,
  badProvider: (provider) => `"${provider}" não é o nome de um provedor.`,
  loginFailed: (provider) => `o opencode não gravou um login novo para ${provider}.`,
  folderNeedsTerminal: 'Só uma pessoa pode mostrar outra pasta aos membros, por um terminal fora de qualquer sessão.',
  folderMissing: (folder) => `${folder} não é uma pasta.`,
  folderGivesAway: (folder, holds) => `${folder} não é mostrada a um membro: ela entregaria ${holds}.`,
  folderWindows: (folder) => `${folder} está num disco do Windows, que um membro no opencode não vê.`,
  reason: {
    platform: 'este sistema não é Linux',
    unshare: 'o unshare do util-linux 2.39 ou mais novo não está instalado',
    namespaces: 'este Linux não deixa um usuário criar namespaces',
    network: 'ele não pode ter uma rede própria: o comando `ip` do iproute2 falta ou não consegue montar uma',
    sockets: 'o filtro dos sockets que ele abre não pode ser instalado: precisa do `perl`, num processador x86-64 ou ARM 64',
    timeout: 'o teste do isolamento não terminou em 15 segundos',
  },
  unisolated: (why) => `o rein não consegue esconder seus logins deste membro aqui (${why}). Ele poderia fazer push ou publicar com eles, e alcançar os serviços desta máquina e da sua rede, se tentasse. Trabalhar assim neste projeto?`,
  unisolatedNeedsTerminal: (why, command) =>
    `o rein não consegue esconder seus logins deste membro aqui (${why}). Ele poderia fazer push ou publicar com eles, e alcançar os serviços desta máquina e da sua rede, se tentasse. Só uma pessoa pode aceitar isso: rode \`${command}\` num terminal fora de qualquer sessão.`,
  unisolatedDeclined: 'Não aceito. Nada mudou.',
  unfinished: (why, command) => {
    const again = command ? `Para tentar de novo: \`${command}\`` : 'Rode o comando de novo.';
    return `o rein não consegue saber se pode esconder os seus logins aqui: ${why}. ${again}`;
  },
  refusedLocal: (target, address) =>
    `o rein não deixa este membro alcançar ${target}: ${address} é desta máquina ou da sua rede. Só o usuário pode abrir, rodando \`rein opencode allow ${target}\` num terminal; vale depois que o membro for removido e adicionado de novo.`,
  refusedForGood: (target, address) => `o rein não deixa este membro alcançar ${target} (${address}), e nada abre esse endereço.`,
  needsWorktree: (member) => `${member} não foi iniciado: um membro no opencode precisa de uma equipe com worktrees, num projeto com git.`,
  worktreesOff: (member, run) => `${member} não foi iniciado: os membros novos desta equipe não recebem worktree, e um membro no opencode precisa de uma aqui. Ligue antes, com rein team set --worktrees --run ${run}.`,
  trackedLogin: (file, line) => `${file} tem um login de publicação na linha ${line}, e o git acompanha o arquivo: um membro no opencode o leria. Tire o login do arquivo.`,
  pathUnread: (path) => `O rein não consegue ler ${path}, então não pode afirmar que ali não há login de publicação. Dê a você acesso de leitura, ou apague.`,
  gitMissing: 'o git não foi encontrado numa pasta que o PATH nomeia por completo',
  partialProject: 'O rein não consegue dar a um membro opencode um repositório próprio a partir de um clone raso ou parcial. Busque o histórico inteiro (git fetch --unshallow) ou use um clone completo.',
  folderTaken: (path) => `${path} já existe: o rein não escreve por cima`,
  noCopyOfOwnFolder: (path, branch) =>
    `${path} tem o repositório próprio de um membro, que o git não abre por fora, então não há cópia dele. O que o membro colocou em commit está na branch ${branch}; o resto fica na pasta.`,
  notOwnFolder: (path) => `${path} não é a pasta que o rein fez para um membro com repositório próprio, então nada foi feito com ela`,
  offBranch: (branch) => `você não está na sua branch ${branch}: volte para ela (termine ou aborte um rebase que parou) e envie de novo`,
  movedOutside: (branch) => `a branch ${branch} foi movida do lado de fora desde a última vez que o seu trabalho veio, então o rein não a move: pergunte à líder`,
  syncFailed: (why) => {
    const reason = why ? `: ${why}` : ': o git não trouxe nada';
    return `não foi possível trazer os seus commits${reason}`;
  },
  syncTooBig: (megabytes) => `os seus commits passam de ${megabytes} MB descompactados, então não foram trazidos`,
  repositoryNeedsIsolation: (member) => `${member} tem um repositório próprio, que só é aberto onde os logins do usuário podem ser escondidos, e este sistema não consegue fazer isso agora. Remova e adicione de novo.`,
  needsRepository: (member) => `${member} trabalha numa worktree do git, que não abre onde os logins do usuário ficam escondidos. Remova e adicione de novo, para que receba um repositório próprio.`,
  branchUnread: (branch, why) => `o rein não consegue ler os arquivos da branch ${branch}: ${why}`,
  limits: 'Você trabalha num lugar onde os logins e os arquivos do usuário não aparecem: não há Docker, sudo, nem repositório ou pacote privado. A internet é alcançada por um proxy do rein, já definido no seu ambiente; serviços desta máquina e da rede local são recusados, a menos que o usuário os tenha aberto. A sua pasta tem um repositório git próprio: faça commit do trabalho na sua branch e continue nela. O rein leva essa branch para o projeto quando você manda uma mensagem e quando o seu turno termina. Você não consegue fazer push.',
  held: {
    gone: 'o repositório dele sumiu, então não dá para saber o que a pasta guarda',
    unread: (why) => `não foi possível ler o que o repositório dele guarda: ${why}`,
    notBroughtOver: (branch) => `commits de ${branch} que não foram trazidos`,
    offBranch: 'commits fora de qualquer branch do projeto',
    otherBranch: (branch) => `commits da branch ${branch} dele`,
    stash: 'um stash',
    submodules: 'commits de submódulos',
  },
  reset: {
    notTaken: (base, why) => `o repositório dele não conseguiu receber ${base}: ${why}`,
    failed: (why) => `git reset no repositório dele: ${why || 'a branch mudou'}`,
    notAtBase: (branch, base) => `a branch ${branch} não está em ${base} depois do reset`,
  },
};

export const textsFor = (lang: string | undefined): OpencodeTexts => (lang === 'pt-BR' ? ptBR : en);
