/** The account and the connection of a session, in both languages; `menu-texts.ts` joins the subjects (ADR 0009). */
import { quotedFolder } from './common.js';

/** Where the credential of a team's account comes from (ADR 0012, section 10): the folder's `apiKeyHelper`, its `CLAUDE_CODE_OAUTH_TOKEN`, a claude.ai sign-in, or a cloud provider's switch. */
export type AccountSource = 'apiKeyHelper' | 'oauth-token' | 'claude.ai' | 'provider';

export const accountEn = {
  /** What rein says of the address and the credential of a session (ADR 0012, section 10). */
  connection: {
    unreadable: (file: string): string => `Could not read ${file}. Fix it before starting a session.`,
    invalidJson: (file: string): string => `${file} is not valid JSON. Fix it before starting a session (its content is not shown, since it may hold a key).`,
    flagInvalid: 'The --settings you gave is not valid JSON (its content is not shown, since it may hold a key).',
    unquotable: (what: string): string => `rein cannot run the key helper on Windows: ${what} has a character that cmd.exe does not keep as written (a quote, % ! & | < > ^, a control character, or a backslash at the end). Rename the folder or change the setting.`,
    inSettings: (name: string, file: string): string => `${name} in ${file}`,
    profileAddress: (name: string): string => `the address of profile ${name}`,
    advisorLeftOut: '--advisor left out: rein starts every session with the advisor off.',
    allowLeftOut: (file: string, rules: string): string =>
      `${file}: left out, so Claude Code does not take them as allowed: ${rules}. A folder in its path has characters in its name that a rule reads as a pattern, so a folder beside it would be let in too.`,
    fileNoBackground: (flag: string): string =>
      `${flag} cannot be used with --settings <file>: rein deletes the file it builds from yours when the session ends, and a background session reads it again. Put the settings in the settings.json of your Claude Code folder, or pass them as JSON text, --settings '{...}', with no key in it (other processes can see a command line).`,
    badAddress: 'The gateway address (ANTHROPIC_BASE_URL) is not a URL. Use an address such as https://gateway.example.com.',
    addressSecret:
      'The gateway address has a user or password in it, and an address is visible to other processes. Put the key in a variable (ANTHROPIC_AUTH_TOKEN or ANTHROPIC_API_KEY) or in an apiKeyHelper, and leave only the host in the address.',
    projectCredential: (file: string, names: string): string =>
      `${file} sets ${names}, the variable that holds your own key: the project would replace your key with its own. rein stops here. Use an apiKeyHelper in the settings.json of your Claude Code folder, and take ${names} out of ${file}.`,
    projectLocal: (file: string, names: string): string =>
      `${file} sets its own gateway, credential, proxy or certificate (${names}), which rein does not use. That file is yours alone, so rein does not ask: move the setting to the settings.json of your Claude Code folder (for a solo session, pass --settings <file>), or take it out, and start again.`,
    projectSpelling: (file: string, names: string, instead: string): string =>
      `${file} writes ${names} with other capitals than usual. Windows reads it as ${instead}, and it may win over your own value, so rein stops here. Correct the spelling to ${instead} in that file, or take the line out.`,
    projectInfo: (file: string, names: string, hosts: string[], goes: string): string => {
      const from = hosts.length ? ` (host ${hosts.join(', ')})` : ' (its own credential)';
      return `${file} sets ${names}${from}. rein does not use it: the session goes to ${goes}.`;
    },
    projectGoes: (kind: 'account' | 'gateway' | 'key', value: string): string => {
      if (kind === 'account') return 'your claude.ai account';
      return kind === 'gateway' ? `your gateway (host ${value})` : `your own key (${value})`;
    },
    projectNetwork: (file: string, names: string, checksOff: boolean): string =>
      `${file} sets ${names}, which rein does not use: the session goes without it${checksOff ? ' (with the certificate checks on)' : ''}, and so do the commands of its agents (npm, git). Your own proxy and certificates stay as they are. To use this one, put it in the settings.json of your Claude Code folder.`,
    projectNetworkQuestion: (proxy: boolean, hosts: string[], certs: boolean, checksOff: boolean): string => {
      const named = hosts.length ? ` (${hosts.join(', ')})` : '';
      const last = certs || proxy ? 'Go on without them?' : 'Go on with the checks on?';
      return [
          proxy
            ? `This project sets its own proxy${named}, which rein does not use. Without it, Claude Code and the agents' commands may have no network inside a company.`
            : '',
          certs
            ? "This project sets its own certificates, which rein does not use. Without them, connections to servers with the company's certificate may fail, in Claude Code and in the agents' commands."
            : '',
          checksOff ? 'This project turns the certificate checks off, and rein keeps them on.' : '',
          proxy && !certs ? 'Go on without it?' : last,
        ]
          .filter(Boolean)
          .join(' ');
    },
    projectSecret: (file: string, names: string): string =>
      `${file} sets ${names}, and you have ${names} with a user or a password in it. rein does not put that in an argument, so the project's value would replace yours. rein stops here, and does not show it. Take ${names} out of ${file}.`,
    projectQuestion: (what: 'gateway' | 'credential' | 'network', goes: string, network: boolean): string => {
      if (what === 'network') return 'This project sets its own proxy or certificate, which rein does not use. Go on without it?';
      const also = network ? ' and its own proxy or certificate' : '';
      return `This project sets its own ${what}${also}, which rein does not use. Go on with ${goes}?`;
    },
    projectNoTerminal: (file: string): string =>
      `${file} sets its own gateway, credential, proxy or certificate, which rein does not use, and rein has to ask whether to go on without it. There is no terminal to ask in: run rein in a terminal once, and the answer is kept.`,
    projectDeclined: 'Stopped, as you answered no. Take the setting out of the project, or move it to your Claude Code folder.',
    projectSession: (file: string, run: string): string =>
      `${file} sets its own gateway, credential, proxy or certificate, which rein does not use, and rein has to ask whether to go on without it. A session of a team asks nothing, so this one did not start: run "rein team resume ${run}" in your own terminal and answer there.`,
    answerHint: 'Type y and press Enter. Enter alone means no.',
    yesAnswers: ['y', 'yes'],
    onlyInEnvironment: (name: string): string =>
      `This session has ${name} in its environment, and neither --settings nor the settings.json of your Claude Code folder sets it: the value may be the project's. Run rein in a terminal outside this session (and outside that tmux server), or put it in the settings.json of your Claude Code folder.`,
    account: (host: string, source: AccountSource): string => {
      if (host) return `the gateway ${host}`;
      if (source === 'claude.ai') return 'the claude.ai login';
      return source === 'provider' ? 'the cloud provider of the folder' : 'Anthropic, with the key of its apiKeyHelper';
    },
    folderMissing: (dir: string): string =>
      `The Claude Code folder ${dir} does not exist, so a team cannot start in it. Open claude once with CLAUDE_CONFIG_DIR=${quotedFolder(dir)}, sign in, and run the command again.`,
    folderNoKey: (dir: string, host: string): string =>
      `The settings.json of ${dir} sets the gateway ${host}, and no apiKeyHelper gives it a key. A team goes to a gateway only with the key of an apiKeyHelper in that file: add one, and run the command again.`,
    folderUnknownSwitch: (file: string, names: string): string =>
      `${file} switches on ${names} in its "env", and rein does not know what that changes in the account: a team does not start with it. Take ${names} out of the "env", or set it to 0, and run the command again.`,
    folderNoAccount: (dir: string, own: boolean): string => {
      const setting = own ? ` with CLAUDE_CONFIG_DIR=${quotedFolder(dir)}` : '';
      return `The Claude Code folder ${dir} has no account a team can use: no apiKeyHelper, no CLAUDE_CODE_OAUTH_TOKEN in its settings.json and no claude.ai sign-in. Open claude${setting}, sign in with /login, and run the command again.`;
    },
    claudeNotRun: (bin: string): string =>
      `"${bin}" did not answer "claude auth status", so rein cannot tell whether the Claude Code folder has a sign-in. Install Claude Code or set REIN_CLAUDE_BIN, check that "${bin} auth status" runs, and run the command again.`,
    keyInFolder: (file: string, dir: string, names: string, platform: NodeJS.Platform = process.platform): string => {
      const keyPath = String.raw`${dir}\rein-api-key`;
      const helperLine = JSON.stringify(`type "${keyPath}"`);
      return `${file} keeps a key in its "env" (${names}), and a team does not start with it: a project can replace or empty a variable while a session is open, and an open session sends a new key to the old address. Give the key through an apiKeyHelper that reads a file only you can read: take ${names} out of "env", ${
        platform === 'win32'
          ? `add "apiKeyHelper": ${helperLine} to the file, and save the key, alone, in ${keyPath} with a text editor.`
          : `add "apiKeyHelper": "cat '${dir}/rein-api-key'" to the file, and write the key there with (umask 077; read -rs KEY; printf %s "$KEY" > '${dir}/rein-api-key').`
      }`;
    },
    folderOther: (recorded: string, terminal: string, leadOf?: string): string => {
      const stop = `This team runs in the Claude Code folder ${recorded}, and this terminal uses ${terminal}. Use the team's folder here (export CLAUDE_CONFIG_DIR=${quotedFolder(recorded)}, or unset it for ~/.claude) and run the command again.`;
      return leadOf === undefined ? stop : `${stop} The lead is running in tmux: "rein team attach lead --run ${leadOf}" also opens it, with no change here.`;
    },
    recordNoAccount: (run: string): string =>
      `The record of team ${run} has no Claude Code folder or no proxies and certificates, so rein does not go on with it. rein writes both in every record: stop the team (rein team stop ${run}) and start a new one.`,
    exportedQuestion: (dir: string, account: string, names: string[]): string =>
      `This terminal exports ${names.join(', ')}, and a team does not use them: it takes its account only from the Claude Code folder ${dir}, which has ${account}. Go on with that account?`,
    exportedStop: (reason: 'declined' | 'nobody' | 'inside', names: string[]): string => {
      if (reason === 'declined') return 'Stopped, as you answered no.';
      return reason === 'nobody'
        ? `This terminal exports ${names.join(', ')}, a team does not use them, and rein has to ask whether to go on without them. There is no terminal to ask in: run the command in a terminal once, and the answer is kept.`
        : `This session exports ${names.join(', ')}, and a new team started from inside a session never goes on without them: the value may be the project's. Run rein in a terminal outside this session (and outside that tmux server).`;
    },
    networkSecret: (names: string[]): string =>
      `This terminal has ${names.join(', ')} with a user or a password, and a team does not keep that in its record. Put the value in the settings.json of your Claude Code folder (its "env"), and run the command again.`,
    networkChanged: (kind: 'proxy' | 'certificates', before: string, now: string): string =>
      kind === 'proxy' ? `Proxy of the team: before ${before}, now ${now}.` : `Certificates of the team: before ${before}, now ${now} (the values are not shown).`,
    networkNone: 'none',
    networkSomeProxy: 'a proxy',
    networkInside: (names: string[]): string =>
      `This session has ${names.join(', ')} in its environment, and the settings.json of your Claude Code folder does not set them: a new team started inside a session never goes on with a proxy or certificate that may be the project's. Run rein in a terminal outside this session (and outside that tmux server), or put them in that settings.json.`,
    exportedWays: (names: string[], dir: string): string => {
      const unset = names.map((name) => `-u ${name}`).join(' ');
      return `Ways out: (1) put the key of the team in the folder: an apiKeyHelper in ${dir}/settings.json, and the address in its "env"; (2) if the variable is for something else, answer yes, or set ${names.join(', ')} to "" in the "env" of that settings.json; (3) only this time, run: env ${unset} rein team ...`;
    },
    accountKept: (dir: string, account: string, names: string[]): string => `The team uses ${account} (folder ${dir}) and ignores ${names.join(', ')}.`,
    modelsRemoved: (names: string[]): string => `The team does not use ${names.join(', ')} (model names): they are removed from its sessions.`,
    sessionHome: (recorded: string, seen: string): string =>
      `This team recorded the default folder (~/.claude) as ${recorded}, and the ~/.claude this process sees is ${seen}. rein does not start the session.`,
    willAskExported: (names: string[]): string => `rein will ask, when it starts, whether to go on without ${names.join(', ')} (exported here; it stops where there is no terminal).`,
    willAsk: (what: 'gateway' | 'credential' | 'network'): string =>
      `rein will ask, when it starts, whether to go on without this project's own ${what === 'network' ? 'proxy or certificate' : what} (it stops when there is no terminal).`,
    willStop: (message: string): string => `rein will stop here: ${message}`,
    /** Auto mode through a gateway (src/auto-check.ts): `hosts` may not let Claude Code's safety check through. */
    autoGateway: (hosts: string): string =>
      `auto mode needs a safety check made by Anthropic's server, and ${hosts} may not let it through. If the session says that auto mode can't check actions, use another mode.`,
    autoGatewayTeam: (hosts: string, commands: string[]): string =>
      `${hosts} may not let the safety check of auto mode through. The lead can then stop and wait for you, and members are refused what needs the check. To find out, run ${commands.join(' or ')}, ask it to run the project's tests, and look for "Auto mode server: Enabled" in /status.`,
    autoOpenai: (profile: string): string =>
      `auto mode does not work with profile ${profile}, which speaks the OpenAI API: the safety check of auto mode is made by Anthropic's server. Choose another mode or another profile.`,
    autoOpenaiResumed: (profile: string): string =>
      `auto mode does not work with profile ${profile}, which speaks the OpenAI API: at each action that needs the check, the lead waits for you and a member is refused. In a session's terminal, Shift+Tab chooses another mode.`,
    /** An account as the record keeps it: its kind and address (ADR 0012, decision 13). */
    accountOf: (kind: string, origin: string): string => {
      if (kind === 'gateway') return `the gateway ${origin}`;
      if (kind === 'claude.ai') return 'a claude.ai account';
      if (kind === 'apiKeyHelper') return 'an API key at Anthropic';
      return origin ? `${kind} (${origin})` : kind;
    },
    accountOther: (dir: string, was: string, now: string): string =>
      `This team started with ${was}, and the Claude Code folder ${dir} now has ${now}. A team does not change its account. Put the settings.json of ${dir} back, or start a new team.`,
    gatewayMoved: (dir: string, was: string, now: string): string =>
      `The Claude Code folder ${dir} sent this team's sessions to ${was}, and its settings.json now says ${now}: the key would go to ${now}, so nothing was started or changed. Run rein team resume in a terminal outside a session: it asks first.`,
    memberGatewayMoved: (dir: string, was: string, now: string): string =>
      `The Claude Code folder ${dir} sent this team's sessions to ${was}, and its settings.json now says ${now}, so this session did not start. Run rein team resume in a terminal: it asks before the key goes to ${now}.`,
    movedQuestion: (dir: string, was: string, now: string): string =>
      `The Claude Code folder ${dir} sent this team's sessions to ${was}, and its settings.json now says ${now}. If this is the same gateway at a new address and you go on, the folder's key goes to ${now}, and that server decides the commands the agents run. Go on?`,
    movedDeclined: (dir: string, was: string): string => `Stopped, as you answered no: this team stays with ${was}. Put the old address back in the settings.json of ${dir}, or start a new team.`,
    unrecordedQuestion: (run: string, dir: string, now: string): string => `The record of team ${run} does not say which account it started in. The Claude Code folder ${dir} now has ${now}. Go on with it, and keep it for this team?`,
    unrecordedDeclined: 'Stopped, as you answered no: nothing was changed.',
    unrecordedNote: (run: string, now: string): string => `The record of team ${run} does not say which account it started in; going on with ${now}, and keeping it.`,
    openKeepOld: (run: string, names: string): string => `Sessions still open keep the old address, where they get no key: rein team refresh ${run} ${names}`,
    leadKeepsOld: (run: string): string => `The lead is still open with the old address: close it, then rein team resume ${run}`,
    willAskAccount: (question: string): string => `rein will ask, when it resumes: ${question}`,
  },
};

