/**
 * What one run does with the curator (ADR 0026, note of 2026-12-28): which items it gets, each text once, and what its
 * proposals become: candidates for the review that follows, or a proposal that waits for the person. No fact is changed here.
 */
import type { Caller } from '../claude-call.js';
import { oneLine } from '../notes.js';
import { withProjectLock } from '../project-storage.js';
import { factHash, factsOf } from './accepted.js';
import type { Personal } from './checks.js';
import { askCurator, type CuratorRun } from './curator.js';
import { itemId, mark, type Item, type Memory } from './curator-items.js';
import type { Proposal } from './curator-tools.js';
import { addCandidate, listCandidates, reworkCandidate } from './inbox.js';
import { isAccepted, listPreferences, MAX_WAITING, preferencesDir, savePreference } from './preferences.js';
import type { Look } from './review.js';
import { curatorPersona } from '../personas.js';

/** What a run of the curator leaves for the review and for the person. */
export interface Pass {
  /** What it says of a candidate, by name: those the review has to see again. */
  looks: Map<string, Look>;
  /** Marks of the texts it had or wrote: none is given to it again. */
  looked: string[];
  /** The facts it proposes to drop, which only the person decides. */
  drops: Record<string, { hash: string; reason: string }>;
  usd?: number;
  /** Why it did nothing at all. */
  failed?: string;
}

/** Writes one proposal down where the review or the person finds it. */
function apply(memory: Memory, item: Item, proposal: Proposal, now: Date, pass: Pass): void {
  const { folder, key, env } = memory;
  const { file } = item;
  if (proposal.kind === 'preference') {
    const dir = preferencesDir(key, env);
    const waiting = listPreferences(dir, 'waiting');
    // One of that name waits already, in words of a session: that one is asked.
    if (isAccepted(dir, proposal.name, proposal.rule) || waiting.length >= MAX_WAITING || waiting.some((one) => one.name === proposal.name)) return;
    savePreference(dir, 'waiting', { name: proposal.name, rule: proposal.rule, source: oneLine(file.note.source ?? file.name), author: 'memory-curator' });
    if (item.kind === 'candidate') pass.looks.set(file.name, { preference: proposal.name });
    return;
  }
  if (proposal.kind === 'drop') {
    if (item.kind === 'fact') pass.drops[file.name] = { hash: factHash(file.text), reason: proposal.reason };
    else pass.looks.set(file.name, { drop: proposal.reason });
    return;
  }
  const { text, description, source, paths, check } = proposal;
  const origin = { source, ...(paths ? { paths } : {}), ...(check ? { check } : {}) };
  pass.looked.push(factHash(text));
  if (item.kind === 'fact') {
    pass.looks.set(addCandidate(folder, { ...origin, name: file.name, description, modified: now.toISOString() }, text), { replaces: file.name });
    return;
  }
  const { author, program } = file.note;
  // Who wrote it stays said: what a member on another program wrote waits for the person, reworked or not.
  reworkCandidate(folder, file, { ...origin, name: file.name, description, modified: now.toISOString(), ...(author ? { author } : {}), ...(program ? { program } : {}) }, text);
}

interface PassAsk {
  caller: Caller;
  /** rein's private folder for the files of the call. */
  dir: string;
  now: Date;
  ask?: typeof askCurator;
  /** Told how many items have a proposal, while the call goes on. */
  dealt?: (count: number) => void;
  /** The project's .env values to keep out of the prompt and the tools, as runReview computed them. */
  envValues: readonly string[];
}

/** Asks the curator about `items` and writes down what it proposed. */
export async function curatorPass(memory: Memory & { repository: string }, items: readonly Item[], who: Personal, { caller, dir, now, ask = askCurator, dealt, envValues }: PassAsk): Promise<Pass> {
  const { folder, key, env, repository } = memory;
  const accepted = () => factsOf(folder, key, env).accepted;
  const { body, effort } = curatorPersona(env);
  const run: CuratorRun = await ask(caller, { dir, root: repository, items, facts: accepted(), who, persona: { body, effort }, dealt, envValues });
  const pass: Pass = { looks: new Map(), looked: [], drops: {}, ...(run.usd === undefined ? {} : { usd: run.usd }) };
  // It never began, as with no login: the items are for the next run.
  if (run.failed && !run.calls) return { ...pass, failed: run.failed };
  withProjectLock(key, env, () => {
    const there = new Map([...listCandidates(folder).map((file) => ({ kind: 'candidate' as const, file })), ...accepted().map((file) => ({ kind: 'fact' as const, file }))].map((one) => [itemId(one), one.file.text]));
    for (const proposal of run.proposals) {
      const item = items.find((one) => itemId(one) === proposal.item);
      // What its writer or a person changed meanwhile is not what was looked at.
      if (item && there.get(itemId(item)) === item.file.text) apply(memory, item, proposal, now, pass);
    }
  });
  pass.looked.push(...items.map((item) => mark(item.kind, item.file)));
  return pass;
}
