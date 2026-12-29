import type { MemoryProgress } from '../shared/memory-progress.js'

/** Where a member stands right now. */
/** `waiting` and `error` are only said of a member on another program (ADR 0021). */
export type MemberState = 'busy' | 'idle' | 'waiting' | 'error' | 'stuck' | 'starting' | 'exited' | 'stopped' | 'removed' | 'unknown'

/** A session answers with `running` and was to run `chosen`; `byHand` is a `/model` of the person's. */
export type ModelChange = { chosen: string; running: string; byHand?: true }

/** One row of the hub: a member, or the lead (`isLead`). */
export type HubRow = {
  otherModel?: ModelChange
  name: string
  persona: string
  session: string
  isLead: boolean
  /** The session's account: its profile, `empresa-a (gateway.example.com)` (ADR 0018), or the team's login when it has none (`claude.ai`). Name and host only. */
  profile?: string
  /** The program of a member that does not run on Claude Code: its row comes from its state file (ADR 0021). */
  program?: 'opencode' | 'another program'
  /** Why it waits, with the state `waiting`, and when its provider is tried again. */
  waitingFor?: 'person' | 'rate-limit' | 'provider'
  retryAt?: number
  /** True for the row of the session this mod runs in. */
  isSelf: boolean
  /** Set on the lead's row when this session's own file carries the lead's name: the hub that delivers mail (ADR 0021). */
  isLeadHere?: true
  state: MemberState
  /** Raw status from `sessions/*.json` when it is neither busy nor idle (e.g. `waiting`). */
  rawStatus?: string
  /** Epoch ms the state began (the session file's `statusUpdatedAt`), when known. */
  stateSince?: number
  /** Tokens in the live context window (last main-chain response's input + cache). */
  contextTokens?: number
  /** The model's context window: what the tokens column shows, and what ctx is measured against unless compact is 'on'. */
  contextLimit?: number
  /** How the session compacts: 'on' at compactAt, 'off', or 'auto' (Claude Code decides; not in the registry). */
  compact?: 'on' | 'off' | 'auto'
  /** The token count it compacts at: the engine's effective threshold for this session, else the registry's setting. */
  compactAt?: number
  /** compactAt is the engine's effective threshold, not the registry's setting (which lands a little lower). */
  isCompactExact?: boolean
  /** Times the session auto-compacted so far (not `/compact`), from its transcript. */
  compactions?: number
  /** Completed turns, tool calls and output tokens of the main conversation. */
  turns?: number
  tools?: number
  outTokens?: number
  /** When the session first started (its transcript's first entry, or the engine's for this session). */
  sessionStartedAt?: number
  model?: string
  effort?: string
  /** The member's git branch (ADR 0005), when its record has a worktree. */
  branch?: string
  /** Estimated USD over the session's transcript and its subagents. */
  costUsd?: number
  /** True when some response used a model with no known price. */
  hasUnknownPrice?: boolean
  /**
   * True for a session on a profile of an OpenAI gateway (ADR 0019, section 9), or a member on another program that used
   * tokens its program has no cost for: its cost is not measured, so `costUsd` is left out.
   */
  costUnknown?: true
  /** Last tool the main chain called, and when (epoch ms). */
  lastTool?: string
  lastToolAt?: number
  /** Length of the last finished turn, ms. */
  lastTurnMs?: number
  /** Epoch ms of the last transcript entry. */
  lastActivityAt?: number
  /** The project context changed since the session started, and it is up with the old one. */
  isContextOutOfDate?: boolean
}

/** What the hub draws; refreshed by a timer. */
export type HubRateLimit = {
  kind: string
  /** 0 to 100. */
  percentUsed: number
  resetsAt?: number
}

/** What the team used of one model, over every session's transcript and its subagents. */
export type HubModelUse = {
  /** As the table names it: "opus-5-6". */
  model: string
  input: number
  output: number
  /** Cache writes, the 5 min and 1 h ones together. */
  cacheWrite: number
  cacheRead: number
  /** Estimated USD. */
  usd: number
  /** True when the model has no known price: the cost is at a fallback's rates. */
  hasUnknownPrice?: boolean
  /** The line of another program (ADR 0021): its own figures, with no input or cache counts. `model` is its name. */
  isProgram?: true
  /** True when every response of this model came from a session whose cost is not measured: `usd` holds only what was measured, here nothing. */
  costUnknown?: true
}

