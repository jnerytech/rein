import { describe, expect, it } from 'vitest';
import { lineNaming, parseEnv, secretParts } from '../src/secret-env.js';
import { formsOf, masker, type Hidden } from '../src/secret-mask.js';

/** A made-up password with characters that each form writes its own way. */
const PASSWORD = 'Zq7#kd/9 "x"&=é';
const HIDDEN: Hidden[] = [{ name: 'DB_PASSWORD', value: PASSWORD }];
const MARK = '[secret DB_PASSWORD]';

/** `pieces` through one masker. */
function through(pieces: (string | Buffer)[], hidden: readonly Hidden[] = HIDDEN): string {
  const mask = masker(hidden);
  return Buffer.concat([...pieces.map((piece) => mask.push(Buffer.from(piece))), mask.end()]).toString('utf8');
}

describe('what is taken out of the output', () => {
  it.each([
    ['plain', PASSWORD],
    ['base64', Buffer.from(PASSWORD).toString('base64')],
    ['base64url', Buffer.from(PASSWORD).toString('base64url')],
    ['hex', Buffer.from(PASSWORD).toString('hex')],
    ['hex in capitals', Buffer.from(PASSWORD).toString('hex').toUpperCase()],
    ['in an address', encodeURIComponent(PASSWORD)],
    ['in an address, small letters', encodeURIComponent(PASSWORD).replace(/%[0-9A-F]{2}/g, (code) => code.toLowerCase())],
    ['as a form sends it', new URLSearchParams({ p: PASSWORD }).toString().slice(2)],
    ['in JSON', JSON.stringify(PASSWORD).slice(1, -1)],
  ])('hides a value %s', (_, form) => {
    expect(through([`before ${form} after\n`])).toBe(`before ${MARK} after\n`);
  });

  it.each([0, 1, 2])('hides a value inside a longer base64 text, %i bytes into it', (place) => {
    const out = through([Buffer.from(`${'u:'.slice(0, place)}${PASSWORD}:rest of it`).toString('base64')]);
    expect(out).toContain(MARK);
    // What is left around the mark decodes to none of the value.
    for (const form of formsOf(PASSWORD)) expect(out).not.toContain(form);
    expect(out.length).toBeLessThan(MARK.length + 24);
  });

  it('hides a value cut at every byte between two pieces', () => {
    const text = Buffer.from(`a ${PASSWORD} b ${Buffer.from(PASSWORD).toString('base64')} c\n`);
    const whole = through([text]);
    expect(whole).toBe(`a ${MARK} b ${MARK} c\n`);
    for (let cut = 1; cut < text.length; cut++) expect(through([text.subarray(0, cut), text.subarray(cut)]), `cut at ${cut}`).toBe(whole);
    expect(through([...text].map((byte) => Buffer.from([byte])))).toBe(whole);
  });

  it('holds back only an ending that may be the start of a value', () => {
    const mask = masker(HIDDEN);
    const written = (piece: string) => mask.push(Buffer.from(piece)).toString();
    expect(written('Listening on port 3000\n')).toBe('Listening on port 3000\n');
    expect(written('password: Zq7')).toBe('password: ');
    expect(written(' is not it\n')).toBe('Zq7 is not it\n');
    expect(mask.end().toString()).toBe('');
  });

  it('hides nothing for an empty value, and keeps bytes that are no text', () => {
    const bytes = Buffer.from([0, 255, 128, 10]);
    const mask = masker([{ name: 'EMPTY', value: '' }, ...HIDDEN]);
    expect(Buffer.concat([mask.push(bytes), mask.end()])).toEqual(bytes);
  });

  it('leaves nothing of two values that overlap, or of one inside another', () => {
    const hidden = [{ name: 'A', value: 'abcdefgh' }, { name: 'B', value: 'efghijkl' }, { name: 'C', value: 'cdef' }];
    expect(through(['1 abcdefghijkl 2'], hidden)).toBe('1 [secret A] 2');
    expect(through(['abcdefgh', 'ijkl'], hidden)).not.toMatch(/ijkl|abcd/);
    expect(through(['xxcdefxx efghij', 'kl'], hidden)).toBe('xx[secret C]xx [secret B]');
    expect(through(['abcdefghabcdefgh'], hidden)).toBe('[secret A][secret A]');
  });

  it('does not take the words of a mark for a value', () => {
    expect(through(['PASSWORD12345 PASSWORD'], [{ name: 'PASSWORD', value: 'PASSWORD12345' }, { name: 'OTHER', value: 'PASSWORD' }])).toBe('[secret PASSWORD] [secret OTHER]');
  });
});

