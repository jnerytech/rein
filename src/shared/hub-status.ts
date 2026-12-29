/**
 * `<run>/hub/status.json`: what the rein hub writes of a team, for `rein team status --json` and `rein mcp` (ADR 0020, section 3).
 * A member can write this file, so reading it checks the type and range of every field and the pattern of every name, and leaves
 * out what fails. Pure: no Node or DOM imports, only `./x.js` siblings, so the rein hub uses a copy (ADR 0001).
 */

/** Raised only for a change an older reader would misread. */
export const HUB_STATUS_VERSION = 1;

/** A file larger than this is not read. */
export const MAX_HUB_STATUS_BYTES = 256 * 1024;

const MAX_SESSIONS = 256;
const MAX_TIME = Date.parse('2100-01-01T00:00:00Z');
const MAX_TOKENS = 100_000_000;
const MAX_COST_USD = 1_000_000;

/**
 * The patterns of the names that are shown (ADR 0020, section 3). A value outside its pattern is not shown: a name is text a
 * member can write, and none of these may hold a space, a control character or start a path.
 */
export const RUN_NAME = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,128}$/;
export const MEMBER_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
/**
 * A model is shown only in a known form, since what a record names may be an address, a path or an ARN with an account
 * number: an alias; a Claude id, also as Bedrock or Vertex write it; or a known family behind a gateway, with its vendor.
 * A dot is taken only as a version's, before one or two digits and once in a part (no host name and no IP address passes),
 * and no run of nine digits (no account number). Gateways write some names with capitals.
 */
export const MODEL_NAME = new RegExp(
  String.raw`^(?!.{101})(?!.*\d{9})(?:` +
    'default|best|opus|sonnet|haiku|fable|opusplan' +
    String.raw`|(?:(?:anthropic|bedrock|vertex_ai)/)?(?:(?:us-gov|us|eu|apac|jp|au|global)\.)?(?:anthropic\.)?claude(?:-[a-z0-9]+(?:\.\d{1,2}(?!\d))?)+(?:@\d{8})?(?::\d{1,2})?` +
    '|(?:(?:openai|anthropic|google|x-ai|z-ai|moonshotai|minimax|mistralai|meta-llama|deepseek|qwen|nvidia)/)?' +
    String.raw`(?:gpt|o[1-9]|codex|gemini|gemma|grok|glm|qwen|deepseek|kimi|mistral|mixtral|llama|minimax)(?:\d+(?:\.\d{1,2}(?!\d))?)?(?:-[a-z0-9]+(?:\.\d{1,2}(?!\d))?)*` +
    String.raw`)(?:\[1m\])?$`,
  'i',
);
export const EFFORT_NAME = /^[a-z]{1,16}$/;
export const BRANCH_NAME = /^\w[\w./-]{0,199}$/;

const STATES = ['busy', 'idle', 'waiting', 'error', 'stuck', 'starting', 'exited', 'stopped', 'removed', 'unknown'] as const;

export interface HubStatusSession {
  /** `lead`, or a member's name. */
  name: string;
  state: (typeof STATES)[number];
  /** Epoch milliseconds the state began. */
  stateSince?: number;
  model?: string;
  /** The session runs a model in no form that is shown. */
  modelHidden?: true;
  /** `model` is not the one the session was to run, which is this; `byHand`: the person typed `/model`. */
  chosenModel?: string;
  byHand?: true;
  effort?: string;
  branch?: string;
  /** Tokens in the context window, and its size. */
  contextTokens?: number;
  contextLimit?: number;
  /** Estimated cost, at the price table's rates. */
  costUsd?: number;
  /** A gateway whose cost is not measured. */
  costUnknown?: true;
  /** Some response used a model with no known price. */
  hasUnknownPrice?: true;
}

export interface HubStatus {
  version: number;
  run: string;
  /** Epoch milliseconds of the figures. */
  at: number;
  sessions: HubStatusSession[];
}

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const named = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value);
const within = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
const count = (value: unknown, max: number): value is number => within(value, max) && Number.isInteger(value);

/** A change of model is said only with both names in a known form. */
function modelChange(input: Fields): Pick<HubStatusSession, 'chosenModel' | 'byHand'> {
  if (!named(input.chosenModel, MODEL_NAME) || !named(input.model, MODEL_NAME)) return {};
  return { chosenModel: input.chosenModel, ...(input.byHand === true ? { byHand: true as const } : {}) };
}

function parseSession(input: unknown): HubStatusSession | undefined {
  if (!isObject(input) || !named(input.name, MEMBER_NAME)) return undefined;
  const state = STATES.find((one) => one === input.state);
  if (state === undefined) return undefined;
  return {
    name: input.name,
    state,
    ...(within(input.stateSince, MAX_TIME) ? { stateSince: input.stateSince } : {}),
    ...(named(input.model, MODEL_NAME) ? { model: input.model } : {}),
    ...((typeof input.model === 'string' && input.model !== '' && !MODEL_NAME.test(input.model)) || input.modelHidden === true ? { modelHidden: true as const } : {}),
    ...modelChange(input),
    ...(named(input.effort, EFFORT_NAME) ? { effort: input.effort } : {}),
    ...(named(input.branch, BRANCH_NAME) ? { branch: input.branch } : {}),
    ...(count(input.contextTokens, MAX_TOKENS) ? { contextTokens: input.contextTokens } : {}),
    ...(count(input.contextLimit, MAX_TOKENS) ? { contextLimit: input.contextLimit } : {}),
    ...(within(input.costUsd, MAX_COST_USD) ? { costUsd: input.costUsd } : {}),
    ...(input.costUnknown === true ? { costUnknown: true as const } : {}),
    ...(input.hasUnknownPrice === true ? { hasUnknownPrice: true as const } : {}),
  };
}

/** What a status file holds that can be shown; undefined when it is not a status file of this version. */
export function parseHubStatus(input: unknown): HubStatus | undefined {
  if (!isObject(input) || input.version !== HUB_STATUS_VERSION || !named(input.run, RUN_NAME) || !within(input.at, MAX_TIME) || !Array.isArray(input.sessions)) return undefined;
  const sessions = input.sessions.slice(0, MAX_SESSIONS).flatMap((one) => parseSession(one) ?? []);
  return { version: HUB_STATUS_VERSION, run: input.run, at: input.at, sessions };
}
