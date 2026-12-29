// What the hub writes on the screen, in English and in Brazilian Portuguese (ADR 0016): the team's language in a team,
// the one rein started the session with in a single one. Another language shows English, as rein's menus do. The columns
// have to fit 80 columns in both, so a word here is short. What goes into a session is elsewhere (pause.ts, shared/mail.ts).

import type { ResumeBlock } from '../shared/quota.js'
import type { CurateAnswer } from '../shared/memory-progress.js'
import type { WaitingReason } from '../shared/agent-state.js'
import type { MemberState } from '../types'

const EN = {
  team: 'team',
  lead: 'lead',
  /** Under the lead's hub: how to leave it and how to come back, by where it runs (REIN_LEAD_PLACE). `way`: `/leave`, or the tmux keys. */
  leadPlace: {
    own: (way: string) => `${way}: go out, the team keeps working · back: rein team attach`,
    pane: (way: string) => `${way}: go out, the team keeps working · back: tmux attach`,
    terminal: () => 'Closing this terminal ends the lead · back: rein team resume',
  },
  /** What `/leave` answers the person. */
  leave: {
    own: (keys: string) => `rein: the lead goes on without this terminal. To come back: rein team attach. The tmux keys that detach: ${keys}.`,
    pane: (keys: string) => `rein: the lead goes on without this terminal. To come back: tmux attach. The tmux keys that detach: ${keys}.`,
    terminal: (resume: string) => `rein: this lead runs in this terminal, so it cannot go on without it. Type /exit, then: ${resume}. The members keep working.`,
    nothing: 'rein: tmux named no terminal on this session, so nothing changed. Leave with the keys: your tmux prefix (C-b unless you changed it), then d.',
    notTyped: (name: string): string => `rein: /${name} works only when you type it in the terminal.`,
  },
  active: (_n: number): string => 'active',
  up: 'up',
  busy: (_n: number): string => 'busy',
  stuck: (_n: number): string => 'stuck',
  exited: (_n: number): string => 'exited',
  removed: (_n: number): string => 'removed',
  stopped: 'stopped',
  total: 'total',
  sum: 'sum',
  totalsHidden: 'totals hidden',
  est: 'est.',
  /** What `/restart` answers the person. `leave` is what leaves the lead's session. */
  restart: {
    asked: 'rein: answer in your terminal: it asks what waits, then opens the lead again.',
    ending: 'rein: closing this session to open the lead again with the same conversation.',
    noRein: (leave: string): string => `rein: no rein waits in this terminal, so nothing ended. Leave with ${leave} and run rein team attach: it asks there.`,
    noReinHere: (resume: string): string => `rein: no rein waits for this lead, so nothing ended. Type /exit, then: ${resume}.`,
  },
  /** What Claude Code's list of commands says of each of the hub's. */
  commands: {
    team: 'rein: show the team table above the prompt, or its one line',
    pause: 'rein: stop the work where it can go on later',
    leave: 'rein: leave the lead running and go back to your terminal',
    restart: 'rein: open the lead again, same conversation, with what changed',
    curate: "rein: look after this project's memory now",
    hub: "rein: show this session's details above the prompt, or its one line",
  },
  /** Said once where the person has a command of the hub's name, which stays theirs. */
  renamed: (theirs: string, reins: string): string => `rein: you have your own ${theirs}. rein's is ${reins}.`,
  /** What `/pause` answers the person; what it hands the session is in pause.ts. */
  pause: {
    team: 'rein: pausing the team.',
    teamShare: 'rein: pausing the team, with a handoff to share. The lead asks before anything is pushed.',
    solo: 'rein: pausing this session.',
    notBegun: (name: string): string => `rein: the pause did not begin. Type /${name} again.`,
    notTyped: (name: string): string => `rein: /${name} is for the person to type. Nothing was done.`,
    usage: (name: string): string => `Usage: /${name} [--share]. Nothing was done.`,
    usageSolo: (name: string): string => `Usage: /${name}. Nothing was done.`,
    shareSolo: 'rein: --share is for a team. Nothing was done: ask in words for a branch to go on elsewhere.',
    leadSolo: (resume: string): string => `rein: outside a team the lead writes no note. \`rein --lead ${resume}\` opens this conversation again.`,
  },
  noticeGivenUp: (file: string): string => `rein: a notice for the lead could not be sent and was given up: ${file}`,
  noTeam: 'No rein team: REIN_TEAM_RUN is not set in this session.',
  opened: 'rein hub: opened.',
  closed: 'rein hub: closed.',
  updated: (age: string): string => `updated ${age}`,
  more: (n: number): string => `+${n} more`,
  contextOutOfDate: 'context out of date',
  otherModels: (names: string): string => `not the chosen model: ${names} (/model there)`,
  states: {
    busy: 'busy', idle: 'idle', starting: 'starting', waiting: 'waiting', error: 'error', stuck: 'stuck', exited: 'exited',
    stopped: 'stopped', removed: 'removed', unknown: '?',
  } as Record<MemberState, string>,
  /** Why a member on another program waits, as `waitingWords` says it in `rein team status`. */
  waitingFor: { person: 'asks a person', 'rate-limit': 'rate limit', provider: 'provider' } as Record<WaitingReason, string>,

  hMember: 'member',
  hPersona: 'persona',
  hBranch: 'branch',
  hProgram: 'program',
  hProfile: 'account',
  hState: 'state',
  hCtx: 'ctx',
  hTokens: 'tokens',
  hCompact: 'compact',
  hCompactions: 'compacted',
  hModel: 'model',
  hEffort: 'effort',
  hCost: 'cost',
  hTurns: 'turns',
  hTools: 'tools',
  hOut: 'out',
  hAge: 'age',
  hLast: 'last',
  hIn: 'in',
  hCacheWrite: 'cache wr',
  hCacheRead: 'cache rd',

  /** Where a session compacts. */
  on: (at: string): string => `on · @${at}`,
  off: 'off',
  auto: 'auto',
  left: 'left',
  ago: (time: string): string => `${time} ago`,

  calls: 'model calls',
  callsOver: 'over the stop',
  callsPaused: 'paused',

  stopLevel: 'stop level',
  held: 'held',
  resetsIn: (time: string): string => `resets in ${time}`,
  windowReset: (why: string): string => `window reset, ${why}`,
  notResumed: (why: string): string => `not resumed: ${why}`,
  notResumedYet: 'not resumed yet',
  blocked: {
    spent: 'the limit in dollars was reached',
    manual: 'manual resume',
    resumes: 'automatic resumes used up',
    recent: 'resumed less than 30 min ago',
    wait: 'the wait for the reset was too long',
  } as Record<ResumeBlock, string>,

  /** The line of a run that looks after the memory, and what `/curate` answers. */
  memory: {
    name: 'memory',
    looking: (dealt: number, items: number): string => `curating, ${dealt} of ${items}`,
    reviewing: 'reviewing',
    failed: 'the run failed',
    noLook: 'the curator did not look: rein memory status',
    done: (facts: number, discarded: number): string => {
      const word = facts === 1 ? 'fact' : 'facts'
      return facts || discarded ? `${facts} ${word} added, ${discarded} discarded` : 'nothing changed'
    },
    left: (n: number, command: string): string => `${n} ${n === 1 ? 'waits' : 'wait'} for you: ${command}`,
    notStarted: 'rein: the look at the memory did not start. In a terminal: rein memory curate.',
    answers: {
      started: 'rein: looking after the memory. The line above the prompt says how far it is.',
      nothing: 'rein: nothing in the memory waits for a look.',
      often: 'rein: it was started from sessions three times today already. In a terminal: rein memory curate.',
      quota: "rein: the team is near or over its quota limit, so this waits.",
      running: 'rein: it is looking after the memory already.',
    } as Record<CurateAnswer, string>,
  },

  waits: (name: string, time: string): string => `${name} waits for an answer, ${time}`,

  /** The hub of a single session. */
  compactOff: 'compact off',
  turns: (n: number): string => (n === 1 ? 'turn' : 'turns'),
}

