/**
 * The request of Claude Code (the Anthropic format) turned into the request rein sends to an OpenAI gateway (ADR 0019, section 5).
 * A pure function with an allow-list: it reads only the fields below, so a field that Claude Code adds later is dropped and the
 * gateway never sees one that rein did not choose. It fetches nothing and opens no connection.
 */
import { IMAGE_OMITTED, NO_OUTPUT, type OpenAIMessage, type OpenAIRequest, type OpenAITool, type OpenAIToolCall, type OpenAIToolChoice, type ReasoningField, type TranslatorOptions } from './types.js';

type Json = Record<string, unknown>;

/** Text blocks and messages that hold several parts are joined with a blank line. */
const JOIN = '\n\n';

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * The text of a `content` that is a string or a list of blocks: text blocks as they are, an image (a `source` of any kind, nothing
 * fetched) as the marker, every other block dropped. Empty text is dropped.
 */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (block.type === 'text' && typeof block.text === 'string' && block.text !== '') parts.push(block.text);
    else if (block.type === 'image') parts.push(IMAGE_OMITTED);
  }
  return parts.join(JOIN);
}

/** A tool result as a `tool` message: the text of its content, with `Error: ` before it when `is_error` is true. */
function toolMessage(block: Json): OpenAIMessage {
  const text = textOf(block.content) || NO_OUTPUT;
  return { role: 'tool', tool_call_id: typeof block.tool_use_id === 'string' ? block.tool_use_id : '', content: block.is_error === true ? `Error: ${text}` : text };
}

/** The `tool_use` blocks of an assistant message as `tool_calls`; the arguments are the input as JSON text. */
function toolCalls(blocks: unknown[]): OpenAIToolCall[] {
  const calls: OpenAIToolCall[] = [];
  for (const block of blocks) {
    if (!isRecord(block) || block.type !== 'tool_use' || typeof block.name !== 'string') continue;
    calls.push({ id: typeof block.id === 'string' ? block.id : '', type: 'function', function: { name: block.name, arguments: JSON.stringify(isRecord(block.input) ? block.input : {}) } });
  }
  return calls;
}

/** Adds a user message, joined to the one before it when that is a user message too (some templates need the roles to alternate). */
function pushUser(out: OpenAIMessage[], text: string): void {
  const last = out.at(-1);
  if (last?.role === 'user') last.content = `${last.content}${JOIN}${text}`;
  else out.push({ role: 'user', content: text });
}

/**
 * The reasoning of an assistant message: the text of its `thinking` blocks that are not signed. A signature is Claude's, over
 * reasoning of its own, which no other gateway gets; what came from an OpenAI gateway has none (`stream.ts`).
 */
function reasoningOf(blocks: unknown[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (!isRecord(block) || block.type !== 'thinking' || (block.signature ?? '') !== '') continue;
    if (typeof block.thinking === 'string' && block.thinking !== '') parts.push(block.thinking);
  }
  return parts.join(JOIN);
}

function convertAssistant(out: OpenAIMessage[], content: unknown, field: ReasoningField | undefined): void {
  const written = typeof content === 'string' ? [{ type: 'text', text: content }] : [];
  const blocks = Array.isArray(content) ? content : written;
  const text = textOf(blocks.filter((block) => isRecord(block) && block.type === 'text'));
  const calls = toolCalls(blocks);
  // An assistant message that only thought has nothing to send.
  if (text === '' && calls.length === 0) return;
  const reasoning = field === undefined ? '' : reasoningOf(blocks);
  out.push({ role: 'assistant', content: text === '' ? null : text, ...(calls.length ? { tool_calls: calls } : {}), ...(reasoning === '' ? {} : { [field as ReasoningField]: reasoning }) });
}

function convertUser(out: OpenAIMessage[], content: unknown): void {
  if (!Array.isArray(content)) {
    const text = textOf(content);
    if (text !== '') pushUser(out, text);
    return;
  }
  // The results come first, right after the assistant message that called the tools, then the user's own text of the turn.
  for (const block of content) if (isRecord(block) && block.type === 'tool_result') out.push(toolMessage(block));
  const text = textOf(content.filter((block) => !(isRecord(block) && block.type === 'tool_result')));
  if (text !== '') pushUser(out, text);
}

