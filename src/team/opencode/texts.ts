/**
 * What the guards, the consent and the login of an opencode member say to the user, in both languages (ADR 0021,
 * sections 5 and 6). What is sent to a model is not here.
 */

const en = {
  leadWithoutMark: (run: string) => `The lead of ${run} was opened by an older rein, or without the hub, and cannot lead a member on opencode. Close the lead, run \`rein team resume ${run}\`, and add the member again.`,
  membersWithoutMark: (names: string) => `These members were started before rein could work with opencode: ${names}. Run \`rein team refresh --all\`, and add the member again.`,
  leftDown: (name: string) => `${name} stays down: a member on opencode is not brought back yet. Remove it (\`rein team remove ${name}\`) and add a new one.`,
  messagesWait: 'The hub is off: what a member on opencode writes waits until the lead runs with it.',
  failedNotices: (count: number, folder: string) => `notices that could not be sent to the lead: ${count}, in ${folder} (files ending in .failed; delete them once read)`,
  devopsWarning: 'This member can build and run checks, but cannot merge into main. Keep a Claude member, or yourself, for that.',
  added: (lead: string, name: string) => `write to it with \`rein team tell ${name}\`, not SendMessage; it will introduce itself to ${lead}`,
  claudeTooOld: 'This Claude Code cannot give an open session the current prompt, so a member on opencode cannot join this team. Update Claude Code, then add the member again.',
  settingsOther: (path: string) => `rein takes only providers from its opencode settings folder. Move ${path} away.`,
  settingsUnreadable: (path: string, why: string) => `${path} could not be read as opencode settings: ${why}`,
  settingsKey: (path: string, key: string) => `rein takes only providers from ${path}. Remove "${key}" from it.`,
  settingsPackage: (path: string, name: string) => `A provider in ${path} may only run opencode's own code. Set "package" to one of @opencode/ai/..., not "${name}".`,
  remotesUnread: (why: string) => `rein cannot tell where git would push: ${why}`,
  pushOpen: (remote: string) =>
    `a push to the remote "${remote}" would not be blocked, because of its push address (pushurl) or a pushInsteadOf in your git settings. Remove it to have a member on opencode here.`,
  noAddress: (provider: string) => `opencode gives no address for the provider "${provider}": it is not logged in here (rein opencode login ${provider}), or rein cannot tell where it sends.`,
  notAllowed: (provider: string, host: string) => `Nobody has allowed ${provider} (${host}) in this project. Add a member on it from a terminal outside any session, and answer the question.`,
  consent: (provider: string, host: string, link: string | undefined) =>
    `The members on opencode will send to ${provider} (${host}): the code they read, this project's context, its private notes included, and the team's messages. ` +
    'If this is a router, it can pass them on to other companies. Its terms decide whether it keeps this or trains models on it; free and trial keys often allow both. ' +
    `${link ? `Read them first: ${link}.` : 'Read its terms first.'} Allow it in this project?`,
  consentNeedsTerminal: (provider: string, host: string, command: string) =>
    `${provider} (${host}) is not allowed in this project, and only a person can allow it: run \`${command}\` in a terminal outside any session.`,
  declined: (provider: string) => `${provider} was not allowed. Nothing was changed.`,
  nameNeedsTerminal: 'Only a person can give the members more variables, from a terminal outside any session.',
  badName: (name: string) => `"${name}" is not the name of an environment variable.`,
  loginNeedsTerminal: (command: string) => `A login is typed by a person: run \`${command}\` in a terminal outside any session.`,
  badProvider: (provider: string) => `"${provider}" is not the name of a provider.`,
  loginFailed: (provider: string) => `opencode saved no new login for ${provider}.`,
};

export type OpencodeTexts = typeof en;

