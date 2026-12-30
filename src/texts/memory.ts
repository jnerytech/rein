/** The memory of a project, in both languages; `menu-texts.ts` joins the subjects (ADR 0009). */

import type { Message, Words } from '../message.js';
import { commonEn, commonPt } from './common.js';

const MEMORY = 'rein memory';
const OFF = 'rein memory curate --off';
const INSTALL = 'rein memory install';
const UNINSTALL = 'rein memory uninstall';
/** With `--all-projects` where the switch is for every project. */
const scoped = (command: string, everywhere: boolean): string => (everywhere ? `${command} --all-projects` : command);

/** What a review that ran by itself did; `undo` is the review's name when it changed something. */
export interface ReviewFigures {
  added: number;
  changed: number;
  replaced: number;
  /** The facts it replaced, by name. */
  names?: readonly string[];
  discarded: number;
  left: number;
  undo?: string;
  /** What its calls cost at list prices, when claude said. */
  usd?: number;
  uncommitted: boolean;
  /** The user took reviews back, so the line names the switch. */
  switchOff: boolean;
  /** What it read, to say why it changed nothing. `messages` is absent where no conversation is read. */
  looked?: { notes: number; facts: number; messages?: number };
}

/** "a, b and c", with the word of the language. */
const listed = (items: readonly string[], and: string): string => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${and} ${items.at(-1)}`);

/** How a language says what a run read. Each pair is one and many. */
interface ReadWords {
  note: [string, string];
  message: [string, string];
  fact: [string, string];
  and: string;
  read: (what: string) => string;
  /** It read `what`, and kept none of it. */
  readForNothing: (what: string) => string;
  /** Nothing was there; `conversations` when the run reads them. */
  empty: (conversations: boolean) => string;
}

/** Why a run changed nothing. What waits for the person was worth keeping, so it is not said to be nothing. */
function whyNothing({ looked, left }: ReviewFigures, words: ReadWords): string {
  if (!looked) return '';
  const counted = (count: number, [one, many]: [string, string]): string[] => (count ? [`${count} ${count === 1 ? one : many}`] : []);
  const read = [...counted(looked.notes, words.note), ...counted(looked.messages ?? 0, words.message), ...counted(looked.facts, words.fact)];
  // What is left was there, held back before the call: its row says why.
  if (!read.length) return left ? '' : words.empty(looked.messages !== undefined);
  return (left ? words.read : words.readForNothing)(listed(read, words.and));
}

const READ_EN: ReadWords = {
  note: ['note', 'notes'],
  message: ['message of yours', 'messages of yours'],
  fact: ['fact', 'facts'],
  and: 'and',
  read: (what) => `It read ${what}.`,
  readForNothing: (what) => `It read ${what}, and found nothing to keep or change.`,
  empty: (conversations) => `There was nothing to look at: ${conversations ? 'no note, fact or message of yours' : 'no note or fact'} was waiting.`,
};

const READ_PT: ReadWords = {
  note: ['nota', 'notas'],
  message: ['mensagem sua', 'mensagens suas'],
  fact: ['fato', 'fatos'],
  and: 'e',
  read: (what) => `Leu ${what}.`,
  readForNothing: (what) => `Leu ${what}, e não achou nada para guardar ou mudar.`,
  empty: (conversations) => `Não havia o que olhar: ${conversations ? 'nenhuma nota, fato ou mensagem sua' : 'nenhuma nota ou fato'} à espera.`,
};

/** The first five of `names`. */
const namesOf = (names: readonly string[]): string => `${names.slice(0, 5).join(', ')}${names.length > 5 ? ', …' : ''}`;

export const memoryEn = {
  /** What a person is told and asked about the memory (ADR 0026, section 2), `rein: ` first. */
  memory: {
    /** What `rein memory status` prints. */
    status: {
      title: (facts: number, toCheck: number) => {
        if (!facts) return "This project's memory has no facts yet.";
        const some = toCheck === 1 ? '1 is to check.' : `${toCheck} are to check.`;
        return `This project's memory has ${facts} ${facts === 1 ? 'fact' : 'facts'}. ${toCheck ? some : 'None is to check.'}`;
      },
      folder: (folder: string) => `The memory is in ${folder}.`,
      unchecked: (count: number) => `${count} ${count === 1 ? 'fact names' : 'facts name'} no text of a file that would confirm ${count === 1 ? 'it' : 'them'}.`,
      line: (source: string, why: string) => `${why} (source: ${source})`,
      unsourced: 'written before reviews',
      why: {
        unchecked: 'rein could not check it',
        notFound: (file: string) => `its check does not find the text in ${file} as committed`,
        changed: 'a commit changed its paths since it was written',
        older: (days: number) => `older than ${days} days`,
      },
      candidates: (candidates: number, left: number) => `${candidates} ${candidates === 1 ? 'candidate' : 'candidates'} in the inbox, ${left || 'none'} left for you.`,
      answer: 'To answer what waits for you, in a terminal:',
      holdsKey: (name: string) => `${name} (holds what looks like a key)`,
      notLoaded: (names: string) => `Not loaded until you accept them: ${names}.`,
      cost: (months: readonly (readonly [month: string, usd: number])[]) => `Cost at list price: ${months.map(([month, usd]) => ['US$', Number(usd).toFixed(2), 'in', month].join(' ')).join(', ')}.`,
      reviews: (reviews: number, known: number, undone: number) => `${reviews} ${reviews === 1 ? 'review' : 'reviews'} so far, ${undone} taken back. ${known} ${known === 1 ? 'candidate' : 'candidates'} said what a fact already said.`,
      noLook: (day: string, why: string): string => `The curator looked at nothing on its last run, ${day}: ${why}`,
      conversations: {
        read: 'The curator reads what you type in the sessions rein starts here, each only with its own account.',
        notTold: 'No conversation is read yet: rein says so first, at a start in a terminal.',
        without: 'No conversation is read: you chose that in "Project settings".',
        others: (count: number) => `${count} ${count === 1 ? 'conversation was' : 'conversations were'} had with another account than this terminal's: a run as that account reads ${count === 1 ? 'it' : 'them'}.`,
        over: (count: number) => `${count} ${count === 1 ? 'message' : 'messages'} did not fit in a run and will not be read.`,
        unmarked: (count: number) => `rein recognised no message in ${count} ${count === 1 ? 'conversation' : 'conversations'}: Claude Code may write them differently now.`,
      },
      outside: (count: number, folder: string) => `${count} ${count === 1 ? 'fact is' : 'facts are'} outside the repository, in ${folder}, and no session here loads ${count === 1 ? 'it' : 'them'}.`,
      move: 'To move them into the repository, in a terminal (one with a key never goes):',
      readThere: 'To read them where they are:',
      /** Facts whose check or paths rein cannot read, and what to do with them. */
      cannot: {
        secret: (names: readonly string[]) => `rein never reads a file that may hold a secret, so nothing can confirm ${names.join(', ')}: name another file in check_file.`,
        unread: (names: readonly string[]) => `rein cannot read the committed file that confirms ${names.join(', ')}: it is over 1 MiB or not fetched. Fetch it, or name another file in check_file.`,
        check: (names: readonly string[]) => `rein cannot read the check of ${names.join(', ')}. Write check_file, a path from the repository's root, and check_text, a text of that file.`,
        paths: (names: readonly string[]) => `rein cannot read some paths of ${names.join(', ')}, so a change there goes unseen. Write them as paths: ["src/a.ts"], each from the repository's root.`,
        edited: 'After you edit a fact, rein asks your yes to it at the next start in a terminal.',
        git: (names: readonly string[]) => `rein could not ask git about ${names.join(', ')}: check that this is a git repository with a commit.`,
      },
    },
    native: (count: number, folder: string) =>
      `Claude Code's memory is off in rein's sessions. Its ${count} ${count === 1 ? 'note' : 'notes'} in ${folder} ${count === 1 ? 'is' : 'are'} no longer read, and the rules and permissions in them no longer apply here.`,
    waiting: (count: number): Message => ({ mark: 'attention', title: `${count} ${count === 1 ? 'preference waits' : 'preferences wait'} for your yes.`, next: [{ say: 'To answer, in a terminal:', commands: [MEMORY] }] }),
    /** The screen of one preference that waits. */
    preference: {
      title: (index: number, total: number) => `Preference ${index} of ${total}: keep it for later sessions of this project?`,
      replaces: 'It replaces:',
      from: (name: string, author: string) => `${name}, proposed by ${author}. Source:`,
      empties: (count: number) => `(${count} empty lines)`,
      above: 'A part of it is above. Read it from the start.',
      keep: 'Keep',
      keepHint: 'later sessions load it',
      discard: 'Discard',
      discardHint: 'the proposal is deleted',
      later: 'Decide later',
      laterHint: 'it waits',
      keys: { ...commonEn.keys, back: 'leave the rest for later' },
      keptSince: ({ day, names }: { day: string; names: readonly string[] }): Message => ({
        mark: 'attention',
        title: `On ${day}, ${names.length} ${names.length === 1 ? 'preference was' : 'preferences were'} kept.`,
        next: [{ say: 'If that was not you, take it back:', commands: names.map((name) => `rein memory undo ${name}`) }],
      }),
      summary: (kept: number, discarded: number, waiting: number) =>
        `Preferences: kept ${kept}, discarded ${discarded}, waiting ${waiting}.${waiting ? ' rein asks about those again in 14 days, or at once with `rein memory`.' : ''}`,
    },
    full: (name: string, folder: string) => `The preference ${name} waits: the accepted ones are at their limit. Delete a file in ${folder} to make room.`,
    /** What the memory of the project holds, and where (`memory/holds.ts`). */
    holds: {
      facts: (count: number, folder: string) => `Facts of this project: ${count}, in ${folder}.`,
      candidates: (count: number) => `${count} ${count === 1 ? 'note' : 'notes'} in the inbox, not yet a fact.`,
      none: (folder: string) => `This project has no fact yet. Facts and notes go in ${folder}.`,
      notYet: (folder: string) => `This project has no fact yet: ${folder} appears with the first note or fact.`,
      add: (skill: boolean): string => (skill ? 'To add one, type /remember in a session.' : 'To add one, ask a session to remember it.'),
      preferences: (count: number, folder: string) => (count ? `Preferences, only on this machine: ${count} accepted, in ${folder}.` : 'Preferences, only on this machine: none yet.'),
    },
    none: (lines: readonly Words[]): Message => ({ title: 'No preference waits.', text: [...lines] }),
    facts: {
      waiting: (count: number): Message => ({ mark: 'attention', title: `${count} ${count === 1 ? 'fact of this project waits' : 'facts of this project wait'} for your yes.`, next: [{ say: 'To answer, in a terminal:', commands: [MEMORY] }] }),
      committed: (who: string) => `In git, by ${who}`,
      edited: (who: string) => `In git by ${who}, and changed on this machine since`,
      local: (who: string) => `Not in git: its file says by ${who}`,
      title: (count: number) => `Load ${count} ${count === 1 ? 'fact' : 'facts'} of this project in its sessions?`,
      before: 'No session loads them before your yes on this machine.',
      item: ({ name, changed, from }: { name: string; changed: boolean; from: string }) => `${name}, ${changed ? 'changed since your yes' : 'new'}. ${from}.`,
      hidden: (count: number) => `This file has ${count} ${count === 1 ? 'character that does' : 'characters that do'} not show.`,
      folder: (folder: string) => `Each one is a file in ${folder}`,
      above: (count: number) => (count === 1 ? 'The fact is above. Read it from the start.' : `The ${count} facts are above. Read them from the first.`),
      load: 'Load them',
      tell: 'Load them, and from now on only tell me what changed',
      no: 'Do not load them',
      notNow: 'Decide later',
      again: { title: 'Ask you again before new and changed facts load?', now: 'Now they load without your yes, and rein only names them.', yes: 'Yes, ask me', no: 'No, keep only telling me' },
      keys: { ...commonEn.keys, back: 'decide later' },
      accepted: 'Accepted. Later sessions of this project load them.',
      telling: 'Accepted. From now on a fact that is new or changes loads, and rein names it at the start. `rein memory` turns this off.',
      asking: 'rein asks again before a new or changed fact loads. Those loaded already stay accepted.',
      declined: 'Not accepted: no session loads them, and their files are as they were. rein asks again about one that changes, or with `rein memory`.',
      later: 'Not now: they wait. rein asks again in 14 days, or at once with `rein memory`.',
      loaded: (names: string) => `facts new or changed since your yes, loaded now: ${names}.`,
    },
    /** The questions of what a review left for the person (`rein memory`), and what a start says of them. */
    judge: {
      title: (index: number, total: number) => `Fact ${index} of ${total}: keep it for later sessions of this project?`,
      dropTitle: (index: number, total: number) => `Fact ${index} of ${total}: does it stay? The sessions of this project load it today.`,
      keyTitle: (index: number, total: number) => `Fact ${index} of ${total}: it cannot be kept. Delete it now?`,
      refusedTitle: (index: number, total: number) => `Fact ${index} of ${total}: it cannot be kept. Discard it?`,
      name: (name: string, author: string | undefined) => {
        const by = author ? ` The file says it is by ${author}.` : '';
        return `Name: ${name}.${by}`;
      },
      description: 'Description, as the file says:',
      source: 'Source, as the file says:',
      paths: 'About these paths, as the file says:',
      check: 'Checked by this text of a file, as the file says:',
      replaces: 'It replaces:',
      changes: 'It changes:',
      to: 'to:',
      after: 'The fact after the change:',
      /** Why it is here, one sentence each. */
      why: {
        leftToYou: (what: string) => `The review left it to you: ${what}.`,
        holds: (where: string, what: string) => `${where} holds ${what}`,
        line: (line: number) => `line ${line} of the text`,
        fields: { description: 'the description', source: 'the source', paths: 'the list of paths', check: 'the check' },
        /** What `personalLines` found, said in the language. */
        what: (found: string): string => found,
        old: 'an earlier version of rein did not record why',
        discard: 'The review would discard it.',
        known: (fact: string) => `The review says fact ${fact} already says this.`,
        change: 'The review would change a fact, and only you can allow it.',
        silent: 'The review said nothing about it.',
        said: 'The review wrote:',
        look: 'The curator looked in the code and would discard it. It wrote:',
        drops: 'The curator looked in the code and would take it out. It wrote:',
        unchecked: (file: string) => `rein could not check ${file}.`,
        program: (program: string) => `The file says a member on another program wrote it (${program}).`,
        unfit: 'What the review proposed did not fit, so this would be a new fact.',
        heard: 'It comes from what you said in a session: you decide, whatever the code shows.',
        long: (bytes: number, most: number) => `It is too long to be a fact: ${bytes} bytes, and the most is ${most}.`,
        refused: (why: string) => `rein cannot write it as a fact: ${why}.`,
      },
      youSaid: 'What you said:',
      wordsGone: 'The words it comes from are no longer kept.',
      privateToGit: 'Git sees this folder: what you said in private may be in this text and go into your next commit.',
      noModel: 'No model has read this text.',
      unknownModel: 'rein does not know if a model has read it.',
      marked: 'Lines marked >! hold something personal.',
      hidden: (count: number) => (count === 1 ? '1 invisible character was removed.' : `${count} invisible characters were removed.`),
      gitSees: 'Git sees this folder: a personal line you keep can go into your next commit and be published.',
      targetChanged: 'The fact it would change is not as the review saw it, so this would be added as a new fact.',
      /** A part printed above the question, because it did not fit. */
      above: (what: string, lines: number) => `${what} above, ${lines} lines. Read it from the start.`,
      aboveParts: { text: 'The text is', old: 'What it replaces is', change: 'The change is', after: 'The fact after the change is', description: 'The description is', source: 'The source is', paths: 'The list of paths is', check: 'The check is', said: 'What the review wrote is', yours: 'What you said is' },
      empties: (count: number) => `(${count} empty lines)`,
      noName: 'a fact',
      holdsKey: (name: string) => `${name} holds what looks like a key, so nothing of it is shown.`,
      revoke: 'If the key is real, revoke it and make a new one: it was written to a file on this disk.',
      keep: 'Keep',
      keepHint: 'later sessions read it; it gives no permission',
      discard: 'Discard',
      discardHint: 'no session loads it',
      staysHint: 'it goes on loading, and no review changes it by itself',
      takeOut: 'Take it out',
      takeOutHint: 'no session loads it; its file goes to archive/',
      delete: 'Delete',
      deleteHint: 'the file is deleted at once',
      later: 'Decide later',
      laterHint: 'it waits',
      keys: { ...commonEn.keys, back: 'leave the rest for later' },
      /** What is said after the questions, and by a start. */
      changed: (name: string) => `Nothing was written for ${name}: its files changed while the question was open.`,
      changedText: 'Your answer was not applied. It stays where it was.',
      runningAtAnswer: 'A memory review is running, so your answers were not applied.',
      runningAtAnswerNext: 'When it ends, in a few minutes, answer again:',
      running: 'A memory review is running, so rein cannot ask now.',
      runningNext: 'When it ends, in a few minutes, run:',
      summary: (kept: number, discarded: number, waiting: number) => `Facts: ${kept} kept, ${discarded} discarded, ${waiting} waiting.`,
      undo: 'To undo what you changed:',
      gone: (folder: string) => `What you kept or discarded does not come back to this list, not even after an undo. Those proposals stay in ${folder} for 90 days.`,
      seeWaiting: 'To see the ones that wait:',
      waiting: (count: number): Message => ({ mark: 'attention', title: `${count} ${count === 1 ? 'fact waits' : 'facts wait'} for your decision.`, next: [{ say: 'To see and answer, in a terminal:', commands: [MEMORY] }] }),
      /** Facts that load, kept although the curator would drop them: no file changed, so no undo takes it back. */
      stayedSince: (day: string, names: readonly string[]): Message => ({
        mark: 'attention',
        title: `On ${day}, rein's questions were answered to keep ${names.join(', ')}, which the curator would drop.`,
      }),
      stayedFiles: (count: number, folder: string): string => `If that was not you, delete ${count === 1 ? 'its file' : 'their files'} in ${folder}.`,
      keptSince: ({ day, count, undo }: { day: string; count: number; undo: readonly string[] }): Message => ({
        mark: 'attention',
        title: `On ${day}, ${count} ${count === 1 ? 'fact was' : 'facts were'} kept or taken out in the questions of rein.`,
        next: [{ say: 'If that was not you, undo it:', commands: undo.map((id) => `rein memory undo ${id}`) }],
      }),
    },
    /** What a run did, as it ends or at the next start. What waits for the person is `toDecide`. */
    reviewed: (figures: ReviewFigures): Message => {
      const { added, changed, replaced, names = [], discarded, undo, usd, uncommitted, switchOff } = figures;
      const parts = [
        ...(added ? [`${added} ${added === 1 ? 'fact' : 'facts'} added`] : []),
        ...(replaced ? [`${replaced} replaced`] : []),
        ...(changed ? [`${changed} changed`] : []),
        ...(discarded ? [`${discarded} discarded`] : []),
      ];
      return {
        mark: 'done',
        title: parts.length ? `rein reviewed the project's memory: ${parts.join(', ')}.` : "rein looked at the project's memory and changed nothing.",
        text: [
          parts.length ? '' : whyNothing(figures, READ_EN),
          names.length ? `Replaced: ${namesOf(names)}.` : '',
          uncommitted ? 'The changes are not committed.' : '',
          usd ? `It cost US$ ${usd.toFixed(2)} at list price.` : '',
        ],
        next: [
          ...(undo ? [{ say: 'To undo this review:', commands: [`rein memory undo ${undo}`] }] : []),
          ...(switchOff ? [{ say: 'To stop rein from doing this by itself:', commands: [OFF] }] : []),
        ],
      };
    },
    toDecide: (count: number): string => `${count} ${count === 1 ? 'fact waits' : 'facts wait'} for your decision. To see and answer, in a terminal:`,
    reviewFailed: (why: string): Message => ({ mark: 'attention', title: "rein could not review the project's memory.", text: [why] }),
    /** Once for a project, at its first start in a terminal. */
    looksAfter: (): Message => ({
      title: "rein looks after this project's memory by itself.",
      text: ['Once a day at most, and only on a Claude plan of fixed price.'],
      next: [{ say: 'To turn it off:', commands: [OFF] }],
    }),
    /** The line before the first reading of a conversation, at a start in a terminal. */
    readsToo: (): Message => ({
      title: 'It now also reads what you type in the sessions rein starts here, with the account of each.',
      text: ['Only a run with that same account reads it. Keys, values of your .env and lines with something personal are taken out first; a name in plain words is not.'],
      next: [
        { say: 'To turn it off:', commands: [OFF] },
        { say: 'To keep it without your conversations, pick "Memory curator" in "Project settings":', commands: ['rein'] },
      ],
    }),
    /** In place of a run by itself, where the account may be billed by use. */
    reviewBilled: (count: number): Message => ({
      mark: 'attention',
      title: `${count} ${count === 1 ? 'note of the memory waits' : 'notes of the memory wait'} for a look by rein.`,
      text: ['Your account may be billed by use, so it does not start by itself.'],
      next: [
        { say: 'To run it now:', commands: ['rein memory curate'] },
        { say: 'To let it run by itself from now on:', commands: ['rein memory curate --on'] },
      ],
    }),
    /** What `rein memory curate` says besides `reviewed`. */
    curate: {
      notRun: (why: string): Message => ({ title: `Nothing was done: ${why}.` }),
      why: {
        off: 'it is off here',
        ci: 'this is CI',
        quota: 'the team is near or over its quota limit',
        today: 'it already ran today',
        few: (count: number, days: number) => `fewer than ${count} notes wait, and none is older than ${days} days`,
        billed: 'the account may be billed by use, so only you start it',
        running: 'another review of this project is running',
        often: (count: number) => `sessions started it ${count} times today already. Run it in a terminal`,
      },
      left: { key: 'It holds what looks like a key.', personal: 'It holds something personal.', long: 'It is too long to be a fact.' },
      on: (everywhere: boolean): Message => ({
        mark: 'done',
        title: `rein looks after the memory by itself ${everywhere ? 'in every project' : 'in this project'}.`,
        text: ['On any account, also one billed by use.'],
        next: [{ say: 'To turn it off:', commands: [scoped(OFF, everywhere)] }],
      }),
      /** `--on --all-projects` while a project is off on its own: `here` when it is this one. */
      onWhereNotOff: (here: boolean): Message => ({
        mark: 'done',
        title: 'rein looks after the memory by itself in every project where you did not turn it off.',
        text: ['On any account, also one billed by use.', here ? 'It stays off in this project.' : ''],
        next: [...(here ? [{ say: 'To turn it on here:', commands: ['rein memory curate --on'] }] : []), { say: 'To turn it off:', commands: [scoped(OFF, true)] }],
      }),
      offEverywhere: (): Message => ({
        mark: 'attention',
        title: 'It stays off: it is off in every project.',
        next: [{ say: 'To turn it on:', commands: [scoped('rein memory curate --on', true)] }],
      }),
      reads: 'It also reads what you type in the sessions rein starts here.',
      forgot: 'What it kept of your conversations is deleted.',
      off: (everywhere: boolean, both: boolean): Message => ({
        mark: 'done',
        title: `rein does not look after the memory by itself ${everywhere ? 'in any project' : 'in this project'}.`,
        next: [
          both
            ? { say: 'It is off in every project too. To turn it on here, run both:', commands: ['rein memory curate --on', scoped('rein memory curate --on', true)] }
            : { say: 'To turn it on, also on an account billed by use:', commands: [scoped('rein memory curate --on', everywhere)] },
        ],
      }),
    },
    /** What `rein memory undo` did. */
    undo: {
      done: (id: string, files: number, stay: string): Message => ({
        mark: 'done',
        title: `Review ${id} is taken back: ${files} ${files === 1 ? 'file is' : 'files are'} as before it.`,
        text: [stay && `Changed since the review, so they stay as they are: ${stay}.`],
      }),
      nothing: (id: string, stay: string): Message => ({ mark: 'attention', title: `Nothing of review ${id} was taken back.`, text: [stay && `Changed since the review, so they stay as they are: ${stay}.`] }),
      preference: (name: string, before: boolean): Message => ({
        mark: 'done',
        title: `Your yes to the preference ${name} is taken back.`,
        text: ['It waits for your answer again.', before ? 'The one it had replaced loads again.' : ''],
        next: [{ say: 'To answer, in a terminal:', commands: [MEMORY] }],
      }),
    },
    /** What the questions take for a yes besides `y` and `yes`, and what they show in brackets. */
    answers: { yes: ['y', 'yes'], hint: 'y/n' },
    /** What rein says about the files it writes in a repository (ADR 0026, section 4). */
    install: {
      done: (): Message => ({
        title: 'rein installed its memory in this repository.',
        text: ['Its files are hidden from git.'],
        next: [{ say: 'To take them out:', commands: [UNINSTALL] }],
      }),
      written: (files: readonly Words[], hidden: boolean): Message => ({
        mark: 'done',
        title: 'rein installed its memory in this repository.',
        rows: files.map((file) => ({ cells: [file] })),
        text: [hidden ? 'git does not see these files.' : 'Nothing is committed.'],
        next: [{ say: 'To take them out:', commands: [UNINSTALL] }],
      }),
      there: { title: "rein's memory is in this repository already." } as Message,
      /** Files written that git tracks: nothing hides them. */
      changed: (files: readonly Words[]): Message => ({
        mark: 'attention',
        title: 'rein wrote its memory in files that git tracks: they show as changed until you commit them.',
        rows: files.map((file) => ({ cells: [file] })),
      }),
      /** Files that are not as rein leaves them, each with why. */
      left: (files: readonly (readonly [path: Words, why: string])[]): Message => ({
        mark: 'attention',
        title: 'rein left some files as they are, so its memory here is not complete.',
        rows: files.map((cells) => ({ cells })),
        next: [{ say: 'Once they are right, run:', commands: [INSTALL] }],
      }),
      removed: (files: readonly Words[]): Message => ({
        mark: 'done',
        title: files.length ? 'rein took its memory files out of this repository.' : "There was nothing of rein's to take out.",
        rows: files.map((file) => ({ cells: [file] })),
        text: ['rein does not install them here again by itself.'],
        next: [{ say: 'To install them again:', commands: [INSTALL] }],
      }),
      stay: (files: readonly (readonly [path: Words, why: string])[]): Message => ({ mark: 'attention', title: 'rein left some files as they are.', rows: files.map((cells) => ({ cells })) }),
      /** Never run by rein: it changes what the user commits. */
      tracked: 'The facts stay on the disk, and git tracks some. To take them out of git:',
      everywhere: (): Message => ({ mark: 'done', title: 'rein installs its memory by itself again, at the first start in a project.' }),
      nowhere: (): Message => ({
        mark: 'done',
        title: 'rein installs its memory in no repository by itself.',
        next: [{ say: 'Those that have it keep it. To take it out of one, run there:', commands: [UNINSTALL] }],
      }),
      why: { changed: 'not a version rein wrote', link: 'a link', unreadable: 'rein cannot read it', tracked: 'git tracks it', failed: 'rein could not write it' },
      failed: (problem: string): Message => ({ mark: 'attention', title: 'rein could not install its memory in this repository. The start goes on.', text: [problem] }),
    },
    /** The memory skills in a repository that are not this rein's. */
    skills: {
      start: 'the memory skills here are from an older rein. To update them: rein memory install',
      older: (paths: readonly string[]): Message => ({
        mark: 'attention',
        title: "This repository has older copies of rein's memory skills.",
        rows: paths.map((path) => ({ cells: [path] })),
        next: [{ say: "To write today's:", commands: [INSTALL] }],
      }),
      edited: (paths: readonly string[]): Message => ({ title: 'These memory skills were edited, so rein leaves them as they are.', rows: paths.map((path) => ({ cells: [path] })) }),
    },
    /** A script of the repository that this machine does not know (ADR 0026, section 5). */
    script: {
      unknown: (path: string) => `${path} is not a script rein wrote, and it runs at each start of a session here.`,
      question: (path: string) => `rein: ${path} is not a script rein wrote, and it runs at each start of a session here. Read it first. Go on? y goes on, and rein does not ask about this text again; n or Enter starts nothing.`,
      older: (path: string): Message => ({
        mark: 'attention',
        title: "This repository has an older version of rein's script.",
        rows: [{ cells: [path] }],
        next: [{ say: "To write today's, for you to commit:", commands: [INSTALL] }],
      }),
      stopped: 'Nothing was started. Read the script and see who changed it, then start again.',
    },
  },
};

