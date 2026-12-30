import { describe, expect, it } from 'vitest';
import { TranslatorLimit } from '../../src/translator/sse.js';
import { collectMessage, toAnthropicEvents, type AnthropicEvent, type StreamOptions } from '../../src/translator/stream.js';

// ADR 0019, section 6 and step 2: the answer of an OpenAI gateway as Anthropic events. The chunks have the structure the
// real gateway of step 0 sends (and no text of it): `id`, `name` and `type` in the first piece of a call only, `index` in
// every piece, the arguments in many pieces, `role`, `reasoning_content` and `content` as delta fields, no `event:` lines,
// `[DONE]` at the end, the usage in a last chunk whose `choices` is empty.

let counter = 0;
const OPTIONS: StreamOptions = { model: 'nemotron', newId: () => `n${++counter}` };

type Piece = Record<string, unknown>;
const chunk = (delta: Piece, finish: string | null = null): string => JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] });
const usage = (prompt: number, completion: number): string => JSON.stringify({ id: 'c1', choices: [], usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion } });
const piece = (index: number | undefined, extra: Piece = {}, args?: string): Piece => ({
  ...(index === undefined ? {} : { index }),
  ...extra,
  ...(args === undefined ? {} : { function: { ...(extra.function as object | undefined), arguments: args } }),
});
const call = (index: number | undefined, id: string, name: string, args: string): Piece => ({ ...(index === undefined ? {} : { index }), id, type: 'function', function: { name, arguments: args } });
const START = (id: string, name: string, index: number | null = 0): Piece => ({ ...(index === null ? {} : { index }), id, type: 'function', function: { name, arguments: '' } });

async function* source(items: (string | Error)[]): AsyncGenerator<string> {
  for (const item of items) {
    if (item instanceof Error) throw item;
    yield item;
  }
}
const run = async (items: (string | Error)[], options: Partial<StreamOptions> = {}): Promise<AnthropicEvent[]> => {
  const out: AnthropicEvent[] = [];
  for await (const event of toAnthropicEvents(source(items), { ...OPTIONS, ...options })) out.push(event);
  return out;
};
const types = (events: AnthropicEvent[]): string[] => events.map((e) => (e.type === 'content_block_start' ? `start:${e.content_block.type}` : e.type));
const last = <T>(items: T[]): T => items[items.length - 1]!;
const errorOf = (events: AnthropicEvent[]) => {
  const event = last(events);
  if (event.type !== 'error') throw new Error(`the last event is ${event.type}`);
  return event.error;
};
const toolUses = (events: AnthropicEvent[]): { id: string; name: string; json: string }[] => {
  const out: { id: string; name: string; json: string }[] = [];
  for (const event of events) {
    if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') out[event.index] = { id: event.content_block.id, name: event.content_block.name, json: '' };
    if (event.type === 'content_block_delta' && event.delta.type === 'input_json_delta') out[event.index]!.json += event.delta.partial_json;
  }
  return out.filter(Boolean);
};
const stopReason = (events: AnthropicEvent[]): string | undefined => {
  const delta = events.find((e) => e.type === 'message_delta');
  return delta?.type === 'message_delta' ? delta.delta.stop_reason : undefined;
};

/**
 * The rules of the protocol document: `message_start` first; one open block at a time with rising indexes, each block
 * started, given deltas of its own kind and stopped; the end is `message_delta` then `message_stop`, or an `error` with no
 * `message_stop` at all. The one thing a failure of the gateway may leave is a block that is still open.
 */
