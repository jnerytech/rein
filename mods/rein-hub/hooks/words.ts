// What the hub writes on the screen, in English and in Brazilian Portuguese (ADR 0016): the team's language in a team,
// the one rein started the session with in a single one. Another language shows English, as rein's menus do. The columns
// have to fit 80 columns in both, so a word here is short. What goes into a session is elsewhere (pause.ts, shared/mail.ts).

import type { ResumeBlock } from '../shared/quota.js'
import type { WaitingReason } from '../shared/agent-state.js'
import type { MemberState } from '../types'

const EN = {
  team: 'team',
  lead: 'lead',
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
  /** What Claude Code's list of commands says of each of the hub's. */
  commands: {
    team: 'Show the rein team table above the prompt, or its one line',
    pause: 'Stop the work where it can go on later',
    hub: 'Show the details of this session above the prompt, or its one line',
  },
  noTeam: 'No rein team: REIN_TEAM_RUN is not set in this session.',
  opened: 'rein hub: opened.',
  closed: 'rein hub: closed.',
  updated: (age: string): string => `updated ${age}`,
  more: (n: number): string => `+${n} more`,
  contextOutOfDate: 'context out of date',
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

  waits: (name: string, time: string): string => `${name} waits for an answer, ${time}`,

  /** The hub of a single session. */
  compactOff: 'compact off',
  turns: (n: number): string => (n === 1 ? 'turn' : 'turns'),
}

export type Words = typeof EN

const PT: Words = {
  team: 'equipe',
  lead: 'líder',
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
    team: 'Mostra a tabela da equipe do rein acima do prompt, ou a linha dela',
    pause: 'Para o trabalho num ponto de onde dá para continuar depois',
    hub: 'Mostra os detalhes desta sessão acima do prompt, ou a linha dela',
  },
  noTeam: 'Nenhuma equipe do rein: REIN_TEAM_RUN não está definida nesta sessão.',
  opened: 'hub do rein: aberto.',
  closed: 'hub do rein: fechado.',
  updated: age => `atualizado há ${age}`,
  more: n => (n === 1 ? '+1 outro' : `+${n} outros`),
  contextOutOfDate: 'contexto desatualizado',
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

  waits: (name, time) => `${name} espera uma resposta há ${time}`,

  compactOff: 'compactação desligada',
  turns: n => (n === 1 ? 'turno' : 'turnos'),
}

export const wordsFor = (lang: string | undefined): Words => (/^pt(-|$)/i.test(lang ?? '') ? PT : EN)