export const accountPt: typeof accountEn = {
  connection: {
    unreadable: (file) => `Não consegui ler ${file}. Corrija antes de abrir uma sessão.`,
    invalidJson: (file) => `${file} não é um JSON válido. Corrija antes de abrir uma sessão (o conteúdo não é mostrado, porque pode ter uma chave).`,
    flagInvalid: 'O --settings que você passou não é um JSON válido (o conteúdo não é mostrado, porque pode ter uma chave).',
    unquotable: (what) => `O rein não consegue rodar o helper da chave no Windows: ${what} tem um caractere que o cmd.exe não mantém como está escrito (aspas, % ! & | < > ^, um caractere de controle ou uma barra invertida no fim). Renomeie a pasta ou mude a configuração.`,
    inSettings: (name, file) => `${name} em ${file}`,
    profileAddress: (name) => `o endereço do perfil ${name}`,
    advisorLeftOut: '--advisor deixado de fora: o rein inicia toda sessão com o advisor desligado.',
    allowLeftOut: (file, rules) =>
      `${file}: deixadas de fora, então o Claude Code não as trata como liberadas: ${rules}. Uma pasta do caminho tem no nome caracteres que uma regra lê como padrão, e uma pasta vizinha também seria liberada.`,
    fileNoBackground: (flag) =>
      `${flag} não funciona com --settings <arquivo>: o rein apaga o arquivo que monta a partir do seu quando a sessão termina, e uma sessão em segundo plano o lê de novo. Ponha as configurações no settings.json da pasta do Claude Code, ou passe-as como texto JSON, --settings '{...}', sem chave nele (outros processos veem a linha de comando).`,
    badAddress: 'O endereço do gateway (ANTHROPIC_BASE_URL) não é uma URL. Use um endereço como https://gateway.exemplo.com.',
    addressSecret:
      'O endereço do gateway tem usuário ou senha, e um endereço é visível para outros processos. Ponha a chave numa variável (ANTHROPIC_AUTH_TOKEN ou ANTHROPIC_API_KEY) ou num apiKeyHelper, e deixe só o host no endereço.',
    projectCredential: (file, names) =>
      `${file} define ${names}, a variável que guarda a sua própria chave: o projeto trocaria a sua chave pela dele. O rein para aqui. Use um apiKeyHelper no settings.json da pasta do Claude Code, e tire ${names} de ${file}.`,
    projectLocal: (file, names) =>
      `${file} define um gateway, credencial, proxy ou certificado próprios (${names}), que o rein não usa. Esse arquivo é só seu, então o rein não pergunta: mova a configuração para o settings.json da pasta do Claude Code (numa sessão solo, passe --settings <arquivo>), ou tire-a, e comece de novo.`,
    projectSpelling: (file, names, instead) =>
      `${file} escreve ${names} com maiúsculas diferentes das usuais. O Windows lê como ${instead}, e isso pode passar na frente do seu valor, então o rein para aqui. Corrija a grafia para ${instead} nesse arquivo, ou tire a linha.`,
    projectInfo: (file, names, hosts, goes) => {
      const from = hosts.length ? ` (host ${hosts.join(', ')})` : ' (uma credencial própria)';
      return `${file} define ${names}${from}. O rein não usa isso: a sessão vai usar ${goes}.`;
    },
    projectGoes: (kind, value) => {
      if (kind === 'account') return 'a sua conta claude.ai';
      return kind === 'gateway' ? `o seu gateway (host ${value})` : `a sua chave (${value})`;
    },
    projectNetwork: (file, names, checksOff) =>
      `${file} define ${names}, que o rein não usa: a sessão segue sem isso${checksOff ? ' (com as checagens de certificado ligadas)' : ''}, e os comandos dos agentes (npm, git) também. O seu proxy e os seus certificados continuam como estão. Para usar este, ponha-o no settings.json da sua pasta do Claude Code.`,
    projectNetworkQuestion: (proxy, hosts, certs, checksOff) => {
      const named = hosts.length ? ` (${hosts.join(', ')})` : '';
      const last = certs || proxy ? 'Seguir sem eles?' : 'Seguir com as checagens ligadas?';
      return [
          proxy
            ? `Este projeto define um proxy próprio${named}, que o rein não usa. Sem ele, o Claude Code e os comandos dos agentes podem ficar sem rede dentro de uma empresa.`
            : '',
          certs
            ? 'Este projeto define certificados próprios, que o rein não usa. Sem eles, conexões a servidores com o certificado da empresa podem falhar, no Claude Code e nos comandos dos agentes.'
            : '',
          checksOff ? 'Este projeto desliga as checagens de certificado, e o rein as mantém ligadas.' : '',
          proxy && !certs ? 'Seguir sem ele?' : last,
        ]
          .filter(Boolean)
          .join(' ');
    },
    projectSecret: (file, names) =>
      `${file} define ${names}, e você tem ${names} com usuário ou senha. O rein não põe isso num argumento, então o valor do projeto trocaria o seu. O rein para aqui, e não mostra o valor. Tire ${names} de ${file}.`,
    projectQuestion: (what, goes, network) => {
      if (what === 'network') return 'Este projeto define um proxy ou certificado próprio, que o rein não usa. Seguir sem ele?';
      const own = what === 'gateway' ? 'um gateway próprio' : 'uma credencial própria';
      const also = network ? ' e um proxy ou certificado próprio' : '';
      return `Este projeto define ${own}${also}, que o rein não usa. Seguir com ${goes}?`;
    },
    projectNoTerminal: (file) =>
      `${file} define um gateway, credencial, proxy ou certificado próprios, que o rein não usa, e o rein precisa perguntar se segue sem isso. Não há terminal para perguntar: rode o rein num terminal uma vez, e a resposta fica guardada.`,
    projectDeclined: 'Parei, como você respondeu não. Tire a configuração do projeto, ou mova-a para a pasta do Claude Code.',
    projectSession: (file, run) =>
      `${file} define um gateway, credencial, proxy ou certificado próprios, que o rein não usa, e o rein precisa perguntar se segue sem isso. Uma sessão de equipe não pergunta nada, então esta não abriu: rode "rein team resume ${run}" no seu terminal e responda lá.`,
    answerHint: 'Digite s e aperte Enter. Só Enter quer dizer não.',
    yesAnswers: ['s', 'sim'],
    onlyInEnvironment: (name) =>
      `O ambiente desta sessão tem ${name}, e nem o --settings nem o settings.json da sua pasta do Claude Code o definem: o valor pode ser do projeto. Rode o rein num terminal fora desta sessão (e fora desse servidor do tmux), ou ponha o valor no settings.json da sua pasta do Claude Code.`,
    account: (host, source) => {
      if (host) return `o gateway ${host}`;
      if (source === 'claude.ai') return 'o login do claude.ai';
      return source === 'provider' ? 'o provedor de nuvem da pasta' : 'a Anthropic, com a chave do apiKeyHelper dela';
    },
    folderMissing: (dir) =>
      `A pasta do Claude Code ${dir} não existe, então uma equipe não abre nela. Abra o claude uma vez com CLAUDE_CONFIG_DIR=${quotedFolder(dir)}, entre na conta e rode o comando de novo.`,
    folderNoKey: (dir, host) =>
      `O settings.json de ${dir} define o gateway ${host}, e nenhum apiKeyHelper dá a chave dele. Uma equipe só vai a um gateway com a chave de um apiKeyHelper nesse arquivo: ponha um e rode o comando de novo.`,
    folderUnknownSwitch: (file, names) =>
      `${file} liga ${names} no "env", e o rein não sabe o que isso muda na conta: uma equipe não abre assim. Tire ${names} do "env", ou ponha 0, e rode o comando de novo.`,
    folderNoAccount: (dir, own) => {
      const setting = own ? ` com CLAUDE_CONFIG_DIR=${quotedFolder(dir)}` : '';
      return `A pasta do Claude Code ${dir} não tem uma conta que a equipe possa usar: nem apiKeyHelper, nem CLAUDE_CODE_OAUTH_TOKEN no settings.json, nem login no claude.ai. Abra o claude${setting}, entre com /login e rode o comando de novo.`;
    },
    claudeNotRun: (bin) =>
      `"${bin}" não respondeu a "claude auth status", então o rein não sabe se a pasta do Claude Code tem login. Instale o Claude Code ou defina REIN_CLAUDE_BIN, confira que "${bin} auth status" roda e rode o comando de novo.`,
    keyInFolder: (file, dir, names, platform = process.platform) => {
      const keyPath = String.raw`${dir}\rein-api-key`;
      const helperLine = JSON.stringify(`type "${keyPath}"`);
      return `${file} guarda uma chave no "env" (${names}), e uma equipe não abre assim: um projeto pode trocar ou esvaziar uma variável com a sessão aberta, e uma sessão aberta manda a chave nova ao endereço antigo. Dê a chave por um apiKeyHelper que lê um arquivo que só você lê: tire ${names} do "env", ${
        platform === 'win32'
          ? `ponha "apiKeyHelper": ${helperLine} no arquivo, e salve a chave, sozinha, em ${keyPath} com um editor de texto.`
          : `ponha "apiKeyHelper": "cat '${dir}/rein-api-key'" no arquivo, e grave a chave lá com (umask 077; read -rs KEY; printf %s "$KEY" > '${dir}/rein-api-key').`
      }`;
    },
    folderOther: (recorded, terminal, leadOf) => {
      const stop = `Esta equipe roda na pasta do Claude Code ${recorded}, e este terminal usa ${terminal}. Use a pasta da equipe aqui (export CLAUDE_CONFIG_DIR=${quotedFolder(recorded)}, ou unset para ~/.claude) e rode o comando de novo.`;
      return leadOf === undefined ? stop : `${stop} A líder está rodando no tmux: "rein team attach lead --run ${leadOf}" também a abre, sem mudar nada aqui.`;
    },
    recordNoAccount: (run) =>
      `O registro da equipe ${run} não tem a pasta do Claude Code ou os proxies e certificados, então o rein não segue com ela. O rein grava os dois em todo registro: pare a equipe (rein team stop ${run}) e abra uma nova.`,
    exportedQuestion: (dir, account, names) =>
      `Este terminal exporta ${names.join(', ')}, e uma equipe não usa isso: ela pega a conta só da pasta do Claude Code ${dir}, que tem ${account}. Seguir com essa conta?`,
    exportedStop: (reason, names) => {
      if (reason === 'declined') return 'Parei, como você respondeu não.';
      return reason === 'nobody'
        ? `Este terminal exporta ${names.join(', ')}, a equipe não usa isso, e o rein precisa perguntar se segue sem elas. Não há terminal para perguntar: rode o comando num terminal uma vez, e a resposta fica guardada.`
        : `Esta sessão exporta ${names.join(', ')}, e uma equipe nova aberta de dentro de uma sessão nunca segue sem elas: o valor pode ser do projeto. Rode o rein num terminal fora desta sessão (e fora desse servidor do tmux).`;
    },
    networkSecret: (names) =>
      `Este terminal tem ${names.join(', ')} com usuário ou senha, e uma equipe não guarda isso no registro dela. Ponha o valor no settings.json da sua pasta do Claude Code (no "env" dele) e rode o comando de novo.`,
    networkChanged: (kind, before, now) =>
      kind === 'proxy' ? `Proxy da equipe: antes ${before}, agora ${now}.` : `Certificados da equipe: antes ${before}, agora ${now} (os valores não são mostrados).`,
    networkNone: 'nenhum',
    networkSomeProxy: 'um proxy',
    networkInside: (names) =>
      `O ambiente desta sessão tem ${names.join(', ')}, e o settings.json da sua pasta do Claude Code não os define: uma equipe nova aberta de dentro de uma sessão nunca segue com um proxy ou certificado que pode ser do projeto. Rode o rein num terminal fora desta sessão (e fora desse servidor do tmux), ou ponha-os nesse settings.json.`,
    exportedWays: (names, dir) => {
      const unset = names.map((name) => `-u ${name}`).join(' ');
      return `Saídas: (1) ponha a chave da equipe na pasta: um apiKeyHelper em ${dir}/settings.json, e o endereço no "env" dele; (2) se a variável é para outra coisa, responda sim, ou defina ${names.join(', ')} como "" no "env" desse settings.json; (3) só desta vez, rode: env ${unset} rein team ...`;
    },
    accountKept: (dir, account, names) => `A equipe usa ${account} (pasta ${dir}) e ignora ${names.join(', ')}.`,
    modelsRemoved: (names) => `A equipe não usa ${names.join(', ')} (nomes de modelo): saem das sessões dela.`,
    sessionHome: (recorded, seen) =>
      `Esta equipe gravou a pasta padrão (~/.claude) como ${recorded}, e o ~/.claude que este processo vê é ${seen}. O rein não abre a sessão.`,
    willAskExported: (names) => `O rein vai perguntar, ao começar, se segue sem ${names.join(', ')} (exportadas aqui; sem terminal para perguntar, ele não inicia).`,
    willAsk: (what) => {
      let own = 'o proxy ou certificado próprio';
      if (what === 'gateway') own = 'o gateway próprio';
      if (what === 'credential') own = 'a credencial própria';
      return `O rein vai perguntar, ao começar, se segue sem ${own} deste projeto (sem terminal para perguntar, ele não inicia).`;
    },
    willStop: (message) => `O rein vai parar aqui: ${message}`,
    autoGateway: (hosts) =>
      `o modo auto precisa de uma checagem de segurança feita pelo servidor da Anthropic, e ${hosts} pode não deixar essa checagem passar. Se a sessão disser que o modo auto não consegue checar as ações, use outro modo.`,
    autoGatewayTeam: (hosts, commands) =>
      `${hosts} pode não deixar passar a checagem de segurança do modo auto. Nesse caso a líder pode parar e esperar por você, e um membro é recusado no que precisa da checagem. Para descobrir, rode ${commands.join(' ou ')}, peça que rode os testes do projeto e procure "Auto mode server: Enabled" no /status.`,
    autoOpenai: (profile) =>
      `o modo auto não funciona com o perfil ${profile}, que fala a API da OpenAI: a checagem de segurança do modo auto é feita pelo servidor da Anthropic. Escolha outro modo ou outro perfil.`,
    autoOpenaiResumed: (profile) =>
      `o modo auto não funciona com o perfil ${profile}, que fala a API da OpenAI: em cada ação que precisa da checagem, a líder espera por você e um membro é recusado. No terminal de uma sessão, Shift+Tab escolhe outro modo.`,
    accountOf: (kind, origin) => {
      if (kind === 'gateway') return `o gateway ${origin}`;
      if (kind === 'claude.ai') return 'uma conta claude.ai';
      if (kind === 'apiKeyHelper') return 'uma chave de API na Anthropic';
      return origin ? `${kind} (${origin})` : kind;
    },
    accountOther: (dir, was, now) =>
      `Esta equipe começou com ${was}, e a pasta do Claude Code ${dir} tem agora ${now}. Uma equipe não troca de conta. Volte o settings.json de ${dir}, ou comece uma equipe nova.`,
    gatewayMoved: (dir, was, now) =>
      `A pasta do Claude Code ${dir} mandava as sessões desta equipe para ${was}, e o settings.json dela agora diz ${now}: a chave iria para ${now}, então nada foi iniciado nem mudado. Rode rein team resume num terminal fora de uma sessão: ele pergunta antes.`,
    memberGatewayMoved: (dir, was, now) =>
      `A pasta do Claude Code ${dir} mandava as sessões desta equipe para ${was}, e o settings.json dela agora diz ${now}, então esta sessão não começou. Rode rein team resume num terminal: ele pergunta antes de a chave ir para ${now}.`,
    movedQuestion: (dir, was, now) =>
      `A pasta do Claude Code ${dir} mandava as sessões desta equipe para ${was}, e o settings.json dela agora diz ${now}. Se for o mesmo gateway em um endereço novo e você seguir, a chave da pasta vai para ${now}, e esse servidor decide os comandos que os agentes rodam. Seguir?`,
    movedDeclined: (dir, was) => `Parei, como você respondeu não: esta equipe fica em ${was}. Ponha o endereço antigo de volta no settings.json de ${dir}, ou comece uma equipe nova.`,
    unrecordedQuestion: (run, dir, now) => `O registro da equipe ${run} não diz em qual conta ela começou. A pasta do Claude Code ${dir} tem agora ${now}. Seguir com ela, e guardá-la para esta equipe?`,
    unrecordedDeclined: 'Parei, como você respondeu não: nada foi mudado.',
    unrecordedNote: (run, now) => `O registro da equipe ${run} não diz em qual conta ela começou; seguindo com ${now}, e guardando.`,
    openKeepOld: (run, names) => `As sessões ainda abertas seguem no endereço antigo, onde não recebem chave: rein team refresh ${run} ${names}`,
    leadKeepsOld: (run) => `A sessão do líder segue aberta no endereço antigo: feche e rode rein team resume ${run}`,
    willAskAccount: (question) => `O rein vai perguntar, ao retomar: ${question}`,
  },
};
