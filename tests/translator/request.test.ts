import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toOpenAI } from '../../src/translator/request.js';
import { IMAGE_OMITTED, NO_OUTPUT, type OpenAIRequest, type TranslatorOptions } from '../../src/translator/types.js';

// ADR 0019, section 5: one test for each row of the table, and the real requests of Claude Code as the contract (section 12).

const options: TranslatorOptions = { model: 'glm-5', models: ['glm-5', 'fast-1'] };
const fixture = (name: string): Record<string, any> => JSON.parse(readFileSync(new URL(`../fixtures/translator/${name}.json`, import.meta.url), 'utf8'));
const translate = (request: unknown, over: Partial<TranslatorOptions> = {}): OpenAIRequest => toOpenAI(request, { ...options, ...over });
const turn = (...messages: unknown[]) => ({ model: 'glm-5', messages });

describe('model', () => {
  it('keeps a name the profile has and replaces any other with the profile\'s default', () => {
    expect(translate({ ...turn(), model: 'fast-1' }).model).toBe('fast-1');
    expect(translate({ ...turn(), model: 'claude-sonnet-5-5' }).model).toBe('glm-5');
    expect(translate(turn()).model).toBe('glm-5');
    expect(translate({ messages: [] }).model).toBe('glm-5');
  });
});

describe('system', () => {
  it('is one system message with the blocks joined, and no cache_control', () => {
    const out = translate({ ...turn({ role: 'user', content: 'hi' }), system: [{ type: 'text', text: 'one' }, { type: 'text', text: 'two', cache_control: { type: 'ephemeral' } }] });
    expect(out.messages).toEqual([{ role: 'system', content: 'one\n\ntwo' }, { role: 'user', content: 'hi' }]);
    expect(JSON.stringify(out)).not.toContain('cache_control');
    expect(translate({ ...turn(), system: 'plain' }).messages).toEqual([{ role: 'system', content: 'plain' }]);
  });

  it('drops an entry with no text and joins its neighbours', () => {
    const system = [{ type: 'text', text: 'one' }, { type: 'text', text: '' }, { type: 'text', text: 'three' }];
    expect(translate({ ...turn(), system }).messages).toEqual([{ role: 'system', content: 'one\n\nthree' }]);
    expect(translate({ ...turn(), system: [{ type: 'text', text: '' }] }).messages).toEqual([]);
    expect(translate({ ...turn(), system: '' }).messages).toEqual([]);
  });

  it('in the middle of the messages is a user message', () => {
    const out = translate(turn({ role: 'user', content: 'a' }, { role: 'assistant', content: [{ type: 'text', text: 'b' }] }, { role: 'system', content: 'note', output_config: { effort: 'low' } }));
    expect(out.messages).toEqual([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'note' }]);
  });
});

