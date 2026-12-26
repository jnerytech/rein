/**
 * The model of the screenshots: a small server that speaks Anthropic's Messages API and plays one scene, so the images
 * of the docs come from a real rein team with no account. Each session of the team gets fixed tool calls; the tools
 * run for real, so the files, the commits and the test output on screen are true. Only the words and the token
 * counts are made up.
 */
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';

export const PORT = 8080;

/** What the sessions say, in the language the team is started in. */
export const SCENE = {
  en: {
    request: 'Add a discount code to the cart, with tests.',
    first: 'Waiting for the other member.',
    hello: 'developer-01 and reviewer-01 are ready. What are we building?',
    delegated: 'developer-01 builds it and reviewer-01 checks it. I will tell you when it is verified.',
    brief: 'discount: add the code SAVE10 (10% off) to total() in src/cart.js; other codes change nothing. Add tests. Verify by: reviewer-01. Report "ready at <commit>".',
    intro: (member) => `${member} joined the team and is waiting for work.`,
    waiting: 'Waiting for work.',
    ready: (id) => `discount: ready at ${id}. total(items, "SAVE10") takes 10% off, with 2 new tests; npm test passes.`,
    handedOff: 'Sent to reviewer-01.',
    seen: 'developer-01 is ready; reviewer-01 is checking it.',
    verified: (id) => `discount: verified at ${id}. Read the diff, ran the tests: an unknown code changes nothing.`,
    reviewed: 'Verified, and told the lead.',
    done: (id) => `Done. developer-01 added the SAVE10 code to the cart, with tests, and reviewer-01 verified commit ${id}.\n\nIt is on the developer's branch, not in main yet. Should I add a devops member to merge it?`,
    commit: 'Add the SAVE10 discount code',
    test: ['takes 10% off with SAVE10', 'ignores an unknown code'],
  },
  'pt-BR': {
    request: 'Adicione um cupom de desconto ao carrinho, com testes.',
    first: 'Esperando o outro membro.',
    hello: 'developer-01 e reviewer-01 estão prontos. O que vamos construir?',
    delegated: 'developer-01 faz e reviewer-01 confere. Aviso quando estiver verificado.',
    brief: 'discount: adicione o cupom SAVE10 (10% de desconto) a total() em src/cart.js; outros códigos não mudam nada. Com testes. Verify by: reviewer-01. Avise "ready at <commit>".',
    intro: (member) => `${member} entrou na equipe e espera trabalho.`,
    waiting: 'Esperando trabalho.',
    ready: (id) => `discount: ready at ${id}. total(items, "SAVE10") dá 10% de desconto, com 2 testes novos; npm test passa.`,
    handedOff: 'Enviado ao reviewer-01.',
    seen: 'developer-01 terminou; reviewer-01 está conferindo.',
    verified: (id) => `discount: verified at ${id}. Li o diff e rodei os testes: um código desconhecido não muda nada.`,
    reviewed: 'Verificado, e a líder foi avisada.',
    done: (id) => `Pronto. developer-01 adicionou o cupom SAVE10 ao carrinho, com testes, e reviewer-01 verificou o commit ${id}.\n\nEle está no branch do developer, ainda não no main. Adiciono um membro devops para fazer o merge?`,
    commit: 'Add the SAVE10 discount code',
    test: ['takes 10% off with SAVE10', 'ignores an unknown code'],
  },
};

const CART = `const CODES = { SAVE10: 0.1 };

export function total(items, code) {
  const sum = items.reduce((acc, i) => acc + i.price * i.quantity, 0);
  const off = Object.hasOwn(CODES, code) ? CODES[code] : 0;
  return sum * (1 - off);
}
`;

const testFile = (names) => `import { test } from 'node:test';
import assert from 'node:assert';
import { total } from '../src/cart.js';

const items = [{ price: 5, quantity: 2 }];

test('adds up the cart', () => {
  assert.equal(total(items), 10);
});

test('${names[0]}', () => {
  assert.equal(total(items, 'SAVE10'), 9);
});

test('${names[1]}', () => {
  assert.equal(total(items, 'NOPE'), 10);
});
`;

