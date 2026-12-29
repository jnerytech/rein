/** The texts of `rein bring` (ADR 0036, section 3). A kind is written as it is typed, in every language. */
import type { Message } from '../message.js';

const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

export const bringEn = {
  bring: {
    usage: 'Usage: rein bring [add | remove] <kind> <name>',
    menu: 'What comes in from outside',
    in: (folder: string): string => `From your own setup, the isolated sessions of ${folder} get:`,
    nothingIn: (folder: string): string => `The isolated sessions of ${folder} get nothing from your own setup.`,
    out: 'These stay out:',
    nothing: (folder: string): string => `You have nothing of your own that could come into the isolated sessions of ${folder}.`,
    add: 'To bring one in, with its name in quotes where it has blanks:',
    remove: 'To take one out:',
    state: {
      guard: 'a guard',
      undecided: 'a guard, on until you decide',
      everyone: 'for everyone',
      changed: 'the original changed since it was copied',
      gone: 'the original is not there any more',
      program: 'a program with your access',
      address: 'an address the session talks to',
      lines: (count: number): string => counted(count, 'line', 'lines'),
      broken: (why: string): string => `does not work here: ${why}`,
      opencode: 'goes to members on opencode too, so to their provider',
    },
    variables: (names: string): string => `While a hook or a plugin of yours is in, these variables of yours pass too: ${names}.`,
    added: (kind: string, name: string): Message => ({ mark: 'done', title: `The ${kind} ${name} is in. Isolated sessions that start from now on have it.` }),
    already: (kind: string, name: string): Message => ({ title: `The ${kind} ${name} is in already. Nothing was changed.` }),
    broken: (why: string): string => `It does not work there: ${why}.`,
    removed: (kind: string, name: string): Message => ({ mark: 'done', title: `The ${kind} ${name} is out. Isolated sessions that start from now on do not have it.` }),
    unprotected: 'As a guard, it no longer protects them.',
    notIn: (kind: string, name: string): Message => ({ title: `The ${kind} ${name} is not in. Nothing was changed.` }),
    badKind: (word: string, kinds: readonly string[]): string => `"${word}" is no kind of thing to bring. The kinds: ${kinds.join(', ')}.`,
    unknown: (kind: string, name: string): Message => ({ mark: 'failed', title: `You have no ${kind} called ${name}.`, next: [{ say: 'See what there is:', commands: ['rein bring'] }] }),
    copy: (kind: string): string => `rein cannot copy a ${kind} yet.`,
    connectors: 'The connectors of your claude.ai account stay out; a session started with --with-my-setup has them.',
    notKept: (folder: string): Message => ({ mark: 'failed', title: 'rein could not keep the list, so nothing was changed.', text: [`It belongs in ${folder}, which has to be yours, with no link and outside the repository.`] }),
    pick: 'Bring one in, or take one out',
    does: { add: 'Enter brings it in', remove: 'Enter takes it out' },
    screen: {
      title: "This session starts with the project's setup only.",
      broken: 'Does not work here',
      guards: 'Comes in, since it protects you',
      kept: 'Comes in, since you brought it',
      cited: 'The project names it, but it is out',
      rest: 'Stays out',
      kinds: { hook: 'hook', plugin: 'plugin', server: 'server', instructions: 'instructions' } as Partial<Record<string, string>>,
      when: (event: string, matcher: string): string => {
        const command = matcher === 'Bash';
        if (event === 'PreToolUse') return command ? 'before each command' : 'before an action';
        if (event === 'PostToolUse' || event === 'PostToolUseFailure') return command ? 'after each command' : 'after an action';
        if (event === 'UserPromptSubmit') return 'when you send a message';
        return event === 'Stop' ? 'when a reply ends' : `at ${event}`;
      },
      markServer: 'the server it uses is out: mark it too in "Choose one by one"',
      serverStays: 'the server it uses does not start here',
      count: {
        hook: (n: number): string => counted(n, 'hook', 'hooks'),
        plugin: (n: number): string => counted(n, 'plugin', 'plugins'),
        server: (n: number): string => counted(n, 'server', 'servers'),
        skill: (n: number): string => counted(n, 'skill', 'skills'),
        'account-skill': (n: number): string => `${counted(n, 'skill', 'skills')} of your claude.ai account`,
        agent: (n: number): string => counted(n, 'agent', 'agents'),
        command: (n: number): string => counted(n, 'command', 'commands'),
        'claude-md': (_: number): string => 'your CLAUDE.md',
        instructions: (_: number): string => 'your instructions to rein',
      },
      connectors: 'claude.ai connectors (they do not come into an isolated session)',
      pluginServers: 'servers that come inside plugins (they do not come into an isolated session)',
      above: (title: string, count: number): string => `${title}: ${count}, listed above`,
      question: 'What do you bring into this project? It is for you alone.',
      later: 'To change it later: rein bring',
      onlyGuards: (guards: number, kept: number): string => {
        if (guards === 0) return kept ? 'Only what I brought' : "Only the project's setup";
        return guards === 1 ? 'Only my guard' : 'Only my guards';
      },
      withCited: (guards: number, names: readonly string[]): string => {
        const named = names.length === 1 ? names[0]! : `the ${names.length} named`;
        if (guards === 0) return `Bring ${named}`;
        return `${guards === 1 ? 'The guard' : 'The guards'} and ${named}`;
      },
      choose: 'Choose one by one',
      own: 'Use all that is mine, not isolated, this time',
      escape: 'decide next time',
      mark: 'Mark what comes into this project. It is for you alone.',
      passes: (names: string): string => `With a hook or a plugin of yours, these variables of yours pass: ${names}.`,
      instructionsFor: (persona: string | undefined): string => (persona === undefined ? 'your instructions to rein for every persona' : `your instructions to rein for the ${persona}`),
      passing: (guards: number, variables: number): string => `${guards === 1 ? 'With it' : 'With them'}, ${counted(variables, 'variable', 'variables')} of yours ${variables === 1 ? 'passes' : 'pass'}; see which in "Choose one by one".`,
      passingNamed: (variables: number): string => `With a plugin of yours, ${counted(variables, 'variable', 'variables')} of yours ${variables === 1 ? 'passes' : 'pass'}; see which in "Choose one by one".`,
      unmarking: 'An unmarked guard stops protecting you in this project.',
      unprotected: (names: string): string => `No longer protects you in this project: ${names}.`,
      noConnectors: 'Sessions here do not have the connectors of your claude.ai account.',
      lastTime: 'rein will not ask again here. To bring something in: rein bring',
    },
  },
};

