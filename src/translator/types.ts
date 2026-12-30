/**
 * The few shapes of the Anthropic and the OpenAI formats that rein's local translator reads and writes (ADR 0019, section 7). Not the
 * whole formats: a field that is not named here is never read, so it is never passed on (the allow-list of section 5). Types only.
 */

/** What the translator is told about a profile: its own small type, not `Profile` (ADR 0019, step 1). */
export interface TranslatorOptions {
  /** The gateway's default model: the name sent when the request names one the profile does not have. */
  model: string;
  /** Every model name the profile has (`REIN_MODEL_*` and the default), sent as they are. */
  models: readonly string[];
  /** `REIN_THINKING`: ask the model to reason (`on`, true) or not to (`off`, false). Without the line rein says nothing and the gateway decides. */
  thinking?: boolean;
}

/** The text that takes the place of an image (ADR 0019, section 5): the model is not told more. */
export const IMAGE_OMITTED = '[an image was omitted]';

/** The text of a `tool_result` that has none: many commands print nothing, and a gateway may refuse an empty `content`. */
export const NO_OUTPUT = '[no output]';

/** The names OpenAI gateways give the model's reasoning, in their answers and in the messages they take back. */
export type ReasoningField = 'reasoning_content' | 'reasoning';

/** One message of the OpenAI chat format, as rein sends it. */
export type OpenAIMessage =
  | { role: 'system' | 'user'; content: string }
  // The reasoning goes back only to a gateway that refused a request without it (`server.ts`).
  | { role: 'assistant'; content: string | null; tool_calls?: OpenAIToolCall[]; reasoning_content?: string; reasoning?: string }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface OpenAIToolCall {
  id: string;
  type: 'function';
  function: { name: string; /** JSON text. */ arguments: string };
}

export interface OpenAITool {
  type: 'function';
  function: { name: string; description?: string; parameters: unknown };
}

export type OpenAIToolChoice = 'auto' | 'required' | 'none' | { type: 'function'; function: { name: string } };

/** The request rein sends to an OpenAI gateway: always a stream that asks for the usage chunk. */
export interface OpenAIRequest {
  model: string;
  messages: OpenAIMessage[];
  tools?: OpenAITool[];
  tool_choice?: OpenAIToolChoice;
  parallel_tool_calls?: false;
  max_tokens?: number;
  temperature?: number;
  top_p?: number;
  stop?: string[];
  stream: true;
  stream_options: { include_usage: true };
  chat_template_kwargs?: { enable_thinking: boolean };
}
