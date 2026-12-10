/** Where a member stands right now. */
export type MemberState = 'busy' | 'idle' | 'starting' | 'exited' | 'stopped' | 'removed' | 'unknown'

/** One row of the hub: a member, or the coordinator (`isCoordinator`). */
export type HubRow = {
  name: string
  persona: string
  session: string
  isCoordinator: boolean
  /** True for the row of the session this mod runs in. */
  isSelf: boolean
  state: MemberState
  /** Raw status from `sessions/*.json` when it is neither busy nor idle (e.g. `waiting`). */
  rawStatus?: string
  /** Epoch ms the state began (the session file's `statusUpdatedAt`), when known. */
  stateSince?: number
  /** Tokens in the live context window (last main-chain response's input + cache). */
  contextTokens?: number
  /** What contextTokens is measured against: the run's auto-compact, or the model's window when off. */
  contextLimit?: number
  model?: string
  effort?: string
  /** Estimated USD over the session's transcript and its subagents. */
  costUsd?: number
  /** True when some response used a model with no known price. */
  hasUnknownPrice?: boolean
  /** Last tool the main chain called, and when (epoch ms). */
  lastTool?: string
  lastToolAt?: number
  /** Length of the last finished turn, ms. */
  lastTurnMs?: number
  /** Epoch ms of the last transcript entry. */
  lastActivityAt?: number
}

/** What the pane and the band draw; refreshed by a timer. */
export type HubSnapshot = {
  run: string
  team: string
  /** Members allowed at once (`dynamic.max`), absent in a fixed team. */
  max?: number
  /** The run's auto-compact in tokens, 'off', or absent (the registry does not say). */
  autocompact?: number | 'off'
  stoppedAt?: string
  rows: HubRow[]
  /** Epoch ms of this snapshot. */
  at: number
  /** Why the run could not be read, when it could not. */
  error?: string
}

declare module 'claude-code' {
  interface PluginState {
    'rein-hub': {
      snapshot: Shaped<HubSnapshot | null>
    }
  }
}
