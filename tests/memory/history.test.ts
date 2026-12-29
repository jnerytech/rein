/**
 * What a run of the curator may read of the person's words (ADR 0026, note of 2026-12-28, section 3), on made-up
 * conversations in the shape Claude Code 2.1.358 writes them.
 */
import { appendFileSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AFTER_CHARS, BEFORE_CHARS, chooseWords, ownWords, type ChoiceOptions, type Conversation, type Span } from '../../src/memory/history.js';
import { promptHash } from '../../src/memory/history-record.js';
import { WINDOWS } from '../fakes/machine.js';
import { tmpDir } from '../fakes/tmp.js';

const START = Date.parse('2026-12-29T10:00:00.000Z');
/** The time `minute` minutes after the start, as Claude Code writes it. */
const time = (minute: number): string => new Date(START + minute * 60_000).toISOString();
const span = (from: number, to: number): Span => ({ from: START + from * 60_000, to: START + to * 60_000 });

const person = (minute: number, content: unknown, more: object = {}): object => ({ type: 'user', origin: { kind: 'human' }, promptSource: 'typed', isSidechain: false, timestamp: time(minute), message: { role: 'user', content }, ...more });
const model = (minute: number, text: string): object => ({ type: 'assistant', timestamp: time(minute), message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'THOUGHT' }, { type: 'text', text }, { type: 'tool_use', name: 'Bash', input: { command: 'TOOL-INPUT' } }] } });
const other = (minute: number, content: unknown, more: object = {}): object => ({ type: 'user', timestamp: time(minute), message: { role: 'user', content }, ...more });
const queued = (minute: number, prompt: string, origin = 'human'): object => ({ type: 'attachment', timestamp: time(minute), attachment: { type: 'queued_command', commandMode: 'prompt', prompt, origin: { kind: origin } } });

const lines = (entries: readonly object[]): string => entries.map((entry) => `${JSON.stringify(entry)}\n`).join('');

function world(entries: readonly object[] = [], spans: readonly Span[] = [span(0, 100)]) {
  const folder = join(realpathSync(tmpDir('rein-history-')), 'projects', '-work');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'bdd2226a-ea43-4992-9d8b-377dcddfa5e7.jsonl');
  writeFileSync(file, lines(entries));
  const conversation: Conversation = { file, folder, spans };
  const options: ChoiceOptions = { since: START - 1, own: new Set(), who: { home: '/home/ada', user: 'ada', host: 'adabox', email: 'ada@example.invalid' }, envValues: [] };
  const choose = (change: Partial<ChoiceOptions> = {}, one: Partial<Conversation> = {}) => chooseWords([{ ...conversation, ...one }], { ...options, ...change });
  const said = (change: Partial<ChoiceOptions> = {}): string[] => choose(change).said.map((entry) => entry.said);
  return { folder, file, conversation, options, choose, said };
}