function protocolProblems(events: AnthropicEvent[]): string[] {
  const problems: string[] = [];
  if (events[0]?.type !== 'message_start') problems.push('message_start is not first');
  let open: { index: number; kind: string } | undefined;
  let next = 0;
  let ended = false;
  events.forEach((event, i) => {
    if (ended) problems.push(`${event.type} after the end`);
    switch (event.type) {
      case 'message_start':
        if (i !== 0) problems.push('a second message_start');
        break;
      case 'content_block_start':
        if (open) problems.push('a block starts while another is open');
        if (event.index !== next) problems.push(`index ${event.index}, expected ${next}`);
        open = { index: event.index, kind: event.content_block.type };
        next++;
        break;
      case 'content_block_delta': {
        const kind = { text_delta: 'text', thinking_delta: 'thinking', input_json_delta: 'tool_use' }[event.delta.type];
        if (!open || open.index !== event.index || open.kind !== kind) problems.push('a delta outside its block');
        break;
      }
      case 'content_block_stop':
        if (!open || open.index !== event.index) problems.push('a stop outside its block');
        open = undefined;
        break;
      case 'message_delta':
        if (open) problems.push('message_delta with a block open');
        if (events[i + 1]?.type !== 'message_stop' || i + 2 !== events.length) problems.push('message_delta is not followed by message_stop at the end');
        break;
      case 'message_stop':
        if (events[i - 1]?.type !== 'message_delta') problems.push('message_stop without message_delta');
        ended = true;
        break;
      case 'error':
        if (i !== events.length - 1) problems.push('error is not last');
        ended = true;
        break;
    }
  });
  const hasStop = events.some((e) => e.type === 'message_stop');
  const hasError = events.some((e) => e.type === 'error');
  if (hasStop === hasError) problems.push('the stream has both a message_stop and an error, or neither');
  return problems;
}
async function ok(items: (string | Error)[], options: Partial<StreamOptions> = {}): Promise<AnthropicEvent[]> {
  const events = await run(items, options);
  expect(protocolProblems(events)).toEqual([]);
  return events;
}

