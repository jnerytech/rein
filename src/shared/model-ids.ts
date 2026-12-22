// The current Claude Code model id of each family, for `modelOverrides` (ADR 0018, section 2; ADR 0012, section 8).
// Claude Code needs it to know which model is behind a gateway's own name (context window, effort levels, display).
// Each release of rein updates this table; a profile that names a family sends the gateway's name through
// `ANTHROPIC_DEFAULT_<FAMILY>_MODEL`, which has no version, so an old table never changes the name that is sent.
export const MODEL_IDS = {
  opus: 'claude-opus-5-6',
  sonnet: 'claude-sonnet-5-6',
  haiku: 'claude-haiku-5-5',
  fable: 'claude-fable-5-2',
} as const;

/** Ids of an earlier generation that a settings file may still use: `rein profile import` reads them, nothing writes them. */
export const PREVIOUS_MODEL_IDS = {
  'claude-opus-5-5': 'opus',
  'claude-sonnet-5-5': 'sonnet',
} as const;