describe('a .env as programs read it', () => {
  const entries = (text: string) => parseEnv(text).map(({ name, value, line }) => [name, value, line]);

  it('reads names, quotes, comments and export', () => {
    expect(entries('\uFEFF# a note\r\nexport A=one\r\nB="two # not a comment" # one\r\nC=\'t$hree\'\r\nD=four #five\r\nE=six#seven\r\nF=\r\nG= # nothing\r\n')).toEqual([
      ['A', 'one', 2],
      ['B', 'two # not a comment', 3],
      ['C', 't$hree', 4],
      ['D', 'four', 5],
      ['E', 'six#seven', 6],
      ['F', '', 7],
      ['G', '', 8],
    ]);
    // What another reader takes the line for is hidden too.
    expect(parseEnv('E=six#seven')[0]!.also).toEqual(['six']);
  });

  it('keeps a value of many lines in one entry, so no part of a key is read as a name', () => {
    const key = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADAN=\nabcdEFGH1234=\n-----END PRIVATE KEY-----';
    expect(entries(`KEY="${key}"\nUNQUOTED=${key}\nNEXT=1\n`)).toEqual([
      ['KEY', key, 1],
      ['UNQUOTED', key, 5],
      ['NEXT', '1', 9],
    ]);
  });

  it('reads the escapes of double quotes, and hides each reading', () => {
    const [entry] = parseEnv('A="line\\none \\"q\\""');
    expect(entry!.value).toBe('line\none \\"q\\"');
    expect(entry!.also).toContain('line\none "q"');
    expect(entry!.also).toContain('line\\none \\"q\\"');
  });

  it('takes a quote that no line closes as it stands, and reads on', () => {
    expect(entries('A="open\nB=2')).toEqual([['A', '"open', 1], ['B', '2', 2]]);
  });

  it('expands ${NAME} of an earlier line, but not between single quotes', () => {
    const [, url, literal, unknown] = parseEnv("PASSWORD=s3cretpw\nURL=postgres://u:${PASSWORD}@db/x\nRAW='${PASSWORD}'\nOTHER=${HOME}/x");
    expect(url!.value).toBe('postgres://u:s3cretpw@db/x');
    expect(literal!.value).toBe('${PASSWORD}');
    expect(unknown!.value).toBe('${HOME}/x');
  });

  it('gives the line where a value of many starts, and leaves out one with a NUL', () => {
    expect(entries('A="1\n2"\nB=x\0y\nC=3')).toEqual([['A', '1\n2', 1], ['C', '3', 4]]);
  });

  it('finds the line of a name in whatever form it is written', () => {
    for (const line of ['A=1', 'export A = 1', 'A: 1', 'A="', 'A']) expect(lineNaming(`# A=\n${line}`, 'A'), line).toBe(2);
    expect(lineNaming('AB=1\n# A=1', 'A')).toBe(0);
  });

  it('takes the password of an address, and each line of a value of many', () => {
    expect(secretParts('postgres://user:p%40ss-word@db:5432/x')).toEqual(['postgres://user:p%40ss-word@db:5432/x', 'p%40ss-word', 'p@ss-word']);
    expect(secretParts('redis://:hunter2hunter@cache')).toContain('hunter2hunter');
    expect(secretParts('http://localhost:3000/a@b')).toEqual(['http://localhost:3000/a@b']);
    expect(secretParts('amqp://a:p@ss@host')).toContain('p@ss');
    expect(secretParts('git://token@host')).toEqual(['git://token@host']);
    expect(secretParts('-----BEGIN KEY-----\nMIIEvQIBADAN\n-----END KEY-----')).toContain('MIIEvQIBADAN');
  });
});