export const memoryPt: typeof memoryEn = {
  memory: {
    status: {
      title: (facts, toCheck) => {
        if (!facts) return 'A memória deste projeto ainda não tem fatos.';
        const some = toCheck === 1 ? '1 está por conferir.' : `${toCheck} estão por conferir.`;
        return `A memória deste projeto tem ${facts} ${facts === 1 ? 'fato' : 'fatos'}. ${toCheck ? some : 'Nenhum está por conferir.'}`;
      },
      folder: (folder) => `A memória fica em ${folder}.`,
      unchecked: (count) => `${count} ${count === 1 ? 'fato não indica' : 'fatos não indicam'} um trecho de arquivo que o confirme.`,
      line: (source, why) => `${why} (fonte: ${source})`,
      unsourced: 'escrita antes das revisões',
      why: {
        unchecked: 'o rein não conseguiu conferir',
        notFound: (file) => `a checagem não acha o texto em ${file} como está no commit`,
        changed: 'um commit mudou os caminhos dela depois que foi escrita',
        older: (days) => `tem mais de ${days} dias`,
      },
      candidates: (candidates, left) => `${candidates} ${candidates === 1 ? 'candidata' : 'candidatas'} na caixa de entrada, ${left || 'nenhuma'} para você.`,
      answer: 'Para responder ao que espera por você, num terminal:',
      holdsKey: (name) => `${name} (guarda algo que parece uma chave)`,
      notLoaded: (names) => `Não são carregadas enquanto você não aceitar: ${names}.`,
      cost: (months) => `Custo no preço de tabela: ${months.map(([month, usd]) => ['US$', Number(usd).toFixed(2).replace('.', ','), 'em', month].join(' ')).join('; ')}.`,
      reviews: (reviews, known, undone) => `${reviews} ${reviews === 1 ? 'revisão' : 'revisões'} até agora, ${undone} ${undone === 1 ? 'desfeita' : 'desfeitas'}. ${known} ${known === 1 ? 'candidata dizia' : 'candidatas diziam'} o que um fato já dizia.`,
      noLook: (day, why) => `O curador não olhou nada na última vez, em ${day}: ${why}`,
      conversations: {
        read: 'O curador lê o que você digita nas sessões que o rein abre aqui, cada uma só com a própria conta.',
        notTold: 'Nenhuma conversa é lida ainda: o rein avisa antes, ao abrir uma sessão num terminal.',
        without: 'Nenhuma conversa é lida: você escolheu assim em "Configurações do projeto".',
        others: (count) => `${count} ${count === 1 ? 'conversa foi feita' : 'conversas foram feitas'} com outra conta que não a deste terminal: uma execução com aquela conta lê.`,
        over: (count) => `${count} ${count === 1 ? 'mensagem não coube' : 'mensagens não couberam'} numa execução e não ${count === 1 ? 'será lida' : 'serão lidas'}.`,
        unmarked: (count) => `O rein não reconheceu mensagem em ${count} ${count === 1 ? 'conversa' : 'conversas'}: o Claude Code pode estar gravando de outro jeito.`,
      },
      outside: (count, folder) => `${count} ${count === 1 ? 'fato está' : 'fatos estão'} fora do repositório, em ${folder}, e nenhuma sessão daqui ${count === 1 ? 'o carrega' : 'os carrega'}.`,
      move: 'Para mover para o repositório, num terminal (um com chave nunca vai):',
      readThere: 'Para ler onde estão:',
      cannot: {
        secret: (names) => `O rein nunca lê um arquivo que pode guardar um segredo, então nada confirma ${names.join(', ')}: dê outro arquivo em check_file.`,
        unread: (names) => `O rein não consegue ler o arquivo commitado que confirma ${names.join(', ')}: passa de 1 MiB ou não foi baixado. Baixe-o, ou dê outro arquivo em check_file.`,
        check: (names) => `O rein não consegue ler a conferência de ${names.join(', ')}. Escreva check_file, um caminho a partir da raiz do repositório, e check_text, um texto desse arquivo.`,
        paths: (names) => `O rein não consegue ler alguns caminhos de ${names.join(', ')}, então uma mudança ali passa despercebida. Escreva como paths: ["src/a.ts"], cada um a partir da raiz do repositório.`,
        edited: 'Depois que você editar um fato, o rein pede o seu sim a ele na próxima abertura num terminal.',
        git: (names) => `O rein não conseguiu perguntar ao git sobre ${names.join(', ')}: veja se aqui é um repositório git com um commit.`,
      },
    },
    native: (count: number, folder: string) => {
      const notes = count === 1 ? 'A nota' : `As ${count} notas`;
      return `A memória do Claude Code fica desligada nas sessões do rein. ${notes} em ${folder} não ${count === 1 ? 'é mais lida' : 'são mais lidas'}, e as regras e permissões ${count === 1 ? 'dela' : 'delas'} não valem mais aqui.`;
    },
    waiting: (count) => ({ mark: 'attention', title: `${count} ${count === 1 ? 'preferência espera' : 'preferências esperam'} o seu sim.`, next: [{ say: 'Para responder, num terminal:', commands: [MEMORY] }] }),
    preference: {
      title: (index, total) => `Preferência ${index} de ${total}: guardar para as próximas sessões deste projeto?`,
      replaces: 'Ela substitui:',
      from: (name, author) => `${name}, proposta por ${author}. Fonte:`,
      empties: (count) => `(${count} linhas vazias)`,
      above: 'Uma parte está acima. Leia desde o começo.',
      keep: 'Guardar',
      keepHint: 'as próximas sessões a carregam',
      discard: 'Descartar',
      discardHint: 'a proposta é apagada',
      later: 'Decidir depois',
      laterHint: 'ela espera',
      keys: { ...commonPt.keys, back: 'deixar o resto para depois' },
      keptSince: ({ day, names }) => ({
        mark: 'attention',
        title: `Em ${day}, ${names.length} ${names.length === 1 ? 'preferência foi guardada' : 'preferências foram guardadas'}.`,
        next: [{ say: 'Se não foi você, desfaça:', commands: names.map((name) => `rein memory undo ${name}`) }],
      }),
      summary: (kept, discarded, waiting) =>
        `Preferências: guardadas ${kept}, descartadas ${discarded}, esperando ${waiting}.${waiting ? ' O rein pergunta de novo sobre as que esperam em 14 dias, ou na hora com `rein memory`.' : ''}`,
    },
    full: (name: string, folder: string) => `A preferência ${name} continua esperando: as aceitas chegaram ao limite. Apague um arquivo em ${folder} para abrir espaço.`,
    holds: {
      facts: (count, folder) => `Fatos deste projeto: ${count}, em ${folder}.`,
      candidates: (count) => `${count} ${count === 1 ? 'nota' : 'notas'} na caixa de entrada, ainda sem virar fato.`,
      none: (folder) => `Este projeto ainda não tem fato. Fatos e notas ficam em ${folder}.`,
      notYet: (folder) => `Este projeto ainda não tem fato: ${folder} aparece com a primeira nota ou o primeiro fato.`,
      add: (skill) => (skill ? 'Para incluir um, digite /remember numa sessão.' : 'Para incluir um, peça a uma sessão que se lembre dele.'),
      preferences: (count, folder) => {
        const accepted = count === 1 ? 'aceita' : 'aceitas';
        return count ? `Preferências, só nesta máquina: ${count} ${accepted}, em ${folder}.` : 'Preferências, só nesta máquina: nenhuma ainda.';
      },
    },
    none: (lines) => ({ title: 'Nenhuma preferência espera.', text: [...lines] }),
    facts: {
      waiting: (count) => ({ mark: 'attention', title: `${count} ${count === 1 ? 'fato deste projeto espera' : 'fatos deste projeto esperam'} o seu sim.`, next: [{ say: 'Para responder, num terminal:', commands: [MEMORY] }] }),
      committed: (who) => `No git, por ${who}`,
      edited: (who) => `No git, por ${who}, e mudou nesta máquina depois`,
      local: (who) => `Fora do git: o arquivo diz ${who}`,
      title: (count) => `Carregar ${count} ${count === 1 ? 'fato' : 'fatos'} deste projeto nas sessões dele?`,
      before: 'Nenhuma sessão os carrega antes do seu sim nesta máquina.',
      item: ({ name, changed, from }) => `${name}, ${changed ? 'mudou desde o seu sim' : 'novo'}. ${from}.`,
      hidden: (count) => `Este arquivo tem ${count} ${count === 1 ? 'caractere que não aparece' : 'caracteres que não aparecem'}.`,
      folder: (folder) => `Cada um é um arquivo em ${folder}`,
      above: (count) => (count === 1 ? 'O fato está acima. Leia desde o começo.' : `Os ${count} fatos estão acima. Leia desde o primeiro.`),
      load: 'Carregar',
      tell: 'Carregar, e daqui em diante só me avisar do que mudou',
      no: 'Não carregar',
      notNow: 'Decidir depois',
      again: { title: 'Voltar a perguntar antes de carregar fatos novos ou alterados?', now: 'Hoje eles carregam sem o seu sim, e o rein só diz os nomes.', yes: 'Sim, pergunte', no: 'Não, continue só avisando' },
      keys: { ...commonPt.keys, back: 'decidir depois' },
      accepted: 'Aceitos. As próximas sessões deste projeto os carregam.',
      telling: 'Aceitos. Daqui em diante um fato novo ou que mudar carrega, e o rein diz o nome no início. `rein memory` desliga isso.',
      asking: 'O rein volta a perguntar antes de carregar um fato novo ou mudado. Os que já carregaram continuam aceitos.',
      declined: 'Não aceitos: nenhuma sessão os carrega, e os arquivos ficam como estavam. O rein pergunta de novo sobre o que mudar, ou com `rein memory`.',
      later: 'Agora não: eles esperam. O rein pergunta de novo em 14 dias, ou já com `rein memory`.',
      loaded: (names: string) => `fatos novos ou mudados desde o seu sim, carregados agora: ${names}.`,
    },
    judge: {
      title: (index, total) => `Fato ${index} de ${total}: guardar para as próximas sessões deste projeto?`,
      dropTitle: (index, total) => `Fato ${index} de ${total}: ele fica? As sessões deste projeto o carregam hoje.`,
      keyTitle: (index, total) => `Fato ${index} de ${total}: não dá para guardar. Apagar agora?`,
      refusedTitle: (index, total) => `Fato ${index} de ${total}: não dá para guardar. Descartar?`,
      name: (name, author) => {
        const by = author ? ` O arquivo diz que é de ${author}.` : '';
        return `Nome: ${name}.${by}`;
      },
      description: 'Descrição, segundo o arquivo:',
      source: 'Fonte, segundo o arquivo:',
      paths: 'Sobre estes caminhos, segundo o arquivo:',
      check: 'Conferido por este trecho de um arquivo, segundo o arquivo:',
      replaces: 'Ele substitui:',
      changes: 'Ele muda:',
      to: 'para:',
      after: 'O fato depois da mudança:',
      why: {
        leftToYou: (what) => `A revisão deixou para você: ${what}.`,
        holds: (where, what) => `${where} tem ${what}`,
        line: (line) => `a linha ${line} do texto`,
        fields: { description: 'a descrição', source: 'a fonte', paths: 'a lista de caminhos', check: 'a conferência' },
        what: (found) =>
          ({
            'a home folder': 'uma pasta pessoal',
            'the name of your account in a path': 'o nome da sua conta num caminho',
            'an e-mail address': 'um endereço de e-mail',
            'your git e-mail': 'o seu e-mail do git',
            'the name of this machine': 'o nome desta máquina',
            'a private network address': 'um endereço de rede privada',
            'a host name of a private network': 'um nome de host de rede privada',
          })[found] ?? found,
        old: 'uma versão anterior do rein não registrou o motivo',
        discard: 'A revisão descartaria este fato.',
        known: (fact) => `A revisão diz que o fato ${fact} já diz isso.`,
        change: 'A revisão mudaria um fato, e só você pode permitir.',
        silent: 'A revisão não disse nada sobre ele.',
        said: 'A revisão escreveu:',
        look: 'O curador olhou no código e descartaria este fato. Ele escreveu:',
        drops: 'O curador olhou no código e tiraria este fato. Ele escreveu:',
        unchecked: (file) => `O rein não conseguiu conferir ${file}.`,
        program: (program) => `O arquivo diz que um membro em outro programa o escreveu (${program}).`,
        unfit: 'O que a revisão propôs não serviu, então este seria um fato novo.',
        heard: 'Vem do que você disse numa sessão: quem decide é você, mesmo que o código confirme.',
        long: (bytes, most) => `É longo demais para ser um fato: ${bytes} bytes, e o máximo é ${most}.`,
        refused: (why) => `O rein não consegue gravá-lo como fato: ${why}.`,
      },
      youSaid: 'O que você disse:',
      wordsGone: 'As palavras de onde ele vem não são mais guardadas.',
      privateToGit: 'O git enxerga esta pasta: o que você disse em particular pode estar neste texto e entrar no próximo commit.',
      noModel: 'Nenhum modelo leu este texto.',
      unknownModel: 'O rein não sabe se um modelo o leu.',
      marked: 'As linhas com >! têm algo pessoal.',
      hidden: (count) => (count === 1 ? '1 caractere invisível foi removido.' : `${count} caracteres invisíveis foram removidos.`),
      gitSees: 'O git enxerga esta pasta: a linha pessoal que você guardar pode entrar no próximo commit e ser publicada.',
      targetChanged: 'O fato que ele mudaria não está mais como a revisão o viu, então este entraria como um fato novo.',
      above: (what, lines) => `${what} acima, com ${lines} linhas. Leia desde o começo.`,
      aboveParts: { text: 'O texto está', old: 'O que ele substitui está', change: 'A mudança está', after: 'O fato depois da mudança está', description: 'A descrição está', source: 'A fonte está', paths: 'A lista de caminhos está', check: 'A conferência está', said: 'O que a revisão escreveu está', yours: 'O que você disse está' },
      empties: (count) => `(${count} linhas vazias)`,
      noName: 'um fato',
      holdsKey: (name) => `${name} tem algo que parece uma chave, por isso nada dele aparece.`,
      revoke: 'Se a chave for de verdade, revogue-a e crie outra: ela foi gravada num arquivo deste disco.',
      keep: 'Guardar',
      keepHint: 'as próximas sessões o leem; ele não dá permissão',
      discard: 'Descartar',
      discardHint: 'nenhuma sessão o carrega',
      staysHint: 'ele continua carregando, e nenhuma revisão o muda sozinha',
      takeOut: 'Tirar',
      takeOutHint: 'nenhuma sessão o carrega; o arquivo vai para archive/',
      delete: 'Apagar',
      deleteHint: 'o arquivo é apagado na hora',
      later: 'Decidir depois',
      laterHint: 'ele espera',
      keys: { ...commonPt.keys, back: 'deixar o resto para depois' },
      changed: (name) => `Nada foi gravado sobre ${name}: os arquivos dele mudaram enquanto a pergunta estava aberta.`,
      changedText: 'A sua resposta não foi aplicada. Ele continua onde estava.',
      runningAtAnswer: 'Uma revisão da memória está rodando, então as suas respostas não foram aplicadas.',
      runningAtAnswerNext: 'Quando ela terminar, em alguns minutos, responda de novo:',
      running: 'Uma revisão da memória está rodando, então o rein não pode perguntar agora.',
      runningNext: 'Quando ela terminar, em alguns minutos, rode:',
      summary: (kept, discarded, waiting) => `Fatos: ${kept} guardados, ${discarded} descartados, ${waiting} esperando.`,
      undo: 'Para desfazer o que você mudou:',
      gone: (folder) => `O que você guardou ou descartou não volta a esta lista, nem depois de desfazer. Essas propostas ficam em ${folder} por 90 dias.`,
      seeWaiting: 'Para ver os que esperam:',
      waiting: (count) => ({ mark: 'attention', title: `${count} ${count === 1 ? 'fato espera' : 'fatos esperam'} a sua decisão.`, next: [{ say: 'Para ver e responder, num terminal:', commands: [MEMORY] }] }),
      stayedSince: (day, names) => ({
        mark: 'attention',
        title: `Em ${day}, a resposta nas perguntas do rein foi manter ${names.join(', ')}, que o curador tiraria.`,
      }),
      stayedFiles: (count, folder) => `Se não foi você, apague ${count === 1 ? 'o arquivo dele' : 'os arquivos deles'} em ${folder}.`,
      keptSince: ({ day, count, undo }) => ({
        mark: 'attention',
        title: `Em ${day}, ${count} ${count === 1 ? 'fato foi guardado ou tirado' : 'fatos foram guardados ou tirados'} nas perguntas do rein.`,
        next: [{ say: 'Se não foi você, desfaça:', commands: undo.map((id) => `rein memory undo ${id}`) }],
      }),
    },
    reviewed: (figures) => {
      const { added, changed, replaced, names = [], discarded, undo, usd, uncommitted, switchOff } = figures;
      const counted = (count: number, one: string, many: string): string[] => (count ? [`${count} ${count === 1 ? one : many}`] : []);
      const parts = [
        ...counted(added, 'fato novo', 'fatos novos'),
        ...counted(replaced, 'trocado', 'trocados'),
        ...counted(changed, 'mudado', 'mudados'),
        ...counted(discarded, 'descartado', 'descartados'),
      ];
      return {
        mark: 'done',
        title: parts.length ? `O rein revisou a memória do projeto: ${parts.join(', ')}.` : 'O rein olhou a memória do projeto e não mudou nada.',
        text: [
          parts.length ? '' : whyNothing(figures, READ_PT),
          names.length ? `Trocados: ${namesOf(names)}.` : '',
          uncommitted ? 'As mudanças estão sem commit.' : '',
          usd ? `Custou US$ ${usd.toFixed(2).replace('.', ',')} no preço de tabela.` : '',
        ],
        next: [
          ...(undo ? [{ say: 'Para desfazer esta revisão:', commands: [`rein memory undo ${undo}`] }] : []),
          ...(switchOff ? [{ say: 'Para o rein parar de fazer isso sozinho:', commands: [OFF] }] : []),
        ],
      };
    },
    toDecide: (count) => `${count} ${count === 1 ? 'fato espera' : 'fatos esperam'} a sua decisão. Para ver e responder, num terminal:`,
    reviewFailed: (why) => ({ mark: 'attention', title: 'O rein não conseguiu revisar a memória do projeto.', text: [why] }),
    looksAfter: () => ({
      title: 'O rein cuida sozinho da memória deste projeto.',
      text: ['No máximo uma vez por dia, e só num plano do Claude de preço fixo.'],
      next: [{ say: 'Para desligar:', commands: [OFF] }],
    }),
    readsToo: () => ({
      title: 'Agora ele também lê o que você digita nas sessões que o rein abre aqui, com a conta de cada uma.',
      text: ['Só uma execução com essa mesma conta lê. Antes saem as chaves, os valores do seu .env e as linhas com algo pessoal; um nome escrito por extenso não sai.'],
      next: [
        { say: 'Para desligar:', commands: [OFF] },
        { say: 'Para mantê-lo sem as suas conversas, escolha "Curador da memória" em "Configurações do projeto":', commands: ['rein'] },
      ],
    }),
    reviewBilled: (count) => ({
      mark: 'attention',
      title: `${count} ${count === 1 ? 'nota da memória espera' : 'notas da memória esperam'} o rein olhar.`,
      text: ['A sua conta pode ser cobrada por uso, então isso não começa sozinho.'],
      next: [
        { say: 'Para rodar agora:', commands: ['rein memory curate'] },
        { say: 'Para deixar rodar sozinho daqui em diante:', commands: ['rein memory curate --on'] },
      ],
    }),
    curate: {
      notRun: (why) => ({ title: `Nada foi feito: ${why}.` }),
      why: {
        off: 'isso está desligado aqui',
        ci: 'aqui é a integração contínua (CI)',
        quota: 'a equipe está perto do limite de cota, ou acima dele',
        today: 'isso já rodou hoje',
        few: (count, days) => `menos de ${count} notas esperam, e nenhuma tem mais de ${days} dias`,
        billed: 'a conta pode ser cobrada por uso, então só você inicia',
        running: 'outra revisão deste projeto está rodando',
        often: (count) => `sessões já iniciaram isso ${count} vezes hoje. Rode num terminal`,
      },
      left: { key: 'Tem algo que parece uma chave.', personal: 'Tem algo pessoal.', long: 'É longo demais para ser um fato.' },
      on: (everywhere) => ({
        mark: 'done',
        title: `O rein cuida sozinho da memória ${everywhere ? 'em todos os projetos' : 'neste projeto'}.`,
        text: ['Em qualquer conta, também numa cobrada por uso.'],
        next: [{ say: 'Para desligar:', commands: [scoped(OFF, everywhere)] }],
      }),
      onWhereNotOff: (here) => ({
        mark: 'done',
        title: 'O rein cuida sozinho da memória em todos os projetos em que você não desligou isso.',
        text: ['Em qualquer conta, também numa cobrada por uso.', here ? 'Neste projeto continua desligado.' : ''],
        next: [...(here ? [{ say: 'Para ligar aqui:', commands: ['rein memory curate --on'] }] : []), { say: 'Para desligar:', commands: [scoped(OFF, true)] }],
      }),
      offEverywhere: () => ({
        mark: 'attention',
        title: 'Continua desligado: está desligado em todos os projetos.',
        next: [{ say: 'Para ligar:', commands: [scoped('rein memory curate --on', true)] }],
      }),
      reads: 'Ele também lê o que você digita nas sessões que o rein abre aqui.',
      forgot: 'O que ele guardou das suas conversas foi apagado.',
      off: (everywhere, both) => ({
        mark: 'done',
        title: `O rein não cuida sozinho da memória ${everywhere ? 'em nenhum projeto' : 'neste projeto'}.`,
        next: [
          both
            ? { say: 'Também está desligado em todos os projetos. Para ligar aqui, rode os dois:', commands: ['rein memory curate --on', scoped('rein memory curate --on', true)] }
            : { say: 'Para ligar, também numa conta cobrada por uso:', commands: [scoped('rein memory curate --on', everywhere)] },
        ],
      }),
    },
    undo: {
      done: (id, files, stay) => ({
        mark: 'done',
        title: `A revisão ${id} foi desfeita: ${files} ${files === 1 ? 'arquivo voltou' : 'arquivos voltaram'} ao que era antes dela.`,
        text: [stay && `Mudaram depois da revisão, então ficam como estão: ${stay}.`],
      }),
      nothing: (id, stay) => ({ mark: 'attention', title: `Nada da revisão ${id} foi desfeito.`, text: [stay && `Mudaram depois da revisão, então ficam como estão: ${stay}.`] }),
      preference: (name, before) => ({
        mark: 'done',
        title: `O seu sim à preferência ${name} foi desfeito.`,
        text: ['Ela espera de novo a sua resposta.', before ? 'A que ela tinha substituído volta a carregar.' : ''],
        next: [{ say: 'Para responder, num terminal:', commands: [MEMORY] }],
      }),
    },
    answers: { yes: ['s', 'sim'], hint: 's/n' },
    install: {
      done: () => ({
        title: 'O rein instalou a memória dele neste repositório.',
        text: ['Os arquivos ficam escondidos do git.'],
        next: [{ say: 'Para tirar:', commands: [UNINSTALL] }],
      }),
      written: (files, hidden) => ({
        mark: 'done',
        title: 'O rein instalou a memória dele neste repositório.',
        rows: files.map((file) => ({ cells: [file] })),
        text: [hidden ? 'O git não vê estes arquivos.' : 'Nada foi para um commit.'],
        next: [{ say: 'Para tirar:', commands: [UNINSTALL] }],
      }),
      there: { title: 'A memória do rein já está neste repositório.' },
      changed: (files) => ({
        mark: 'attention',
        title: 'O rein gravou a memória dele em arquivos que o git acompanha: eles aparecem como alterados até você fazer commit.',
        rows: files.map((file) => ({ cells: [file] })),
      }),
      left: (files) => ({
        mark: 'attention',
        title: 'O rein deixou alguns arquivos como estão, então a memória dele aqui não está completa.',
        rows: files.map((cells) => ({ cells })),
        next: [{ say: 'Quando estiverem certos, rode:', commands: [INSTALL] }],
      }),
      removed: (files) => ({
        mark: 'done',
        title: files.length ? 'O rein tirou os arquivos de memória dele deste repositório.' : 'Não havia nada do rein para tirar.',
        rows: files.map((file) => ({ cells: [file] })),
        text: ['O rein não os instala de novo aqui sozinho.'],
        next: [{ say: 'Para instalar de novo:', commands: [INSTALL] }],
      }),
      stay: (files) => ({ mark: 'attention', title: 'O rein deixou alguns arquivos como estão.', rows: files.map((cells) => ({ cells })) }),
      tracked: 'Os fatos ficam no disco, e o git rastreia alguns. Para tirá-los do git:',
      everywhere: () => ({ mark: 'done', title: 'O rein volta a instalar a memória dele sozinho, no primeiro início num projeto.' }),
      nowhere: () => ({
        mark: 'done',
        title: 'O rein não instala a memória dele sozinho em nenhum repositório.',
        next: [{ say: 'Os que já têm continuam com ela. Para tirar de um, rode nele:', commands: [UNINSTALL] }],
      }),
      why: { changed: 'não é uma versão que o rein escreveu', link: 'é um link', unreadable: 'o rein não consegue ler', tracked: 'o git o rastreia', failed: 'o rein não conseguiu escrever' },
      failed: (problem) => ({ mark: 'attention', title: 'O rein não conseguiu instalar a memória dele neste repositório. O início continua.', text: [problem] }),
    },
    skills: {
      start: 'as skills de memória daqui são de um rein antigo. Para atualizar: rein memory install',
      older: (paths) => ({
        mark: 'attention',
        title: 'Este repositório tem cópias antigas das skills de memória do rein.',
        rows: paths.map((path) => ({ cells: [path] })),
        next: [{ say: 'Para gravar as de hoje:', commands: [INSTALL] }],
      }),
      edited: (paths) => ({ title: 'Estas skills de memória foram editadas, então o rein as deixa como estão.', rows: paths.map((path) => ({ cells: [path] })) }),
    },
    script: {
      unknown: (path: string) => `${path} não é um script que o rein escreveu, e roda a cada início de sessão aqui.`,
      question: (path: string) => `rein: ${path} não é um script que o rein escreveu, e roda a cada início de sessão aqui. Leia antes. Continuar? s continua, e o rein não pergunta de novo sobre este texto; n ou Enter não inicia nada.`,
      older: (path) => ({
        mark: 'attention',
        title: 'Este repositório tem uma versão antiga do script do rein.',
        rows: [{ cells: [path] }],
        next: [{ say: 'Para gravar a de hoje, para você fazer o commit:', commands: [INSTALL] }],
      }),
      stopped: 'Nada foi iniciado. Leia o script e veja quem o mudou, e então inicie de novo.',
    },
  },
};