/** Where each session's context starts, in tokens; every answer adds to it. */
const START_TOKENS = { lead: 31_000, 'developer-01': 24_000, 'reviewer-01': 22_000 };

const textOf = (content) => (typeof content === 'string' ? content : (content ?? []).map((b) => b.text ?? (b.type === 'tool_result' ? textOf(b.content) : '')).join('\n'));

/**
 * What the session was sent since its last answer. Claude Code splits it: a tool's result, then notes of its own,
 * some with the role `system`.
 */
function newBlocks(messages) {
  const since = messages.findLastIndex((m) => m.role === 'assistant') + 1;
  return messages
    .slice(since)
    .filter((m) => m.role === 'user')
    .flatMap((m) => (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]));
}

const COMMIT = /\b[0-9a-f]{7}\b/;
const MEMBERS = ['developer-01', 'reviewer-01'];

/** Numbers the tool calls: Claude Code drops a call whose id it has seen, result and all. */
let calls = 0;

/** What a session was just sent, and the ways to answer it. A tool call's id ends in the step that comes after it. */
function turnOf(who, words, messages, folder, run, memo) {
  const blocks = newBlocks(messages);
  const call = (name, tool, input) => ({ tool, input, id: `toolu_${who.replaceAll(/\W/g, '')}_${++calls}_${name}` });
  return {
    who,
    words,
    folder,
    memo,
    said: textOf(blocks),
    step: blocks.find((b) => b.type === 'tool_result')?.tool_use_id.split('_').at(-1),
    everything: messages.map((m) => textOf(m.content)).join('\n'),
    call,
    send: (name, to, message) => call(name, 'SendMessage', { to: `${run}-${to}`, summary: 'discount', message }),
    load: (name) => call(name, 'ToolSearch', { query: 'select:SendMessage', max_results: 1 }),
  };
}

function lead({ words, step, said, everything, send, load }) {
  if (step === 'load') return send('brief', 'developer-01', words.brief);
  if (step === 'brief') return { text: words.delegated };
  if (said.includes('verified at')) return { text: words.done(COMMIT.exec(said)[0]) };
  if (said.includes('ready at')) return { text: words.seen };
  if (said.includes(words.request)) return load('load');
  // Each member introduces itself; the two messages may come together or one by one.
  const here = MEMBERS.filter((member) => everything.includes(words.intro(member)));
  return { text: here.length < 2 ? words.first : words.hello };
}

/** The developer's steps after it has read the file it is to change, by the step that ended. */
const BUILD = {
  cart: ({ call, folder }) => call('tests', 'Read', { file_path: `${folder}/tests/cart.test.js` }),
  tests: ({ call, folder }) => call('code', 'Write', { file_path: `${folder}/src/cart.js`, content: CART }),
  code: ({ call, folder, words }) => call('cases', 'Write', { file_path: `${folder}/tests/cart.test.js`, content: testFile(words.test) }),
  cases: ({ call }) => call('run', 'Bash', { command: 'npm test 2>&1 | tail -9', description: 'Run the tests' }),
  run: ({ call, words }) => call('commit', 'Bash', { command: `git commit -qam '${words.commit}' && git rev-parse --short=7 HEAD`, description: 'Commit' }),
  commit: ({ send, words, memo, said }) => {
    [memo.commit] = COMMIT.exec(said);
    return send('review', 'reviewer-01', words.ready(memo.commit));
  },
  review: ({ send, words, memo }) => send('report', 'lead-01', words.ready(memo.commit)),
  report: ({ words }) => ({ text: words.handedOff }),
};

function developer(turn) {
  const next = BUILD[turn.step];
  if (next) return next(turn);
  if (turn.said.includes('discount:')) return turn.call('cart', 'Read', { file_path: `${turn.folder}/src/cart.js` });
  return turn.load('hello');
}