export type Words = typeof EN

const PT: Words = {
  team: 'equipe',
  lead: 'líder',
  leadPlace: {
    own: (way: string) => `${way}: sair, a equipe continua trabalhando · voltar: rein team attach`,
    pane: (way: string) => `${way}: sair, a equipe continua trabalhando · voltar: tmux attach`,
    terminal: () => 'Fechar este terminal encerra a líder · voltar: rein team resume',
  },
  leave: {
    own: (keys: string) => `rein: a líder continua sem este terminal. Para voltar: rein team attach. As teclas do tmux que desconectam: ${keys}.`,
    pane: (keys: string) => `rein: a líder continua sem este terminal. Para voltar: tmux attach. As teclas do tmux que desconectam: ${keys}.`,
    terminal: (resume: string) => `rein: esta líder roda neste terminal, então não continua sem ele. Digite /exit e depois: ${resume}. Os membros continuam trabalhando.`,
    nothing: 'rein: o tmux não apontou um terminal nesta sessão, então nada mudou. Saia pelas teclas: o prefixo do seu tmux (C-b, se você não mudou) e depois d.',
    notTyped: (name: string): string => `rein: /${name} só funciona quando você o digita no terminal.`,
  },
  restart: {
    asked: 'rein: responda no seu terminal: ele pergunta o que está esperando e depois abre a líder de novo.',
    ending: 'rein: fechando esta sessão para abrir a líder de novo, na mesma conversa.',
    noRein: (leave: string): string => `rein: nenhum rein espera neste terminal, então nada foi encerrado. Saia com ${leave} e rode rein team attach: ele pergunta lá.`,
    noReinHere: (resume: string): string => `rein: nenhum rein espera por esta líder, então nada foi encerrado. Digite /exit e depois: ${resume}.`,
  },
  active: n => (n === 1 ? 'ativo' : 'ativos'),
  up: 'no ar',
  busy: n => (n === 1 ? 'ocupado' : 'ocupados'),
  stuck: n => (n === 1 ? 'travado' : 'travados'),
  exited: n => (n === 1 ? 'saiu' : 'saíram'),
  removed: n => (n === 1 ? 'removido' : 'removidos'),
  stopped: 'parada',
  total: 'total',
  sum: 'soma',
  totalsHidden: 'totais ocultos',
  est: 'est.',
  commands: {
    team: 'rein: mostra a tabela da equipe acima do prompt, ou a linha dela',
    pause: 'rein: pausa o trabalho num ponto de onde dá para continuar depois',
    leave: 'rein: deixar a líder rodando e voltar ao seu terminal',
    restart: 'rein: abrir a líder de novo, na mesma conversa, com o que mudou',
    curate: 'rein: cuida da memória deste projeto agora',
    hub: 'rein: mostra os detalhes desta sessão acima do prompt, ou a linha dela',
  },
  renamed: (theirs: string, reins: string): string => `rein: você tem o seu próprio ${theirs}. O do rein é ${reins}.`,
  pause: {
    team: 'rein: pausando a equipe.',
    teamShare: 'rein: pausando a equipe, com um handoff para compartilhar. A líder pergunta antes de qualquer push.',
    solo: 'rein: pausando esta sessão.',
    notBegun: (name: string): string => `rein: a pausa não começou. Digite /${name} de novo.`,
    notTyped: (name: string): string => `rein: só uma pessoa pode digitar /${name}. Nada foi feito.`,
    usage: (name: string): string => `Uso: /${name} [--share]. Nada foi feito.`,
    usageSolo: (name: string): string => `Uso: /${name}. Nada foi feito.`,
    shareSolo: 'rein: --share é para uma equipe. Nada foi feito: peça em palavras um branch para continuar em outro lugar.',
    leadSolo: resume => `rein: fora de uma equipe, a líder não escreve nota. \`rein --lead ${resume}\` abre esta conversa de novo.`,
  },
  noticeGivenUp: file => `rein: um aviso para a líder não pôde ser enviado, e o rein desistiu dele: ${file}`,
  noTeam: 'Nenhuma equipe do rein: REIN_TEAM_RUN não está definida nesta sessão.',
  opened: 'hub do rein: aberto.',
  closed: 'hub do rein: fechado.',
  updated: age => `atualizado há ${age}`,
  more: n => (n === 1 ? '+1 outro' : `+${n} outros`),
  contextOutOfDate: 'contexto desatualizado',
  otherModels: names => `não é o modelo escolhido: ${names} (/model lá)`,
  states: {
    busy: 'ocupado', idle: 'ocioso', starting: 'iniciando', waiting: 'esperando', error: 'erro', stuck: 'travado', exited: 'saiu',
    stopped: 'parado', removed: 'removido', unknown: '?',
  },
  // Short: a time follows ("limitado · 40s"), and the column takes 18 characters.
  waitingFor: { person: 'pergunta', 'rate-limit': 'limitado', provider: 'provedor' },

  hMember: 'membro',
  hPersona: 'persona',
  hBranch: 'branch',
  hProgram: 'programa',
  hProfile: 'conta',
  hState: 'estado',
  hCtx: 'ctx',
  hTokens: 'tokens',
  hCompact: 'compacta',
  hCompactions: 'compactou',
  hModel: 'modelo',
  hEffort: 'effort',
  hCost: 'custo',
  hTurns: 'turnos',
  hTools: 'ferr.',
  hOut: 'saída',
  hAge: 'idade',
  hLast: 'última',
  hIn: 'entrada',
  hCacheWrite: 'cache grav.',
  hCacheRead: 'cache lido',

  // Without a word for "on": the figure says it, and the column has to fit 80 columns beside longer words than English has.
  on: at => `@${at}`,
  off: 'não',
  auto: 'auto',
  left: 'livre',
  ago: time => `há ${time}`,

  calls: 'chamadas ao modelo',
  callsOver: 'passou da parada',
  callsPaused: 'em pausa',

  stopLevel: 'nível de parada',
  held: 'retida',
  resetsIn: time => `renova em ${time}`,
  windowReset: why => `janela renovada, ${why}`,
  notResumed: why => `não retomada: ${why}`,
  notResumedYet: 'ainda não retomada',
  blocked: {
    spent: 'limite em dólares atingido',
    manual: 'retomada manual',
    resumes: 'retomadas automáticas esgotadas',
    recent: 'retomada há menos de 30 min',
    wait: 'a espera pela renovação foi longa demais',
  },

  memory: {
    name: 'memória',
    looking: (dealt, items) => `curando, ${dealt} de ${items}`,
    reviewing: 'revisando',
    failed: 'a execução falhou',
    noLook: 'o curador não olhou: rein memory status',
    done: (facts, discarded) => {
      const added = facts === 1 ? 'fato adicionado' : 'fatos adicionados'
      const gone = discarded === 1 ? 'descartado' : 'descartados'
      return facts || discarded ? `${facts} ${added}, ${discarded} ${gone}` : 'nada mudou'
    },
    left: (n, command) => `${n} ${n === 1 ? 'espera' : 'esperam'} por você: ${command}`,
    notStarted: 'rein: o cuidado da memória não começou. Num terminal: rein memory curate.',
    answers: {
      started: 'rein: cuidando da memória. A linha acima do prompt diz em que ponto está.',
      nothing: 'rein: nada na memória espera por uma olhada.',
      often: 'rein: as sessões já iniciaram isso três vezes hoje. Num terminal: rein memory curate.',
      quota: 'rein: a equipe está perto ou acima do limite de cota, então isso espera.',
      running: 'rein: ele já está cuidando da memória.',
    },
  },

  waits: (name, time) => `${name} espera uma resposta há ${time}`,

  compactOff: 'compactação desligada',
  turns: n => (n === 1 ? 'turno' : 'turnos'),
}

export const wordsFor = (lang: string | undefined): Words => (/^pt(-|$)/i.test(lang ?? '') ? PT : EN)
