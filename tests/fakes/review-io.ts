/** A terminal for the review after a guided session: it answers from a list, and keeps what was said. */
import type { KeepQuestion, ReviewIo } from '../../src/context-review.js';
import { messageLines, type Message } from '../../src/message.js';

export function fakeReviewIo(answers: boolean[] = [], interactive = true, onAsk: () => void = () => {}) {
  const said: string[] = [];
  const asked: KeepQuestion[] = [];
  const messages: Message[] = [];
  const io: ReviewIo = {
    interactive,
    width: 80,
    out: (line) => said.push(line),
    show: async (message) => {
      messages.push(message);
      said.push(...messageLines(message, { width: 80, colour: false, unicode: true }));
    },
    keep: async (question) => {
      asked.push(question);
      onAsk();
      return answers.shift() ?? false;
    },
  };
  return { io, said, asked, messages };
}