function reviewer({ words, step, said, everything, folder, call, send, load }) {
  const id = COMMIT.exec(/ready at [0-9a-f]{7}/.exec(everything)?.[0] ?? '')?.[0];
  if (step === 'diff') return call('check', 'Bash', { command: `git -C ${folder} show ${id}:tests/cart.test.js | grep "^test"`, description: 'List the tests' });
  if (step === 'check') return send('verdict', 'lead-01', words.verified(id));
  if (step === 'verdict') return { text: words.reviewed };
  if (said.includes('ready at')) return call('diff', 'Bash', { command: `git diff main...${id} --stat`, description: 'Read the change' });
  return load('hello');
}

/** The next answer of one session: `{ text }` or `{ tool, input, id }`, from what it was sent since its last one. */
function answer(turn) {
  // A member that writes before the lead is ready is told its message was held, then released: nothing to do.
  if (!turn.step && turn.said.includes('[Cross-session delivery notice]')) return { text: turn.words.waiting };
  if (turn.who === 'lead') return lead(turn);
  if (turn.step === 'hello') return turn.send('intro', 'lead-01', turn.words.intro(turn.who));
  if (turn.step === 'intro') return { text: turn.words.waiting };
  return turn.who === 'developer-01' ? developer(turn) : reviewer(turn);
}

/**
 * Starts the model. `gate` is a file: while it is missing, the developer's first edit is held back, so the team stays
 * busy long enough to be photographed. `log` is called with one line for each answer.
 */
export function startModel({ lang, gate, log = () => {} }) {
  const words = SCENE[lang];
  const context = { ...START_TOKENS };
  const memo = {};
  const greeted = new Set(['lead']);

  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', async () => {
      if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"input_tokens":100}');
        return;
      }
      const sent = JSON.parse(body);
      const system = JSON.stringify(sent.system);
      const [, who = 'lead'] = /You are \\"([a-z-]+-\d\d)\\", a member/.exec(system) ?? [];
      // The sessions' names, `<run>-<member>`, are what a message is sent to.
      const [, run] = /(acme-shop-[a-z-]+?-\d\d)-(?:lead|developer|reviewer)-\d\d/.exec(system) ?? [];
      const folder = /Primary working directory: ([^\\"]+)/.exec(JSON.stringify(sent.messages) + system)?.[1];
      const next = sent.tools?.length ? answer(turnOf(who, words, sent.messages, folder, run, memo)) : { text: 'ok' };
      log(`${who}: ${next.tool ?? 'text'} ${next.id ?? ''}`);
      // A real model takes seconds. A member that answers at once writes before the lead's screen is up, and the lead
      // holds the message and says so on screen.
      if (sent.tools?.length && !greeted.has(who)) {
        greeted.add(who);
        await new Promise((done) => setTimeout(done, 2000));
      }
      if (next.id?.endsWith('_code')) while (!existsSync(gate)) await new Promise((done) => setTimeout(done, 200));

      const added = 900 + JSON.stringify(newBlocks(sent.messages)).length;
      const before = context[who];
      context[who] += added;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const event = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      const usage = { input_tokens: 4, cache_creation_input_tokens: added, cache_read_input_tokens: before, output_tokens: 1 };
      event('message_start', {
        message: { id: `msg_${who}_${context[who]}`, type: 'message', role: 'assistant', model: sent.model, content: [], stop_reason: null, usage },
      });
      if (next.tool) {
        event('content_block_start', { index: 0, content_block: { type: 'tool_use', id: next.id, name: next.tool, input: {} } });
        event('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(next.input) } });
      } else {
        event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
        event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: next.text } });
      }
      event('content_block_stop', { index: 0 });
      const output = 120 + Math.round(JSON.stringify(next).length / 3);
      event('message_delta', { delta: { stop_reason: next.tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: output } });
      event('message_stop', {});
      res.end();
    });
  });
  return new Promise((done) => server.listen(PORT, '127.0.0.1', () => done(server)));
}