describe('which messages are read', () => {
  it('takes what the person typed, also while a tool ran, and of a slash command what they gave it', () => {
    const t = world([
      person(1, 'use pnpm here'),
      queued(2, 'and never npm'),
      person(3, '<command-message>mine</command-message>\n<command-name>/mine</command-name>\n<command-args>keep the port 8080</command-args>'),
      person(4, [{ type: 'image', source: {} }, { type: 'text', text: 'as in the picture' }]),
    ]);
    expect(t.said()).toEqual(['as in the picture', 'keep the port 8080', 'and never npm', 'use pnpm here']);
  });

  it('takes nothing else that stands as a user', () => {
    const t = world([
      other(1, 'PRINT prompt', { promptSource: 'sdk' }),
      other(2, '<bash-input>echo hi</bash-input>'),
      other(3, [{ type: 'tool_result', tool_use_id: 't', content: 'TOOL-OUTPUT' }]),
      person(4, 'META text', { isMeta: true }),
      person(5, 'SIDE text', { isSidechain: true }),
      person(6, 'SUMMARY text', { isCompactSummary: true }),
      other(7, 'from a member', { origin: { kind: 'peer' } }),
      queued(8, 'queued by a member', 'peer'),
      person(9, '<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>'),
      model(10, 'an answer'),
    ]);
    expect(t.said()).toEqual([]);
  });

  it('leaves out what was pasted or added, and a message that is only that', () => {
    const paste = '<pasted_content id="eb1c">\nsomebody else wrote this\n</pasted_content id="eb1c">';
    const t = world([
      person(1, `before\n\n${paste}\n\n after`),
      person(2, paste),
      person(3, '<pasted_content id="1">\ncut in half'),
      person(4, '<ide_opened_file>a file</ide_opened_file> look <system-reminder>a date</system-reminder>'),
    ]);
    expect(t.said()).toEqual(['look', 'before\n\n\n\n after']);
    expect(ownWords('<pasted_content id="a">x</pasted_content id="b"> y')).toBe('');
    const command = (args: string): string => `<command-message>mine</command-message>\n<command-name>/mine</command-name>\n<command-args>${args}</command-args>`;
    expect(ownWords(command(`look at ${paste} please`))).toBe('look at  please');
    expect(ownWords(command('<pasted_content id="c">\n</command-args> somebody else'))).toBe('');
  });

  it('leaves out the prompts rein wrote, however their spaces fell', () => {
    const t = world([person(1, 'You were just added to the team.\n\nIntroduce yourself.'), person(2, 'mine')]);
    expect(t.said({ own: new Set([promptHash('You were just added to the team. Introduce yourself.')]) })).toEqual(['mine']);
  });

  it('reads nothing said before the person was told', () => {
    const t = world([model(1, 'OLD-ANSWER'), person(2, 'before the line'), person(4, 'after it')]);
    const { said } = t.choose({ since: START + 3 * 60_000 });
    expect(said).toMatchObject([{ said: 'after it', before: '' }]);
  });

  it('reads nothing of a file in which nothing says who wrote it, and says which', () => {
    const t = world([other(1, 'typed, by an older claude'), model(2, 'an answer')]);
    expect(t.choose()).toMatchObject({ said: [], unmarked: [t.file] });
  });

  it('opens nothing outside the folder, and no link', () => {
    const t = world([person(1, 'mine')]);
    expect(t.choose({}, { folder: join(t.folder, '..') }).said).toEqual([]);
    expect(t.choose({}, { file: join(t.folder, 'missing.jsonl') }).said).toEqual([]);
    if (WINDOWS) return;
    symlinkSync(t.file, join(t.folder, 'linked.jsonl'));
    expect(t.choose({}, { file: join(t.folder, 'linked.jsonl') }).said).toEqual([]);
    const linked = `${t.folder}-link`;
    symlinkSync(t.folder, linked);
    expect(t.choose({}, { folder: linked, file: join(linked, 'bdd2226a-ea43-4992-9d8b-377dcddfa5e7.jsonl') }).said).toEqual([]);
  });
});

describe('what is taken out before a model sees it', () => {
  const KEY = 'sk-ant-made-up-key-0000';

  it('drops a whole message with a key: plain, split by a line or by what does not show, or in what was pasted', () => {
    const t = world([
      person(1, `the key is ${KEY}`),
      person(2, `the key is ${KEY.slice(0, 9)}\n${KEY.slice(9)}`),
      person(3, `the key is ${KEY.slice(0, 9)}\u200b${KEY.slice(9)}`),
      person(4, `see this\n<pasted_content id="a">\n${KEY}\n</pasted_content id="a">`),
      person(5, 'no key here'),
    ]);
    const { said, keys } = t.choose();
    expect(said.map((one) => one.said)).toEqual(['no key here']);
    expect(keys).toBe(4);
  });

  it('drops a message with a split value, though a value stands whole on another line, and with the indent after the break', () => {
    const envValues = ['first-value-1111', 'other-value-2222'];
    const t = world([
      person(1, 'a first-value-1111\nb other-val\nue-2222 end'),
      person(2, 'a first-value-1111\nb first-val\nue-1111 end'),
      person(3, 'a first-value-1111 other-val\nue-2222 end'),
      person(4, 'b other-val\n   ue-2222 end'),
      person(5, 'a first-value-1111\nand this'),
    ]);
    expect(t.said({ envValues })).toEqual(['[a line was left out]\nand this']);
  });

  it('drops a message with a key that a break with an indent splits', () => {
    const t = world([person(1, `the key is ${KEY.slice(0, 9)}\n   ${KEY.slice(9)}`), person(2, 'b other-val\n   ue-2222 end'), person(3, 'no key')]);
    expect(t.said({ envValues: ['other-value-2222'] })).toEqual(['no key']);
  });

  it('drops a line with something personal or a value of the .env, and a message a value is split in', () => {
    const t = world([
      person(1, 'keep this\nwrite to bob@example.invalid\nthe file is /home/ada/notes\nthe password is made-up-secret-9431\nand this'),
      person(2, 'the password is made-up-se\ncret-9431'),
      person(3, 'mail ada@example.invalid'),
    ]);
    expect(t.said({ envValues: ['made-up-secret-9431'] })).toEqual(['keep this\n[a line was left out]\n[a line was left out]\n[a line was left out]\nand this']);
  });

  it('cuts the answers around a message, and gives none that holds a secret', () => {
    const t = world([
      model(1, `${'a'.repeat(BEFORE_CHARS)}END-BEFORE`),
      person(2, 'first'),
      model(3, `START-AFTER${'b'.repeat(AFTER_CHARS)}`),
      model(4, `the token is ${KEY}`),
      person(5, 'second'),
      model(6, 'the value is made-up-secret-9431'),
    ]);
    const [second, first] = t.choose({ envValues: ['made-up-secret-9431'] }).said;
    expect(first!.before).toHaveLength(BEFORE_CHARS);
    expect(first!.before.endsWith('END-BEFORE')).toBe(true);
    expect(first!.after).toHaveLength(AFTER_CHARS);
    expect(first!.after.startsWith('START-AFTER')).toBe(true);
    expect(second).toMatchObject({ before: '', after: '[a line was left out]' });
    expect(JSON.stringify([first, second])).not.toMatch(/THOUGHT|TOOL-INPUT|made-up/);
  });
});

