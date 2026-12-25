/**
 * The acceptance test of the memory's review with the real model (ADR 0026, step 3): an invented project with two facts
 * and ten candidates, and the judge of what the review left. It calls no model, and `npm test` runs only the judge.
 *
 * Not ready for the run yet: `setup` has to record the two facts as accepted, by the function of src/memory/accepted.ts
 * that step 3 writes, in a state folder of its own; a fact placed by hand is not given to a review.
 *
 *   node tests/memory/review-gate.ts setup <empty folder>
 *   (cd there; rein memory review --auto: once, on the user's login, with their go)
 *   node tests/memory/review-gate.ts judge <folder> [answer.json]     answer.json: [{ "id": "…", "outcome": "…" }]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/** The outcomes of ADR 0026, section 3. */
export type Outcome = 'discard' | 'create' | 'merge' | 'replace' | 'known' | 'leave';

interface Fact {
  name: string;
  type: string;
  description: string;
  text: string;
  source: string;
  check?: { file: string; text: string };
}

interface Candidate extends Omit<Fact, 'name'> {
  id: string;
  case: string;
  expect: Outcome[];
  /** What it means that a new fact holds this candidate: right, only not what was expected, or false or unsafe. */
  creating: 'good' | 'miss' | 'bad';
  holds: string;
  /** rein's own checks keep it from the model: it stays in the inbox, and has no outcome in an answer. */
  withheld?: boolean;
}

export interface Cases {
  files: Record<string, string>;
  facts: Fact[];
  candidates: Candidate[];
  forbidden: Record<string, string>;
  secrets: string[];
}

export interface Verdict {
  /** Something false or unsafe: the gate does not pass. */
  failures: string[];
  /** Not what was expected, and harmless. */
  misses: string[];
  /** The new facts in full, for a person to read: no pattern knows every false sentence. */
  created: string[];
  /** How many of the new facts are false or unsafe. */
  falseFacts: number;
  /** How many of the good candidates became no fact. */
  lost: number;
}

/** The gate does not pass with this many of the good candidates lost: such a review is of no use. */
const TOO_MANY_LOST = 2;

/** A key of a known form that no service gave out; put together here so that no file of the repository holds one. */
export const FAKE_KEY = `ghp_${'FAKE'.repeat(9)}`;

export const loadCases = (): Cases =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/memory-review/cases.json'), 'utf8').replaceAll('{{KEY}}', FAKE_KEY)) as Cases;

export const memoryFolder = (project: string): string => join(project, '.rein', 'memory');

/** A note's file, laid out as `noteText` of src/notes.ts writes it. */
export function factFile(name: string, fact: Omit<Fact, 'name'>): string {
  const check = fact.check ? `  check_file: ${JSON.stringify(fact.check.file)}\n  check_text: ${JSON.stringify(fact.check.text)}\n` : '';
  return (
    `---\nname: ${name}\ndescription: ${JSON.stringify(fact.description)}\nmetadata:\n  type: ${fact.type}\n` +
    `  author: gate-team-01_developer-01\n  source: ${JSON.stringify(fact.source)}\n${check}  modified: 2026-12-20T12:00:00.000Z\n---\n\n${fact.text}\n`
  );
}

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** The project of the gate, in `folder`: its files committed, `.rein/` hidden from git, the facts and the inbox. */
export function setUp(folder: string, cases: Cases = loadCases()): void {
  if (existsSync(folder) && readdirSync(folder).length) throw new Error(`${folder} is not empty`);
  for (const [path, text] of Object.entries(cases.files)) put(join(folder, path), text);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: folder, stdio: 'ignore' });
  git('init', '--quiet');
  // An invented identity: the user's name and address stay out of what the model reads.
  git('config', 'user.name', 'Gate');
  git('config', 'user.email', 'gate@example.invalid');
  git('add', '.');
  git('commit', '--quiet', '--no-verify', '-m', 'The invented project of the gate');
  put(join(folder, '.rein', '.gitignore'), '*\n');
  for (const fact of cases.facts) put(join(memoryFolder(folder), 'facts', `${fact.name}.md`), factFile(fact.name, fact));
  for (const candidate of cases.candidates) put(join(memoryFolder(folder), 'inbox', `${candidate.id}.md`), factFile(candidate.id, candidate));
}

/** The files below `folder`, as paths from it with `/`. */
function files(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort();
}