export const bringPt: typeof bringEn = {
  bring: {
    usage: 'Uso: rein bring [add | remove] <tipo> <nome>',
    menu: 'O que entra de fora',
    in: (folder) => `Da sua própria configuração, as sessões isoladas de ${folder} recebem:`,
    nothingIn: (folder) => `As sessões isoladas de ${folder} não recebem nada da sua própria configuração.`,
    out: 'Estes ficam de fora:',
    nothing: (folder) => `Você não tem nada seu que possa entrar nas sessões isoladas de ${folder}.`,
    add: 'Para trazer um, com o nome entre aspas quando tiver espaços:',
    remove: 'Para tirar um:',
    state: {
      guard: 'uma proteção',
      undecided: 'uma proteção, ligada até você decidir',
      everyone: 'para todos',
      changed: 'o original mudou desde a cópia',
      gone: 'o original não está mais lá',
      program: 'um programa com o seu acesso',
      address: 'um endereço com o qual a sessão conversa',
      lines: (count) => counted(count, 'linha', 'linhas'),
      broken: (why) => `não funciona aqui: ${why}`,
      opencode: 'vai também aos membros no opencode, e assim ao provedor deles',
    },
    variables: (names) => `Enquanto um hook ou um plugin seu estiver dentro, estas variáveis suas passam junto: ${names}.`,
    added: (kind, name) => ({ mark: 'done', title: `O ${kind} ${name} está dentro. As sessões isoladas que abrirem daqui para a frente o têm.` }),
    already: (kind, name) => ({ title: `O ${kind} ${name} já está dentro. Nada foi mudado.` }),
    broken: (why) => `Ele não funciona lá: ${why}.`,
    removed: (kind, name) => ({ mark: 'done', title: `O ${kind} ${name} está fora. As sessões isoladas que abrirem daqui para a frente não o têm.` }),
    unprotected: 'Como proteção, ele não protege mais essas sessões.',
    notIn: (kind, name) => ({ title: `O ${kind} ${name} não está dentro. Nada foi mudado.` }),
    badKind: (word, kinds) => `"${word}" não é um tipo que se possa trazer. Os tipos: ${kinds.join(', ')}.`,
    unknown: (kind, name) => ({ mark: 'failed', title: `Você não tem ${kind} chamado ${name}.`, next: [{ say: 'Veja o que há:', commands: ['rein bring'] }] }),
    copy: (kind) => `O rein ainda não consegue copiar um ${kind}.`,
    connectors: 'Os conectores da sua conta do claude.ai ficam de fora; uma sessão aberta com --with-my-setup os tem.',
    notKept: (folder) => ({ mark: 'failed', title: 'O rein não conseguiu guardar a lista, então nada foi mudado.', text: [`Ela fica em ${folder}, que precisa ser sua, sem link e fora do repositório.`] }),
    pick: 'Traga um, ou tire um',
    does: { add: 'Enter traz', remove: 'Enter tira' },
    screen: {
      title: 'Esta sessão começa só com a configuração do projeto.',
      broken: 'Não funciona aqui',
      guards: 'Entra, porque protege você',
      kept: 'Entra, porque você trouxe',
      cited: 'O projeto cita, mas está fora',
      rest: 'Fica fora',
      kinds: { hook: 'hook', plugin: 'plugin', server: 'servidor', instructions: 'instruções' },
      when: (event, matcher) => {
        const command = matcher === 'Bash';
        if (event === 'PreToolUse') return command ? 'antes de cada comando' : 'antes de uma ação';
        if (event === 'PostToolUse' || event === 'PostToolUseFailure') return command ? 'depois de cada comando' : 'depois de uma ação';
        if (event === 'UserPromptSubmit') return 'quando você envia uma mensagem';
        return event === 'Stop' ? 'quando uma resposta termina' : `em ${event}`;
      },
      markServer: 'o servidor que ele usa está fora: marque-o também em "Escolher um por um"',
      serverStays: 'o servidor que ele usa não inicia aqui',
      count: {
        hook: (n) => counted(n, 'hook', 'hooks'),
        plugin: (n) => counted(n, 'plugin', 'plugins'),
        server: (n) => counted(n, 'servidor', 'servidores'),
        skill: (n) => counted(n, 'skill', 'skills'),
        'account-skill': (n) => `${counted(n, 'skill', 'skills')} da sua conta do claude.ai`,
        agent: (n) => counted(n, 'agente', 'agentes'),
        command: (n) => counted(n, 'comando', 'comandos'),
        'claude-md': () => 'seu CLAUDE.md',
        instructions: () => 'suas instruções ao rein',
      },
      connectors: 'conectores do claude.ai (não entram em sessão isolada)',
      pluginServers: 'servidores que vêm dentro de plugins (não entram em sessão isolada)',
      above: (title, count) => `${title}: ${count}, na lista acima`,
      question: 'O que trazer para este projeto? Vale só para você.',
      later: 'Para mudar depois: rein bring',
      onlyGuards: (guards, kept) => {
        if (guards === 0) return kept ? 'Só o que eu já trouxe' : 'Só a configuração do projeto';
        return guards === 1 ? 'Só a minha proteção' : 'Só as minhas proteções';
      },
      withCited: (guards, names) => {
        const named = names.length === 1 ? `o ${names[0]!}` : `os ${names.length} citados`;
        if (guards === 0) return `Trazer ${named}`;
        return `${guards === 1 ? 'A proteção' : 'As proteções'} e ${named}`;
      },
      choose: 'Escolher um por um',
      own: 'Usar tudo o que é meu, sem isolamento, desta vez',
      escape: 'decidir na próxima vez',
      mark: 'Marque o que entra neste projeto. Vale só para você.',
      passes: (names) => `Com um hook ou plugin seu, passam estas variáveis suas: ${names}.`,
      instructionsFor: (persona) => (persona === undefined ? 'suas instruções ao rein para todas as personas' : `suas instruções ao rein para a persona ${persona}`),
      passing: (guards, variables) => `Com ${guards === 1 ? 'ela' : 'elas'} ${variables === 1 ? 'passa' : 'passam'} ${counted(variables, 'variável sua', 'variáveis suas')}; veja quais em "Escolher um por um".`,
      passingNamed: (variables) => `Com um plugin seu ${variables === 1 ? 'passa' : 'passam'} ${counted(variables, 'variável sua', 'variáveis suas')}; veja quais em "Escolher um por um".`,
      unmarking: 'Uma proteção desmarcada deixa de proteger você neste projeto.',
      unprotected: (names) => `Deixa de proteger você neste projeto: ${names}.`,
      noConnectors: 'As sessões daqui não têm os conectores da sua conta do claude.ai.',
      lastTime: 'O rein não pergunta mais aqui. Para trazer algo: rein bring',
    },
  },
};