describe('the account a message was seen by, and how far a file was read', () => {
  const talk = [person(1, 'mine'), model(2, 'ANSWER-MINE'), person(11, 'of the other account'), model(12, 'ANSWER-OTHER'), person(21, 'mine again'), model(22, 'ok')];

  it('reads only between two records that agree, the answers too', () => {
    const t = world(talk, [span(0, 5), span(20, 30)]);
    const { said } = t.choose();
    expect(said.map((one) => one.said)).toEqual(['mine again', 'mine']);
    expect(JSON.stringify(said)).not.toContain('ANSWER-OTHER');
  });

  it('leaves what no record follows for a later run, and reads nothing twice', () => {
    const t = world(talk, [span(0, 15)]);
    const first = t.choose();
    expect(first.said.map((one) => one.said)).toEqual(['of the other account', 'mine']);
    expect(t.choose({ read: first.read }).said).toEqual([]);
    const second = t.choose({ read: first.read }, { spans: [span(0, 15), span(15, 30)] });
    // The answer before it is of the stretch before: it does not go with this one.
    expect(second.said).toMatchObject([{ said: 'mine again', before: '' }]);
    expect(t.choose({ read: second.read }, { spans: [span(0, 30)] }).said).toEqual([]);
  });

  it('reads nothing without two records', () => {
    const t = world(talk, []);
    expect(t.choose()).toMatchObject({ said: [], read: {} });
  });

  it('passes over a line that is still being written, and reads it when it is whole', () => {
    const t = world([person(1, 'whole')]);
    const half = JSON.stringify(person(2, 'being written'));
    appendFileSync(t.file, half.slice(0, 40));
    const first = t.choose();
    expect(first.said.map((one) => one.said)).toEqual(['whole']);
    appendFileSync(t.file, `${half.slice(40)}\n`);
    expect(t.choose({ read: first.read }).said.map((one) => one.said)).toEqual(['being written']);
  });

  it('starts again in a file that became shorter, and takes nothing a second time', () => {
    const t = world([person(1, 'x'.repeat(2000)), person(2, 'second')]);
    const first = t.choose();
    writeFileSync(t.file, lines([person(2, 'second'), person(3, 'third')]));
    expect(t.choose({ read: first.read }).said.map((one) => one.said)).toEqual(['third']);
  });

  it('reads on in a long file, past a line too long to hold, with the answer before', () => {
    const t = world([person(1, 'first'), other(2, [{ type: 'tool_result', content: 'o'.repeat(9 * 1024 * 1024) }]), model(3, 'JUST-BEFORE')]);
    const first = t.choose();
    appendFileSync(t.file, lines([person(4, 'second')]));
    expect(t.choose({ read: first.read }).said).toMatchObject([{ said: 'second', before: 'JUST-BEFORE' }]);
  });

  it('takes the newest first, up to what one run reads, and counts the rest', () => {
    const t = world([person(1, 'a'.repeat(50)), person(2, 'b'.repeat(50)), person(3, 'c'.repeat(50))]);
    const { said, over } = t.choose({ most: 120 });
    expect(said.map((one) => one.said[0])).toEqual(['c', 'b']);
    expect(over).toBe(1);
  });

  it('leaves the answers out of a message before it leaves the message out', () => {
    const t = world([model(1, 'x'.repeat(100)), person(2, 'a short rule'), model(3, 'y'.repeat(100))]);
    expect(t.choose({ most: 50 })).toMatchObject({ said: [{ said: 'a short rule', before: '', after: '' }], over: 0 });
  });
});