/** The team's quota limit (ADR 0013), as rein's watcher recorded it. */
export type HubQuota = {
  /** The highest level of the windows. */
  level: 'ok' | 'resuming' | 'warn' | 'checkpoint' | 'checkpointed' | 'stopped'
  /** One per window with a limit: the share of the window the team used (absent without a fresh reading), and when it resets. */
  windows: { window: '5h' | '7d'; limit: number; pct?: number; resetsAt?: number }[]
  /** The ceiling in dollars and what the team spent of it (absent before the watcher looked); `partial`: not all of it is counted. */
  usd?: { ceiling: number; spent?: number; partial?: true; stopped?: true }
  /** The latest reset of the windows that hold the team; absent for a team that is free or that the user stopped. */
  heldUntil?: number
  /** Why that reset did not resume the team, as rein's watcher wrote it. */
  blocked?: 'spent' | 'manual' | 'resumes' | 'recent' | 'wait'
}

/** A session that passed the model-call stop of a turn (ADR 0014), and whether it is paused after three in a row. */
export type HubCallsOver = { name: string; at: number; paused: boolean }

/** A member that has waited for a person's answer longer than the hub lets pass, and since when. */
export type HubWait = { name: string; since: number }

/** The waits going on, by member: since when the hub sees each, and whether the lead was told. */
export type HubWaits = Record<string, { since: number; isTold: boolean }>

export type HubSnapshot = {
  run: string
  team: string
  /** The team's language, which the hub writes in; absent when the run could not be read. */
  lang?: string
  /** The team's default profile, as a row's `profile`; absent without one. */
  profile?: string
  /** Members allowed at once (`dynamic.max`), absent in a fixed team. */
  max?: number
  /** The account's rate-limit windows (five_hour, seven_day): the same for every session. */
  rateLimits?: HubRateLimit[]
  /** The team's own quota limit, absent when the run has none. */
  quota?: HubQuota
  /** The sessions that passed the model-call stop, absent when none did. */
  callsOver?: HubCallsOver[]
  /** The members that have waited too long for an answer, the longest first. */
  waits?: HubWait[]
  /** The run's auto-compact in tokens, 'off', or absent (the registry does not say). */
  autocompact?: number | 'off'
  stoppedAt?: string
  rows: HubRow[]
  /** What the whole team used, per model, removed members included. Empty until a response is written. */
  models: HubModelUse[]
  /** Epoch ms of this snapshot. */
  at: number
  /** Why the run could not be read, when it could not. */
  error?: string
}

/** A run that looks after the memory, and the time it is drawn against. */
export type HubMemory = { run: MemoryProgress; at: number }

/** What the solo hub draws: one session's own figures, from the engine. */
export type SoloSnapshot = {
  /** The session's language, when rein told it. */
  lang?: string
  /** As the table names it: "opus-5-6". */
  model: string
  /** The effort the session started with, when rein knows it. */
  effort?: string
  /** The account it runs in: `acme (host:443)`, `claude.ai`, `gateway host`; when rein knows it. */
  account?: string
  /** True when rein says the cost of this session is not measured (a gateway of the OpenAI API): the hub shows a dash, not `costUsd`. */
  costUnknown?: true
  /** Input tokens of the last response: what the context holds. */
  contextTokens?: number
  /** The model's own window. */
  window: number
  /** Where Claude Code compacts, when auto-compact is on. */
  compactAt?: number
  /** Whether auto-compact is on, off, or not read yet. */
  compact: 'on' | 'off' | 'unknown'
  /** Estimated USD of the session so far. */
  costUsd?: number
  /** Prompts sent this session. */
  turns: number
  /** The account's rate-limit windows; none off a subscription. */
  rateLimits?: HubRateLimit[]
  /** Epoch ms of this reading. */
  at: number
}

declare module 'claude-code' {
  interface PluginState {
    'rein-hub': {
      snapshot: Shaped<HubSnapshot | null>
      /** The time the hub draws relative times against, moved each second while the table or the details are open. */
      clock: Shaped<number>
      /** What /team last asked for, the table or the one line; null until then. */
      isTableOpen: boolean | null
      /** The solo session's figures (a session with no team). */
      solo: Shaped<SoloSnapshot | null>
      /** Whether /hub has the solo details open, in place of the line. */
      isSoloOpen: boolean
      /** This session was seen as the team's lead: it stays it after a rename and a reload of the hub. */
      isLead: boolean
      /** The members that wait for a person's answer: since when, and whether the lead was told. */
      waits: Shaped<HubWaits>
      /** The changes of model the lead was told of, as `name:model`. */
      toldModels: Shaped<string[]>
      /** The run that looks after the project's memory, now or minutes ago. */
      memory: Shaped<HubMemory | null>
      /** While the solo readings fail: when the last good one was, and when this failure was. */
      soloLost: { since: number; at: number } | null
    }
  }
}