describe('text and thinking', () => {
  it('streams text as one block, and an empty first content opens nothing', async () => {
    const events = await ok([chunk({ role: 'assistant', content: '' }), chunk({ content: 'Hel' }), chunk({ content: 'lo' }), chunk({}, 'stop'), usage(10, 2), '[DONE]']);
    expect(types(events)).toEqual(['message_start', 'start:text', 'content_block_delta', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']);
    expect(events.filter((e) => e.type === 'content_block_delta').map((e) => (e.type === 'content_block_delta' && e.delta.type === 'text_delta' ? e.delta.text : ''))).toEqual(['Hel', 'lo']);
    expect(stopReason(events)).toBe('end_turn');
  });

  it('starts with message_start: a made-up msg_ id and the profile model', async () => {
    const events = await ok([chunk({ content: 'a' }, 'stop'), '[DONE]']);
    expect(events[0]).toMatchObject({ type: 'message_start', message: { id: expect.stringMatching(/^msg_n\d+$/), model: 'nemotron', role: 'assistant', content: [], stop_reason: null } });
  });

  it('sends message_start before it reads the first chunk', async () => {
    let read = false;
    async function* late(): AsyncGenerator<string> {
      read = true;
      yield chunk({ content: 'a' }, 'stop');
    }
    const events = toAnthropicEvents(late(), OPTIONS);
    expect((await events.next()).value).toMatchObject({ type: 'message_start' });
    expect(read).toBe(false);
  });

  it.each(['reasoning_content', 'reasoning'])('streams %s as a thinking block, then text as the next one', async (field) => {
    const events = await ok([chunk({ role: 'assistant', [field]: 'let me ' }), chunk({ [field]: 'see' }), chunk({ content: 'Done.' }), chunk({}, 'stop'), '[DONE]']);
    expect(types(events)).toEqual(['message_start', 'start:thinking', 'content_block_delta', 'content_block_delta', 'content_block_stop', 'start:text', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']);
    expect(events.filter((e) => e.type === 'content_block_start').map((e) => (e.type === 'content_block_start' ? e.index : -1))).toEqual([0, 1]);
    expect(events.find((e) => e.type === 'content_block_delta')).toMatchObject({ delta: { type: 'thinking_delta', thinking: 'let me ' } });
  });

  it('tells the name the gateway gives the reasoning', async () => {
    const names: string[] = [];
    await ok([chunk({ reasoning_content: 'a' }), chunk({ reasoning: 'b' }), chunk({ content: 'c' }), chunk({ reasoning_content: '' }), chunk({}, 'stop'), '[DONE]'], { onReasoning: (name) => names.push(name) });
    expect(names).toEqual(['reasoning_content', 'reasoning']);
  });

  it('allows reasoning with no text', async () => {
    const events = await ok([chunk({ reasoning_content: 'hmm' }), chunk({}, 'stop'), '[DONE]']);
    expect(types(events)).toEqual(['message_start', 'start:thinking', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']);
  });

  it('reads only the first choice', async () => {
    const both = JSON.stringify({ choices: [{ index: 0, delta: { content: 'kept' }, finish_reason: null }, { index: 1, delta: { content: 'IGNORED' }, finish_reason: 'stop' }] });
    const events = await ok([both, chunk({}, 'stop'), '[DONE]']);
    expect(JSON.stringify(events)).not.toContain('IGNORED');
    expect(JSON.stringify(events)).toContain('kept');
  });

  it('closes a text block and opens a thinking one when the kind changes back', async () => {
    const events = await ok([chunk({ content: 'a' }), chunk({ reasoning_content: 'b' }), chunk({ content: 'c' }), chunk({}, 'stop'), '[DONE]']);
    expect(types(events).filter((t) => t.startsWith('start:'))).toEqual(['start:text', 'start:thinking', 'start:text']);
  });
});

describe('tool calls', () => {
  /** The arguments of the real gateway: a first piece with the name and then many small ones. */
  const SPLIT = ['{"com', 'mand":"echo ', 'h\\u00e9\\n', 'llo ✓ \\"q', 'uoted\\"", "', 'n": ', '2}'];

  it('collects the pieces of one call by index and sends it whole at the end, after the arguments parsed', async () => {
    const pieces = [chunk({ role: 'assistant', tool_calls: [START('call_1', 'Bash')] }), ...SPLIT.map((part) => chunk({ tool_calls: [piece(0, {}, part)] })), chunk({}, 'tool_calls'), usage(20, 9), '[DONE]'];
    const events = await ok(pieces);
    expect(types(events)).toEqual(['message_start', 'start:tool_use', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']);
    const [tool] = toolUses(events);
    expect(tool).toMatchObject({ id: 'call_1', name: 'Bash' });
    expect(JSON.parse(tool!.json)).toEqual({ command: 'echo hé\nllo ✓ "quoted"', n: 2 });
    expect(stopReason(events)).toBe('tool_use');
  });

  it('tells parallel calls with no index apart by their id, even when every piece repeats it', async () => {
    const events = await ok([
      chunk({ tool_calls: [{ id: 'A', function: { name: 'f', arguments: '{"a":' } }] }),
      chunk({ tool_calls: [{ id: 'A', function: { arguments: '1}' } }] }),
      chunk({ tool_calls: [{ id: 'B', function: { name: 'g', arguments: '{"b":' } }] }),
      chunk({ tool_calls: [{ id: 'B', function: { arguments: '2}' } }] }),
      chunk({}, 'tool_calls'),
      '[DONE]',
    ]);
    const tools = toolUses(events);
    expect(tools.map((t) => [t.id, t.name, JSON.parse(t.json)])).toEqual([['A', 'f', { a: 1 }], ['B', 'g', { b: 2 }]]);
  });

  it('tells parallel calls with no index apart when only the first piece of each has an id', async () => {
    const events = await ok([
      chunk({ tool_calls: [{ id: 'A', function: { name: 'f', arguments: '{"a":' } }] }),
      chunk({ tool_calls: [{ function: { arguments: '1}' } }] }),
      chunk({ tool_calls: [{ id: 'B', function: { name: 'g', arguments: '{"b":' } }] }),
      chunk({ tool_calls: [{ function: { arguments: '2}' } }] }),
      chunk({}, 'tool_calls'),
    ]);
    expect(toolUses(events).map((t) => [t.id, t.name, JSON.parse(t.json)])).toEqual([['A', 'f', { a: 1 }], ['B', 'g', { b: 2 }]]);
  });

  it('sends nothing of a call while the turn is open', async () => {
    // The generator is read one event at a time: no tool_use before the finish chunk is read.
    let finishRead = false;
    async function* slow(): AsyncGenerator<string> {
      yield chunk({ tool_calls: [START('call_1', 'Bash')] });
      yield chunk({ tool_calls: [piece(0, {}, '{"a":')] });
      yield chunk({ tool_calls: [piece(0, {}, '1}')] });
      finishRead = true;
      yield chunk({}, 'tool_calls');
      yield '[DONE]';
    }
    for await (const event of toAnthropicEvents(slow(), OPTIONS)) {
      if (event.type === 'content_block_start') expect(finishRead).toBe(true);
    }
  });

  it('keeps two parallel calls interleaved by index apart', async () => {
    const events = await ok([
      chunk({ tool_calls: [START('call_a', 'Read', 0), START('call_b', 'Grep', 1)] }),
      chunk({ tool_calls: [piece(1, {}, '{"pattern":'), piece(0, {}, '{"path":')] }),
      chunk({ tool_calls: [piece(0, {}, '"a.txt"}')] }),
      chunk({ tool_calls: [piece(1, {}, '"x"}')] }),
      chunk({}, 'tool_calls'),
      '[DONE]',
    ]);
    const tools = toolUses(events);
    expect(tools.map((t) => [t.id, t.name, JSON.parse(t.json)])).toEqual([
      ['call_a', 'Read', { path: 'a.txt' }],
      ['call_b', 'Grep', { pattern: 'x' }],
    ]);
  });

  it('takes two calls that each came whole in one chunk', async () => {
    const events = await ok([chunk({ tool_calls: [call(0, 'a', 'Read', '{"p":1}'), call(1, 'b', 'Read', '{"p":2}')] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(toolUses(events).map((t) => JSON.parse(t.json))).toEqual([{ p: 1 }, { p: 2 }]);
  });

  it('makes up a toolu_ id for a call with none', async () => {
    const events = await ok([chunk({ tool_calls: [{ index: 0, function: { name: 'Bash', arguments: '{}' } }] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(toolUses(events)[0]!.id).toMatch(/^toolu_n\d+$/);
  });

  it('uses the position when there is no index, one call per position', async () => {
    const events = await ok([chunk({ tool_calls: [call(undefined, 'a', 'Read', '{"p":1}'), call(undefined, 'b', 'Grep', '{"p":2}')] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(toolUses(events).map((t) => [t.id, t.name])).toEqual([['a', 'Read'], ['b', 'Grep']]);
  });

  it('joins pieces with no index at the same position into one call', async () => {
    const events = await ok([chunk({ tool_calls: [START('a', 'Read', null)] }), chunk({ tool_calls: [{ function: { arguments: '{"p":' } }] }), chunk({ tool_calls: [{ function: { arguments: '1}' } }] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(toolUses(events)).toHaveLength(1);
    expect(JSON.parse(toolUses(events)[0]!.json)).toEqual({ p: 1 });
  });

  it('turns empty arguments, and none at all, into {}', async () => {
    const events = await ok([chunk({ tool_calls: [START('a', 'LS', 0), { index: 1, id: 'b', function: { name: 'Pwd' } }] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(toolUses(events).map((t) => t.json)).toEqual(['{}', '{}']);
  });

  it('sends text and then a tool call of the same turn: the text block closes first', async () => {
    const events = await ok([chunk({ content: 'Let me look.' }), chunk({ tool_calls: [call(0, 'a', 'Read', '{"p":1}')] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(types(events)).toEqual(['message_start', 'start:text', 'content_block_delta', 'content_block_stop', 'start:tool_use', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']);
  });

  it('sends reasoning and then a tool call', async () => {
    const events = await ok([chunk({ reasoning_content: 'I need the file.' }), chunk({ tool_calls: [call(0, 'a', 'Read', '{}')] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(types(events).filter((t) => t.startsWith('start:'))).toEqual(['start:thinking', 'start:tool_use']);
  });

  it('ends with tool_use when the gateway says stop after a call', async () => {
    const events = await ok([chunk({ tool_calls: [call(0, 'a', 'Read', '{}')] }), chunk({}, 'stop'), '[DONE]']);
    expect(stopReason(events)).toBe('tool_use');
  });

  it('sends no tool_use and an api_error when one call is not complete JSON, and never closes a tool block', async () => {
    const events = await run([chunk({ tool_calls: [call(0, 'a', 'Bash', '{"command":"rm -rf build/')] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(protocolProblems(events)).toEqual([]);
    expect(events.some((e) => e.type === 'content_block_start')).toBe(false);
    expect(errorOf(events).type).toBe('api_error');
  });

  it('sends none of two calls when the second is not complete', async () => {
    const events = await run([chunk({ tool_calls: [call(0, 'a', 'Read', '{"p":1}'), call(1, 'b', 'Bash', '{"command":')] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(toolUses(events)).toEqual([]);
    expect(errorOf(events).type).toBe('api_error');
  });

  it.each(['[1,2]', '"text"', '3', 'null'])('refuses arguments that are JSON but not an object: %s', async (args) => {
    const events = await run([chunk({ tool_calls: [call(0, 'a', 'Bash', args)] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(toolUses(events)).toEqual([]);
    expect(errorOf(events).type).toBe('api_error');
  });

  it('refuses a call that has no name', async () => {
    const events = await run([chunk({ tool_calls: [{ index: 0, id: 'a', function: { arguments: '{}' } }] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(errorOf(events).type).toBe('api_error');
  });

  it('keeps a text block that was open when the arguments proved bad open: a failure of the gateway does not close it', async () => {
    const events = await run([chunk({ content: 'partial' }), chunk({ tool_calls: [call(0, 'a', 'Bash', '{"x":')] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(events.filter((e) => e.type === 'content_block_stop')).toEqual([]);
    expect(errorOf(events).type).toBe('api_error');
  });

  it('ends a turn cut by length in the middle of a call with max_tokens, no tool_use and no error, keeping what was sent', async () => {
    const events = await ok([chunk({ content: 'Writing the file' }), chunk({ tool_calls: [call(0, 'a', 'Write', '{"content":"half')] }), chunk({}, 'length'), usage(5, 5), '[DONE]']);
    expect(types(events)).toEqual(['message_start', 'start:text', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']);
    expect(stopReason(events)).toBe('max_tokens');
  });
});

describe('the end of the turn', () => {
  it.each([
    ['stop', 'end_turn'],
    ['length', 'max_tokens'],
    ['tool_calls', 'end_turn'],
    ['content_filter', 'refusal'],
    ['something_new', 'end_turn'],
  ])('maps finish_reason %s to %s (with no call made)', async (finish, stop) => {
    expect(stopReason(await ok([chunk({ content: 'a' }, finish), '[DONE]']))).toBe(stop);
  });

  it('maps finish_reason tool_calls to tool_use only when a call was sent', async () => {
    expect(stopReason(await ok([chunk({ tool_calls: [call(0, 'a', 'Read', '{}')] }, 'tool_calls'), '[DONE]']))).toBe('tool_use');
  });

  it('ignores a piece after the finish_reason that is not JSON, not an object, or an error, and ends the turn', async () => {
    for (const late of ['not json', '[1,2]', '"text"', JSON.stringify({ error: { message: 'SECRETKEY123' } })]) {
      const events = await ok([chunk({ content: 'hi' }, 'stop'), late, '[DONE]']);
      expect(last(events).type).toBe('message_stop');
      expect(stopReason(events)).toBe('end_turn');
      expect(JSON.stringify(events)).not.toContain('SECRETKEY123');
    }
  });

  it('still ends in an error for a piece that is not JSON before the finish_reason', async () => {
    expect(errorOf(await ok([chunk({ content: 'hi' }), 'not json', chunk({}, 'stop')])).type).toBe('api_error');
  });

  it('gives nothing of the content or the calls that come after the finish_reason, but still the usage', async () => {
    const events = await ok([chunk({ content: 'a' }, 'stop'), chunk({ content: 'LATE' }), chunk({ tool_calls: [call(0, 'x', 'Bash', '{}')] }), usage(5, 6), '[DONE]']);
    expect(JSON.stringify(events)).not.toContain('LATE');
    expect(toolUses(events)).toEqual([]);
    expect(stopReason(events)).toBe('end_turn');
    expect(events.find((e) => e.type === 'message_delta')).toMatchObject({ usage: { input_tokens: 5, output_tokens: 6 } });
  });

  it('does not take finish_reason "" in the middle for the end: what follows still comes', async () => {
    const empty = JSON.stringify({ id: 'c1', choices: [{ index: 0, delta: { content: 'a' }, finish_reason: '' }] });
    const events = await ok([empty, chunk({ content: 'b' }), chunk({}, 'stop'), '[DONE]']);
    const text = events.flatMap((e) => (e.type === 'content_block_delta' && e.delta.type === 'text_delta' ? [e.delta.text] : [])).join('');
    expect(text).toBe('ab');
  });

  it('ends normally with a finish_reason and no [DONE]', async () => {
    expect(stopReason(await ok([chunk({ content: 'a' }, 'stop')]))).toBe('end_turn');
  });

  it('gives a usage that comes in a last chunk with empty choices, mapped to input and output', async () => {
    const events = await ok([chunk({ content: 'abcdefgh' }, 'stop'), usage(123, 45), '[DONE]']);
    expect(events.find((e) => e.type === 'message_delta')).toMatchObject({ usage: { input_tokens: 123, output_tokens: 45 } });
  });

  it('estimates the usage, a quarter of the characters of each side, when the gateway gives none', async () => {
    const events = await ok([chunk({ reasoning_content: 'abcd' }), chunk({ content: 'abcdefgh' }, 'stop'), '[DONE]'], { requestChars: 4001 });
    expect(events.find((e) => e.type === 'message_delta')).toMatchObject({ usage: { input_tokens: 1001, output_tokens: 3 } });
    expect(events[0]).toMatchObject({ message: { usage: { input_tokens: 1001, output_tokens: 0 } } });
  });

  it('counts the arguments of a call in the estimate of the output', async () => {
    const events = await ok([chunk({ tool_calls: [call(0, 'a', 'Read', '{"p":"12345678"}')] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(events.find((e) => e.type === 'message_delta')).toMatchObject({ usage: { output_tokens: 4 } });
  });

  it('keeps a whole answer when the connection fails only while it waits for the usage', async () => {
    const events = await ok([chunk({ content: 'a' }, 'stop'), new Error('socket hang up')]);
    expect(stopReason(events)).toBe('end_turn');
  });
});

describe('a stream that stops early is an error', () => {
  it('has no message_stop when it is cut with no finish_reason and no [DONE]', async () => {
    const events = await ok([chunk({ content: 'half' })]);
    expect(events.some((e) => e.type === 'message_stop')).toBe(false);
    expect(errorOf(events)).toMatchObject({ type: 'api_error' });
    // The open text block is not closed.
    expect(events.some((e) => e.type === 'content_block_stop')).toBe(false);
  });

  it('is an error for a stream with only [DONE], and for no chunks at all', async () => {
    expect(errorOf(await ok(['[DONE]'])).type).toBe('api_error');
    expect(errorOf(await ok([])).type).toBe('api_error');
  });

  it('ends normally with [DONE] and no finish_reason after some content', async () => {
    expect(stopReason(await ok([chunk({ content: 'a' }), '[DONE]']))).toBe('end_turn');
  });

  it('is an api_error for a chunk that is not JSON in the middle, with the open block left open', async () => {
    const events = await ok([chunk({ content: 'a' }), '{"choices": [{"delta": {"con', chunk({ content: 'b' }, 'stop')]);
    expect(errorOf(events).type).toBe('api_error');
    expect(events.some((e) => e.type === 'content_block_stop')).toBe(false);
    expect(JSON.stringify(events)).not.toContain('"b"');
  });

  it('is an api_error for a chunk that is JSON but not an object', async () => {
    expect(errorOf(await ok(['[1]'])).type).toBe('api_error');
  });

  it('takes a chunk whose `error` is null, as some gateways send on every one', async () => {
    const plain = [chunk({ content: 'a' }), chunk({}, 'stop'), usage(3, 1)];
    const nulled = plain.map((one) => JSON.stringify({ ...(JSON.parse(one) as object), error: null }));
    const events = await ok(nulled);
    expect(types(events)).toEqual(types(await ok(plain)));
    expect(stopReason(events)).toBe('end_turn');
  });

  it('is an api_error for an error object in the stream, with a text block open or none', async () => {
    const reported = JSON.stringify({ error: { message: 'SECRET model text and sk-fake-key', type: 'server_error' } });
    const open = await ok([chunk({ content: 'a' }), reported]);
    expect(types(open)).toEqual(['message_start', 'start:text', 'content_block_delta', 'error']);
    expect(errorOf(open).type).toBe('api_error');
    const none = await ok([reported]);
    expect(types(none)).toEqual(['message_start', 'error']);
  });

  it('is an api_error when the connection fails in the middle, the block still open', async () => {
    const events = await ok([chunk({ content: 'a' }), new Error('read ECONNRESET 10.0.0.1:443')]);
    expect(types(events)).toEqual(['message_start', 'start:text', 'content_block_delta', 'error']);
    expect(errorOf(events).type).toBe('api_error');
  });

  it('never copies what the gateway, the model or an exception said', async () => {
    const secret = 'sk-fake-key-0123456789 the user asked about /home/someone/project';
    const runs = [
      await run([chunk({ content: secret }), JSON.stringify({ error: { message: secret } })]),
      await run([chunk({ content: secret }), new Error(secret)]),
      await run([chunk({ content: secret }), secret]),
      await run([chunk({ tool_calls: [call(0, 'a', secret, secret)] }), chunk({}, 'tool_calls')]),
    ];
    for (const events of runs) expect(JSON.stringify(events.filter((e) => e.type === 'error'))).not.toContain('sk-fake');
  });
});

describe('the limits of rein', () => {
  it('closes the open text block and sends invalid_request_error when a line is over the limit', async () => {
    const events = await ok([chunk({ content: 'kept' }), new TranslatorLimit('line')]);
    expect(types(events)).toEqual(['message_start', 'start:text', 'content_block_delta', 'content_block_stop', 'error']);
    expect(errorOf(events).type).toBe('invalid_request_error');
  });

  it('closes a thinking block the same way', async () => {
    const events = await ok([chunk({ reasoning_content: 'kept' }), new TranslatorLimit('answer')]);
    expect(types(events).slice(-2)).toEqual(['content_block_stop', 'error']);
  });

  it('sends only the error when no block is open', async () => {
    expect(types(await ok([new TranslatorLimit('line')]))).toEqual(['message_start', 'error']);
  });

  it('ends in invalid_request_error when the arguments of a call pass the call limit, and sends no tool_use', async () => {
    const events = await ok([chunk({ content: 'a' }), chunk({ tool_calls: [call(0, 'a', 'Write', '{"content":"')] }), chunk({ tool_calls: [piece(0, {}, 'x'.repeat(30))] })], { maxCallBytes: 20 });
    expect(errorOf(events).type).toBe('invalid_request_error');
    expect(toolUses(events)).toEqual([]);
    expect(types(events).slice(-2)).toEqual(['content_block_stop', 'error']);
  });

  it('ends in invalid_request_error when the calls are more than the limit, and sends no tool_use', async () => {
    const pieces = Array.from({ length: 200 }, (_, i) => chunk({ tool_calls: [{ index: i, id: `c${i}`, function: { name: 'Bash', arguments: '' } }] }));
    for (const events of [await ok([...pieces, chunk({}, 'tool_calls')]), await ok([...pieces, chunk({}, 'tool_calls')], { maxCalls: 10 })]) {
      expect(errorOf(events).type).toBe('invalid_request_error');
      expect(toolUses(events)).toEqual([]);
    }
    const some = Array.from({ length: 3 }, (_, i) => chunk({ tool_calls: [{ index: i, id: `c${i}`, function: { name: 'Bash', arguments: '{}' } }] }));
    expect(toolUses(await ok([...some, chunk({}, 'tool_calls')], { maxCalls: 3 }))).toHaveLength(3);
  });

  it('counts the limits in bytes, not characters', async () => {
    // 10 characters of 3 bytes are 30 bytes.
    expect(errorOf(await ok([chunk({ content: '✓'.repeat(10) }, 'stop')], { maxAnswerBytes: 25 })).type).toBe('invalid_request_error');
    expect(errorOf(await ok([chunk({ tool_calls: [call(0, 'a', 'W', `"${'✓'.repeat(9)}`)] })], { maxCallBytes: 25 })).type).toBe('invalid_request_error');
    expect(last(await ok([chunk({ content: '✓'.repeat(8) }, 'stop')], { maxAnswerBytes: 25 })).type).toBe('message_stop');
  });

  it('ends in invalid_request_error when the answer passes its limit', async () => {
    const events = await ok([chunk({ content: 'x'.repeat(10) }), chunk({ content: 'y'.repeat(10) }), chunk({ content: 'z'.repeat(10) }, 'stop')], { maxAnswerBytes: 25 });
    expect(errorOf(events).type).toBe('invalid_request_error');
    expect(JSON.stringify(events)).not.toContain('zzzz');
  });

  it('counts the arguments of the calls in the limit of the answer', async () => {
    const events = await ok([chunk({ tool_calls: [call(0, 'a', 'Write', 'x'.repeat(30))] })], { maxAnswerBytes: 25 });
    expect(errorOf(events).type).toBe('invalid_request_error');
  });
});

describe('a body with no streaming', () => {
  it('collects text, thinking and a tool call into one message', async () => {
    const events = await run([chunk({ reasoning_content: 'hm' }), chunk({ content: 'Hi' }), chunk({ tool_calls: [START('a', 'Bash')] }), chunk({ tool_calls: [piece(0, {}, '{"x":')] }), chunk({ tool_calls: [piece(0, {}, '1}')] }), chunk({}, 'tool_calls'), usage(11, 7), '[DONE]']);
    const { status, body } = await collectMessage(source2(events));
    expect(status).toBe(200);
    expect(body).toMatchObject({
      type: 'message',
      role: 'assistant',
      model: 'nemotron',
      stop_reason: 'tool_use',
      stop_sequence: null,
      usage: { input_tokens: 11, output_tokens: 7 },
      content: [
        { type: 'thinking', thinking: 'hm' },
        { type: 'text', text: 'Hi' },
        { type: 'tool_use', id: 'a', name: 'Bash', input: { x: 1 } },
      ],
    });
  });

  it('gives the estimate of the usage when the gateway gave none', async () => {
    const { body } = await collectMessage(source2(await run([chunk({ content: 'abcdefgh' }, 'stop'), '[DONE]'], { requestChars: 40 })));
    expect(body.usage).toEqual({ input_tokens: 10, output_tokens: 2 });
  });

  it('is a 502 api_error when an argument is not JSON', async () => {
    const events = await run([chunk({ tool_calls: [call(0, 'a', 'Bash', '{"x":')] }), chunk({}, 'tool_calls'), '[DONE]']);
    expect(await collectMessage(source2(events))).toMatchObject({ status: 502, body: { type: 'error', error: { type: 'api_error' } } });
  });

  it('is a 502 for a stream cut short, and a 400 for a limit of rein', async () => {
    expect((await collectMessage(source2(await run([chunk({ content: 'half' })])))).status).toBe(502);
    expect((await collectMessage(source2(await run([chunk({ content: 'a' }), new TranslatorLimit('answer')])))).status).toBe(400);
  });

  it('is a 502 when the events end with neither message_stop nor error', async () => {
    expect((await collectMessage(source2([{ type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } }]))).status).toBe(502);
  });

  it('keeps the text of a turn cut by length', async () => {
    const { status, body } = await collectMessage(source2(await run([chunk({ content: 'cut' }), chunk({ tool_calls: [call(0, 'a', 'W', '{"c":"x')] }), chunk({}, 'length'), '[DONE]'])));
    expect(status).toBe(200);
    expect(body).toMatchObject({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'cut' }] });
  });
});

async function* source2(events: AnthropicEvent[]): AsyncGenerator<AnthropicEvent> {
  yield* events;
}
