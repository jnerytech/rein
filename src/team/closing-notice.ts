/**
 * What the lead's terminal says when the lead closes and the team goes on: a frame titled with the team, with each command
 * on a line of its own, so that it can be copied. A command is never cut or wrapped: where the frame would do that, and
 * without colour or a terminal, the same lines go without it.
 */
import type { Writable } from 'node:stream';
import { styleText } from 'node:util';
import { box } from '../clack.js';
import { plain } from '../fs-util.js';
import { wrapWords } from '../terminal.js';

export interface Notice {
  title: string;
  /** What goes on: a sentence, which may be wrapped. */
  line: string;
  commands: readonly (readonly [label: string, command: string])[];
}

/** The border and the padding `box` puts beside a line. */
const AROUND = 6;
const PLAIN_INDENT = '      ';

const length = (text: string): number => [...text].length;

/** `notice` for a terminal of `width` columns; `width` undefined: the output is not a terminal. */
export function noticeText(notice: Notice, width: number | undefined, env: NodeJS.ProcessEnv): string {
  // Made safe before it is coloured: a name in it can come from the repository.
  const title = plain(notice.title);
  const line = plain(notice.line);
  const commands = notice.commands.map((row) => row.map(plain) as [string, string]);
  const isPlain = width === undefined || Boolean(env.NO_COLOR) || env.TERM === 'dumb';
  const column = Math.max(...commands.map(([label]) => length(label))) + 2;
  const labelled = commands.map(([label, command]) => ({ label: label.padEnd(column), command }));
  const shown = (command: string): string => (isPlain ? command : styleText('cyan', command, { validateStream: false }));
  const rows = labelled.map(({ label, command }) => label + shown(command));
  // `box` takes an even number of columns.
  const room = width === undefined ? 0 : width - (width % 2) - AROUND;
  const widest = Math.max(length(title) + 2, ...labelled.map(({ label, command }) => length(label + command)));
  if (isPlain || widest > room) {
    const sentence = width === undefined ? [line] : wrapWords(line, width - PLAIN_INDENT.length);
    // A command that does not fit beside its label goes under it, with less indent where that is what it takes.
    const listed = labelled.flatMap(({ label, command }, i) => {
      if (width === undefined || PLAIN_INDENT.length + length(label + command) <= width) return [PLAIN_INDENT + rows[i]!];
      const indent = Math.max(0, Math.min(PLAIN_INDENT.length + 2, width - length(command)));
      return [PLAIN_INDENT + label.trimEnd(), ' '.repeat(indent) + shown(command)];
    });
    return [`\nrein: ${title}`, ...sentence.map((row) => PLAIN_INDENT + row), ...listed].join('\n');
  }
  let drawn = '';
  const output = {
    columns: width,
    write: (chunk: string) => {
      drawn += chunk;
      return true;
    },
  } as unknown as Writable;
  box([...wrapWords(line, room), '', ...rows].join('\n'), ` ${title} `, { output, width: 'auto', rounded: true, withGuide: false });
  return `\n${drawn.replace(/\n$/, '')}`;
}