function convertMessage(out: OpenAIMessage[], message: Json, field: ReasoningField | undefined): void {
  // `user`, and a `system` in the middle (Claude Code sends some for a model it does not know): both are a user message.
  if (message.role === 'assistant') convertAssistant(out, message.content, field);
  else convertUser(out, message.content);
}

/** The custom tools, with the three fields the OpenAI format has; a tool of another type is dropped. */
function toolsOf(tools: unknown): OpenAITool[] {
  if (!Array.isArray(tools)) return [];
  const out: OpenAITool[] = [];
  for (const tool of tools) {
    if (!isRecord(tool) || typeof tool.name !== 'string') continue;
    if (tool.type !== undefined && tool.type !== 'custom') continue;
    out.push({
      type: 'function',
      function: { name: tool.name, ...(typeof tool.description === 'string' ? { description: tool.description } : {}), parameters: isRecord(tool.input_schema) ? tool.input_schema : { type: 'object', properties: {} } },
    });
  }
  return out;
}

function toolChoiceOf(choice: unknown): OpenAIToolChoice | undefined {
  if (!isRecord(choice)) return undefined;
  if (choice.type === 'auto') return 'auto';
  if (choice.type === 'any') return 'required';
  if (choice.type === 'none') return 'none';
  if (choice.type === 'tool' && typeof choice.name === 'string') return { type: 'function', function: { name: choice.name } };
  return undefined;
}

/** The tools and what the request says about calling them; nothing when there is no tool to call. */
function toolFields(source: Json): Pick<OpenAIRequest, 'tools' | 'tool_choice' | 'parallel_tool_calls'> {
  const tools = toolsOf(source.tools);
  if (tools.length === 0) return {};
  const choice = toolChoiceOf(source.tool_choice);
  const oneAtATime = isRecord(source.tool_choice) && source.tool_choice.disable_parallel_tool_use === true;
  return { tools, ...(choice !== undefined ? { tool_choice: choice } : {}), ...(oneAtATime ? { parallel_tool_calls: false as const } : {}) };
}

/** The numbers and the stop texts the request gives the model, those that are of the right type. */
function samplingFields(source: Json): Pick<OpenAIRequest, 'max_tokens' | 'temperature' | 'top_p' | 'stop'> {
  const stop = Array.isArray(source.stop_sequences) ? source.stop_sequences.filter((item): item is string => typeof item === 'string' && item !== '') : [];
  return {
    ...(isNumber(source.max_tokens) ? { max_tokens: source.max_tokens } : {}),
    ...(isNumber(source.temperature) ? { temperature: source.temperature } : {}),
    ...(isNumber(source.top_p) ? { top_p: source.top_p } : {}),
    ...(stop.length ? { stop } : {}),
  };
}

/** The model a request goes to: its own name when the profile has it, else the profile's default. */
export function modelOf(request: unknown, options: TranslatorOptions): string {
  const model = isRecord(request) ? request.model : undefined;
  return typeof model === 'string' && options.models.includes(model) ? model : options.model;
}

/**
 * The OpenAI request for a request of Claude Code. Anything that is not a request gives an empty conversation: the gateway answers.
 * With `reasoning`, each assistant message takes its reasoning back under that name; without it, none does.
 */
export function toOpenAI(request: unknown, options: TranslatorOptions, reasoning?: ReasoningField): OpenAIRequest {
  const source: Json = isRecord(request) ? request : {};
  const messages: OpenAIMessage[] = [];
  const system = textOf(source.system);
  if (system !== '') messages.push({ role: 'system', content: system });
  if (Array.isArray(source.messages)) for (const message of source.messages) if (isRecord(message)) convertMessage(messages, message, reasoning);

  return {
    model: modelOf(source, options),
    messages,
    ...toolFields(source),
    ...samplingFields(source),
    stream: true,
    stream_options: { include_usage: true },
    ...(options.thinking === undefined ? {} : { chat_template_kwargs: { enable_thinking: options.thinking } }),
  };
}