const ptBR: OpencodeTexts = {
  leadWithoutMark: (run) => `O lead de ${run} foi aberto por um rein mais antigo, ou sem o hub, e não consegue conduzir um membro no opencode. Feche o lead, rode \`rein team resume ${run}\` e adicione o membro de novo.`,
  membersWithoutMark: (names) => `Estes membros foram iniciados antes de o rein saber trabalhar com o opencode: ${names}. Rode \`rein team refresh --all\` e adicione o membro de novo.`,
  leftDown: (name) => `${name} continua parado: um membro no opencode ainda não é retomado. Remova-o (\`rein team remove ${name}\`) e adicione um novo.`,
  messagesWait: 'O hub está desligado: o que um membro no opencode escrever fica esperando até o lead rodar com ele.',
  failedNotices: (count, folder) => `avisos que não puderam ser enviados ao lead: ${count}, em ${folder} (arquivos terminados em .failed; apague depois de ler)`,
  devopsWarning: 'Este membro pode compilar e rodar as checagens, mas não pode fazer merge na main. Deixe um membro Claude, ou você, para isso.',
  added: (lead, name) => `escreva para ele com \`rein team tell ${name}\`, não com SendMessage; ele vai se apresentar a ${lead}`,
  claudeTooOld: 'Este Claude Code não consegue dar o prompt atual a uma sessão aberta, então um membro no opencode não pode entrar nesta equipe. Atualize o Claude Code e adicione o membro de novo.',
  settingsOther: (path) => `O rein só aceita provedores na pasta de configurações do opencode dele. Tire ${path} de lá.`,
  settingsUnreadable: (path, why) => `Não foi possível ler ${path} como configurações do opencode: ${why}`,
  settingsKey: (path, key) => `O rein só aceita provedores em ${path}. Remova "${key}" desse arquivo.`,
  settingsPackage: (path, name) => `Um provedor em ${path} só pode rodar o código do próprio opencode. Use em "package" um de @opencode/ai/..., não "${name}".`,
  remotesUnread: (why) => `o rein não consegue saber para onde o git faria push: ${why}`,
  pushOpen: (remote) =>
    `um push para o remoto "${remote}" não seria bloqueado, por causa do endereço de push dele (pushurl) ou de um pushInsteadOf nas suas configurações do git. Remova para ter um membro no opencode aqui.`,
  noAddress: (provider) => `o opencode não informa o endereço do provedor "${provider}": não há login dele aqui (rein opencode login ${provider}), ou o rein não consegue saber para onde ele envia.`,
  notAllowed: (provider, host) => `Ninguém autorizou ${provider} (${host}) neste projeto. Adicione um membro nele por um terminal fora de qualquer sessão e responda à pergunta.`,
  consent: (provider, host, link) =>
    `Os membros no opencode vão enviar para ${provider} (${host}): o código que lerem, o contexto deste projeto, notas privadas incluídas, e as mensagens da equipe. ` +
    'Se for um roteador, ele pode repassar tudo a outras empresas. Os termos dele dizem se ele guarda esse conteúdo ou treina modelos com ele; chaves gratuitas e de teste costumam permitir as duas coisas. ' +
    `${link ? `Leia os termos antes: ${link}.` : 'Leia os termos dele antes.'} Autorizar neste projeto?`,
  consentNeedsTerminal: (provider, host, command) =>
    `${provider} (${host}) não está autorizado neste projeto, e só uma pessoa pode autorizar: rode \`${command}\` num terminal fora de qualquer sessão.`,
  declined: (provider) => `${provider} não foi autorizado. Nada mudou.`,
  nameNeedsTerminal: 'Só uma pessoa pode dar mais variáveis aos membros, por um terminal fora de qualquer sessão.',
  badName: (name) => `"${name}" não é o nome de uma variável de ambiente.`,
  loginNeedsTerminal: (command) => `O login é digitado por uma pessoa: rode \`${command}\` num terminal fora de qualquer sessão.`,
  badProvider: (provider) => `"${provider}" não é o nome de um provedor.`,
  loginFailed: (provider) => `o opencode não gravou um login novo para ${provider}.`,
};

export const textsFor = (lang: string | undefined): OpencodeTexts => (lang === 'pt-BR' ? ptBR : en);