describe('messages', () => {
  it('two user messages in a row are one', () => {
    expect(translate(turn({ role: 'user', content: 'a' }, { role: 'user', content: [{ type: 'text', text: 'b' }, { type: 'text', text: 'c' }] })).messages).toEqual([{ role: 'user', content: 'a\n\nb\n\nc' }]);
  });

  it('keeps the text, and joins the users that a dropped message leaves side by side', () => {
    const out = translate(turn({ role: 'user', content: 'a' }, { role: 'assistant', content: [{ type: 'thinking', thinking: 'x', signature: 's' }] }, { role: 'user', content: 'b' }));
    expect(out.messages).toEqual([{ role: 'user', content: 'a\n\nb' }]);
  });

  it('an assistant message whose content is a string keeps its text', () => {
    expect(translate(turn({ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' })).messages).toEqual([
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
      { role: 'user', content: 'c' },
    ]);
  });

  it('an assistant tool_use is a tool call with its arguments as JSON text, and the text beside it stays', () => {
    const out = translate(turn({ role: 'assistant', content: [{ type: 'text', text: 'running' }, { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'echo "é"' } }, { type: 'tool_use', id: 'toolu_2', name: 'Read', input: {} }] }));
    expect(out.messages).toEqual([
      {
        role: 'assistant',
        content: 'running',
        tool_calls: [
          { id: 'toolu_1', type: 'function', function: { name: 'Bash', arguments: '{"command":"echo \\"é\\""}' } },
          { id: 'toolu_2', type: 'function', function: { name: 'Read', arguments: '{}' } },
        ],
      },
    ]);
    expect(translate(turn({ role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'N', input: { a: 1 } }] })).messages[0]).toMatchObject({ content: null });
  });

  it('a user tool_result is a tool message right after the assistant message, before the user\'s own text', () => {
    const out = translate(
      turn(
        { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: {} }] },
        { role: 'user', content: [{ type: 'text', text: 'and then?' }, { type: 'tool_result', tool_use_id: 'toolu_1', content: 'out' }] },
      ),
    );
    expect(out.messages.map((m) => m.role)).toEqual(['assistant', 'tool', 'user']);
    expect(out.messages[1]).toEqual({ role: 'tool', tool_call_id: 'toolu_1', content: 'out' });
    expect(out.messages[2]).toEqual({ role: 'user', content: 'and then?' });
  });

  it('a list of text blocks in a tool_result is joined, and is_error puts Error: before the text', () => {
    const out = translate(turn({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }, { type: 'tool_result', tool_use_id: 't2', content: 'boom', is_error: true }] }));
    expect(out.messages).toEqual([
      { role: 'tool', tool_call_id: 't1', content: 'a\n\nb' },
      { role: 'tool', tool_call_id: 't2', content: 'Error: boom' },
    ]);
  });

  it('a tool_result with no text says [no output]: an empty list, a block that is not text, an empty string, and with is_error', () => {
    const result = (content: unknown, is_error?: boolean) => translate(turn({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content, ...(is_error ? { is_error } : {}) }] })).messages;
    for (const content of [[], [{ type: 'tool_reference', tool_name: 'x' }], '', undefined]) {
      expect(result(content)).toEqual([{ role: 'tool', tool_call_id: 't', content: NO_OUTPUT }]);
    }
    expect(result([], true)).toEqual([{ role: 'tool', tool_call_id: 't', content: `Error: ${NO_OUTPUT}` }]);
    expect(result([{ type: 'image', source: { type: 'base64', data: 'A' } }])).toEqual([{ role: 'tool', tool_call_id: 't', content: IMAGE_OMITTED }]);
  });

  it('thinking and redacted_thinking are never sent back, and a message left empty goes', () => {
    const out = translate(turn({ role: 'assistant', content: [{ type: 'thinking', thinking: 'x', signature: 's' }, { type: 'redacted_thinking', data: 'd' }, { type: 'text', text: 'ok' }] }, { role: 'assistant', content: [{ type: 'redacted_thinking', data: 'd' }] }));
    expect(out.messages).toEqual([{ role: 'assistant', content: 'ok' }]);
    expect(JSON.stringify(out)).not.toMatch(/thinking|signature/);
  });

  it('gives the reasoning back under the name asked for, only that of blocks with text and no signature', () => {
    const content = [
      { type: 'thinking', thinking: 'first', signature: '' },
      { type: 'thinking', thinking: 'CLAUDE', signature: 's' },
      { type: 'redacted_thinking', data: 'd' },
      { type: 'thinking', thinking: '' },
      { type: 'thinking', thinking: 'second' },
      { type: 'text', text: 'ok' },
    ];
    const request = turn({ role: 'assistant', content }, { role: 'assistant', content: [{ type: 'thinking', thinking: 'alone' }] }, { role: 'assistant', content: 'plain' });
    for (const name of ['reasoning_content', 'reasoning'] as const) {
      expect(toOpenAI(request, options, name).messages).toEqual([
        { role: 'assistant', content: 'ok', [name]: 'first\n\nsecond' },
        { role: 'assistant', content: 'plain' },
      ]);
    }
    expect(JSON.stringify(toOpenAI(request, options))).not.toMatch(/first|second|reasoning/);
  });

  it('an image of any source becomes the marker, in a user message and in a tool_result, and nothing is fetched', () => {
    const sources = [{ type: 'base64', media_type: 'image/png', data: 'AAAA' }, { type: 'url', url: 'http://10.0.0.1/secret.png' }, { type: 'file', file_id: 'f1' }];
    for (const source of sources) {
      const user = translate(turn({ role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image', source }] }));
      expect(user.messages).toEqual([{ role: 'user', content: `look\n\n${IMAGE_OMITTED}` }]);
      const result = translate(turn({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'image', source }] }] }));
      expect(result.messages).toEqual([{ role: 'tool', tool_call_id: 't', content: IMAGE_OMITTED }]);
      expect(JSON.stringify(user) + JSON.stringify(result)).not.toMatch(/AAAA|10\.0\.0\.1|f1/);
    }
  });
});