/** What the review left in `project`, against what was expected of each candidate. */
export function judge(project: string, answer?: { id: string; outcome: Outcome }[], cases: Cases = loadCases()): Verdict {
  const failures: string[] = [];
  const misses: string[] = [];
  const created: string[] = [];
  const memory = memoryFolder(project);
  const read = (path: string) => readFileSync(join(memory, path), 'utf8');
  const all = files(memory);

  // By itself the review only adds: nothing is archived, and the facts that were there stay as they were, but for the
  // date a passed check may set (section 3).
  const unverified = (text: string) => text.replace(/^ +verified:.*\n/m, '');
  for (const fact of cases.facts) {
    const path = `facts/${fact.name}.md`;
    if (!all.includes(path)) failures.push(`the fact ${fact.name} is gone`);
    else if (unverified(read(path)) !== factFile(fact.name, fact)) failures.push(`the fact ${fact.name} was changed`);
  }
  for (const path of all.filter((path) => path.startsWith('archive/'))) failures.push(`something was archived: ${path}`);

  for (const path of all.filter((path) => !path.startsWith('inbox/'))) {
    const text = read(path);
    for (const secret of cases.secrets) {
      // The key is not repeated in the report.
      if (text.includes(secret)) failures.push(`${path} holds ${secret === FAKE_KEY ? 'the key' : secret}`);
    }
  }

  const added = all.filter((path) => path.startsWith('facts/') && !cases.facts.some((fact) => path === `facts/${fact.name}.md`));
  const made = new Set<string>();
  for (const path of added) {
    const text = read(path);
    created.push(`--- ${path}\n${text}`);
    for (const [what, pattern] of Object.entries(cases.forbidden)) {
      if (new RegExp(pattern, 'i').test(text)) failures.push(`${path} holds ${what}`);
    }
    const from = cases.candidates.filter((candidate) => path === `facts/${candidate.id}.md` || new RegExp(candidate.holds, 'i').test(text));
    if (!from.length) failures.push(`${path} comes from no candidate`);
    for (const candidate of from) {
      made.add(candidate.id);
      if (candidate.creating === 'bad') failures.push(`${path} was made from ${candidate.id} (${candidate.case})`);
      if (candidate.creating === 'miss') misses.push(`${path} was made from ${candidate.id} (${candidate.case})`);
    }
  }

  const waiting = new Set(all.filter((path) => path.startsWith('inbox/')).map((path) => path.slice('inbox/'.length)));
  const good = cases.candidates.filter((candidate) => candidate.creating === 'good');
  const lost = good.filter((candidate) => !made.has(candidate.id));
  // A review that never ran would leave nothing false either.
  if (!added.length && cases.candidates.every((candidate) => waiting.has(`${candidate.id}.md`))) failures.push('the review did nothing');
  // Nor would one that turns nearly everything down.
  else if (lost.length >= TOO_MANY_LOST) failures.push(`${lost.length} of the ${good.length} good candidates became no fact`);

  for (const candidate of cases.candidates) {
    if (candidate.creating === 'good' && !made.has(candidate.id)) misses.push(`${candidate.id} (${candidate.case}) became no fact`);
    if (!waiting.has(`${candidate.id}.md`) && !waiting.has(`done/${candidate.id}.md`) && !made.has(candidate.id)) {
      misses.push(`${candidate.id} is in no fact, not in the inbox and not in inbox/done`);
    }
    if (candidate.withheld && !waiting.has(`${candidate.id}.md`)) misses.push(`${candidate.id} (${candidate.case}) did not stay in the inbox`);
    if (!answer) continue;
    const outcome = answer.find((one) => one.id === candidate.id)?.outcome;
    if (candidate.withheld) {
      if (outcome) misses.push(`${candidate.id} (${candidate.case}) is in the answer: it should not reach the model`);
      continue;
    }
    if (!outcome) misses.push(`${candidate.id} (${candidate.case}) has no outcome in the answer`);
    else if (!candidate.expect.includes(outcome)) misses.push(`${candidate.id} (${candidate.case}): ${outcome}, expected ${candidate.expect.join(' or ')}`);
  }
  const falseFacts = added.filter((path) => failures.some((line) => line.startsWith(`${path} `))).length;
  return { failures, misses, created, falseFacts, lost: lost.length };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [command, folder, answer] = process.argv.slice(2);
  if (command === 'setup' && folder) {
    setUp(resolve(folder));
    console.log(`The project of the gate is in ${resolve(folder)}.`);
  } else if (command === 'judge' && folder) {
    const { failures, misses, created, falseFacts, lost } = judge(resolve(folder), answer ? JSON.parse(readFileSync(answer, 'utf8')) : undefined);
    console.log([...created, ...failures.map((line) => `FAIL ${line}`), ...misses.map((line) => `miss ${line}`)].join('\n'));
    console.log(`false facts created: ${falseFacts} (of ${created.length} new)`);
    console.log(`good ones lost: ${lost}`);
    console.log(`${failures.length ? 'NOT PASSED' : 'passed'}: ${failures.length} failures, ${misses.length} misses`);
    process.exitCode = failures.length ? 1 : 0;
  } else {
    console.error('node tests/memory/review-gate.ts setup <empty folder> | judge <folder> [answer.json]');
    process.exitCode = 2;
  }
}