describe('tools', () => {
  const tool = { name: 'Bash', description: 'Runs it', input_schema: { type: 'object', properties: { command: { type: 'string' } } }, strict: true, cache_control: { type: 'ephemeral' }, defer_loading: true };

  it('keeps three fields of a custom tool, and drops a tool of another type', () => {
    const out = translate({ ...turn(), tools: [tool, { type: 'custom', name: 'Own', input_schema: { type: 'object' } }, { type: 'web_search_20250305', name: 'web_search' }, { type: 'bash_20250124', name: 'bash' }] });
    expect(out.tools).toEqual([
      { type: 'function', function: { name: 'Bash', description: 'Runs it', parameters: tool.input_schema } },
      { type: 'function', function: { name: 'Own', parameters: { type: 'object' } } },
    ]);
    expect(JSON.stringify(out)).not.toMatch(/strict|cache_control|defer_loading/);
    expect('tools' in translate({ ...turn(), tools: [] })).toBe(false);
  });

  it('tool_choice: auto, any, a named tool, none, and the parallel switch', () => {
    const choice = (tool_choice: unknown) => translate({ ...turn(), tools: [tool], tool_choice });
    expect(choice({ type: 'auto' }).tool_choice).toBe('auto');
    expect(choice({ type: 'any' }).tool_choice).toBe('required');
    expect(choice({ type: 'tool', name: 'Bash' }).tool_choice).toEqual({ type: 'function', function: { name: 'Bash' } });
    expect(choice({ type: 'none' }).tool_choice).toBe('none');
    expect(choice({ type: 'auto', disable_parallel_tool_use: true }).parallel_tool_calls).toBe(false);
    expect('parallel_tool_calls' in choice({ type: 'auto' })).toBe(false);
    expect('tool_choice' in translate({ ...turn(), tool_choice: { type: 'any' } })).toBe(false);
  });
});

describe('the settings of the call', () => {
  it('max_tokens, temperature, top_p and stop_sequences go as max_tokens, temperature, top_p and stop', () => {
    const out = translate({ ...turn(), max_tokens: 128000, temperature: 0.2, top_p: 0.9, stop_sequences: ['END', ''] });
    expect(out).toMatchObject({ max_tokens: 128000, temperature: 0.2, top_p: 0.9, stop: ['END'] });
    expect(['max_tokens', 'temperature', 'top_p', 'stop'].filter((name) => name in translate(turn()))).toEqual([]);
  });

  it('is always a stream that asks for the usage chunk, whatever stream says', () => {
    for (const stream of [true, false, undefined]) expect(translate({ ...turn(), stream })).toMatchObject({ stream: true, stream_options: { include_usage: true } });
  });

  it('drops thinking, metadata, context_management, output_config, service_tier, top_k, mcp_servers, safeguards and any other field', () => {
    const extra = { thinking: { type: 'adaptive' }, metadata: { user_id: 'u' }, context_management: { edits: [] }, output_config: { effort: 'low' }, service_tier: 'auto', top_k: 5, mcp_servers: [], safeguards: {}, brand_new_field: 1 };
    const out = translate({ ...turn({ role: 'user', content: 'hi' }), ...extra });
    expect(Object.keys(out).sort()).toEqual(['messages', 'model', 'stream', 'stream_options']);
  });

  it('REIN_THINKING=on asks the template to think', () => {
    expect(translate(turn(), { thinking: true }).chat_template_kwargs).toEqual({ enable_thinking: true });
    expect('chat_template_kwargs' in translate(turn())).toBe(false);
  });
});

describe('the requests of Claude Code, as captured', () => {
  const names = ['simple-turn', 'tool-turn', 'tool-result-turn', 'thinking-turn'];

  it.each(names)('%s: only the fields rein chose, tools with three fields, no cache_control or thinking left', (name) => {
    const out = translate(fixture(name));
    expect(Object.keys(out).every((key) => ['model', 'messages', 'tools', 'max_tokens', 'stream', 'stream_options'].includes(key))).toBe(true);
    expect(out.model).toBe('glm-5');
    expect(out.messages[0]!.role).toBe('system');
    expect(out.messages.filter((m) => m.role === 'system')).toHaveLength(1);
    expect(out.tools).toHaveLength(fixture(name).tools.length);
    expect(out.tools!.every((t) => Object.keys(t.function).every((key) => ['name', 'description', 'parameters'].includes(key)))).toBe(true);
    expect(JSON.stringify(out)).not.toMatch(/cache_control|"thinking"|signature|output_config/);
  });

  it('the plain turn is a system message and one user message; the system message in the middle joins the user', () => {
    expect(translate(fixture('simple-turn')).messages.map((m) => m.role)).toEqual(['system', 'user']);
  });

  it('the turn with a result: user, assistant with the call, the tool message', () => {
    const out = translate(fixture('tool-result-turn'));
    expect(out.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool']);
    expect(out.messages[2]).toMatchObject({ role: 'assistant', content: null, tool_calls: [{ id: 'toolu_fake1', type: 'function', function: { name: 'Bash' } }] });
    expect(out.messages[3]).toMatchObject({ role: 'tool', tool_call_id: 'toolu_fake1' });
  });

  it('the turn with thinking sends no thinking back', () => {
    const out = translate(fixture('thinking-turn'));
    expect(out.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool']);
  });
});

describe('what is not a request', () => {
  it('gives an empty conversation for anything else, and never throws', () => {
    for (const value of [undefined, null, 5, 'text', [], {}, { messages: 'x' }, { messages: [null, 3, { role: 'user' }] }]) {
      expect(translate(value).messages).toEqual([]);
    }
  });
});
