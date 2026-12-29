import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { messageLines, type Message } from '../../src/message.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import type { TeamPorts } from '../../src/team/ports.js';
import type { Holding, SweepEntry } from '../../src/team/sweep.js';
import { showSwept, swept } from '../../src/team/sweep-view.js';

/* What a sweep says (ADR 0032, spec output-texts screen 1). The git behind each entry is tested in `sweep.test.ts`. */

const RUN = 'shop-review-01';
const FOLDER = join(homedir(), 'shop', '.rein', 'worktrees', RUN);
/** The folder as a terminal shows it, with `\\` on Windows. */
const SHOWN = join('~', 'shop', '.rein', 'worktrees', RUN);

const entry = (member: string, holds: Holding | undefined, more: Partial<SweepEntry> = {}): SweepEntry => ({
  member,
  path: join(FOLDER, member),
  branch: `rein/${RUN}/${member}`,
  base: 'main',
  outcome: 'kept',
  leaving: true,
  ...(holds ? { holds, work: 'work' } : {}),
  ...more,
});

/** A stop with work in four folders, and two whose commit main has. */
const STOPPED = [
  entry('developer-01', { commits: 3 }, { take: 'main' }),
  entry('developer-02', { commits: 1, changed: 2 }, { take: 'main' }),
  entry('reviewer-01', { head: { at: 'base', commit: '1a2b3c4' } }),
  entry('tester-01', { head: { at: 'base', commit: '1a2b3c4' } }),
  entry('devops-01', { head: { at: 'branch', name: 'release-2', commit: '9f8e7d6' } }),
  entry('tech-writer-01', { head: { at: 'none', commit: '5c4d3e2' } }),
];

/** The messages of a result and of what the sweep kept, as `out.show` gets them. */
function shown(entries: SweepEntry[], lang: 'en' | 'pt-BR' = 'en', result: Message = { mark: 'done', title: 'Result.' }): Message[] {
  const messages: Message[] = [];
  showSwept({ out: { show: (message: Message) => messages.push(message) } } as unknown as TeamPorts, result, swept(entries, MENU_TEXTS[lang]));
  return messages;
}

const terminal = (messages: Message[]): string => messages.map((m) => messageLines(m, { width: 80, colour: false, unicode: true }).join('\n')).join('\n\n');
const piped = (messages: Message[]): string => messages.map((m) => messageLines(m, { width: undefined, colour: false, unicode: true }).join('\n')).join('\n\n');

describe('the end of a team with work that stays', () => {
  it.each([
    [
      'en',
      `Team ${RUN} is stopped: the lead and 6 members.`,
      { say: 'To resume this team, with its conversations:', commands: [`rein team resume ${RUN}`] },
      `✓ Team shop-review-01 is stopped: the lead and 6 members.

  All the work of reviewer-01 and tester-01 is already in main.

! 4 members have work that is not in main. None of it was deleted.

    developer-01    3 commits not in main
    developer-02    1 commit not in main, 2 changed files
    devops-01       commit 9f8e7d6, on branch release-2
    tech-writer-01  commit 5c4d3e2, on no branch

  Their folders are in ${SHOWN}

  To merge the commits into main, run this while on main (changed files stay in
  their folders):
    git merge rein/shop-review-01/developer-01
    git merge rein/shop-review-01/developer-02

  To keep the commit of tech-writer-01 even after its folder is removed:
    git branch keep-tech-writer-01 5c4d3e2

  To resume this team, with its conversations:
    rein team resume shop-review-01`,
    ],
    [
      'pt-BR',
      `A equipe ${RUN} foi encerrada: a líder e 6 membros.`,
      { say: 'Para retomar esta equipe, com as conversas:', commands: [`rein team resume ${RUN}`] },
      `✓ A equipe shop-review-01 foi encerrada: a líder e 6 membros.

  Todo o trabalho de reviewer-01 e tester-01 já está em main.

! 4 membros têm trabalho que não está em main. Nada disso foi apagado.

    developer-01    3 commits fora de main
    developer-02    1 commit fora de main, 2 arquivos alterados
    devops-01       commit 9f8e7d6, na branch release-2
    tech-writer-01  commit 5c4d3e2, em nenhuma branch

  As pastas deles ficam em ${SHOWN}

  Para fazer merge dos commits, rode estando em main (arquivos alterados ficam
  nas pastas):
    git merge rein/shop-review-01/developer-01
    git merge rein/shop-review-01/developer-02

  Para guardar o commit de tech-writer-01 mesmo que a pasta seja removida:
    git branch keep-tech-writer-01 5c4d3e2

  Para retomar esta equipe, com as conversas:
    rein team resume shop-review-01`,
    ],
  ] as const)('is the result, then one warning with a row for each member, in %s', (lang, title, resume, screen) => {
    const messages: Message[] = [];
    const ports = { out: { show: (message: Message) => messages.push(message) } } as unknown as TeamPorts;
    showSwept(ports, { mark: 'done', title }, swept(STOPPED, MENU_TEXTS[lang]), [resume]);
    expect(terminal(messages)).toBe(screen);
  });

  it('keeps every branch and whole folder in a pipe', () => {
    const [, warning] = shown(STOPPED);
    const text = piped([warning!]);
    for (const name of ['developer-01', 'developer-02', 'devops-01', 'tech-writer-01']) {
      // The columns are aligned, so the gap after a branch is as wide as the longest one needs.
      expect(text).toMatch(new RegExp(`rein/${RUN}/${name} +${RegExp.escape(join(FOLDER, name))}\n`));
    }
    expect(text).toContain(`Their folders are in ${FOLDER}`);
  });
});

describe('what a sweep says of a member', () => {
  it('says so when it could not check where the commit is, in the title and the row, and offers no command', () => {
    const [, warning] = shown([entry('developer-01', { head: { at: 'unknown', commit: '1a2b3c4' } })]);
    expect(warning!.title).toBe('1 member has work that is not in main, or that rein could not check. None of it was deleted.');
    expect(warning!.rows![0]!.cells).toEqual(['developer-01', 'commit 1a2b3c4, rein could not check if it is in main']);
    expect(warning!.next).toEqual([]);
  });

  it('keeps a member with a commit in main in the warning while its files or commits are not', () => {
    const [done, warning] = shown([entry('developer-01', { changed: 1, head: { at: 'base', commit: '1a2b3c4' } })]);
    expect(done!.text).toEqual([]);
    expect(warning!.rows![0]!.cells).toEqual(['developer-01', '1 changed file']);
  });

  it('gives the first command only, and the same for the others, when there are more than three', () => {
    const many = ['developer-01', 'developer-02', 'developer-03', 'developer-04'].map((name) => entry(name, { commits: 1 }, { take: 'main' }));
    const [, warning] = shown(many);
    expect(warning!.next).toEqual([{ say: 'To merge the commits into main, run this while on main, and the same for the others:', commands: [`git merge rein/${RUN}/developer-01`] }]);
  });

  it('never calls what it did not read work, and says why it left the folder as it is', () => {
    const [, warning] = shown([entry('developer-01', undefined, { away: true, note: 'nothing is mounted at /mnt' })]);
    expect(warning!.title).toBe('rein did not change the folder of 1 member.');
    expect(warning!.rows![0]!.cells).toEqual(['developer-01', 'nothing is mounted at /mnt']);
  });

  it('counts the folders it removed, names what it deleted, and says how to let a stuck member go on', () => {
    const [done, ...warnings] = shown([
      entry('developer-01', undefined, { outcome: 'removed' }),
      entry('developer-02', undefined, { outcome: 'removed' }),
      entry('developer-03', { commits: 2, changed: 1 }, { outcome: 'discarded' }),
      entry('developer-04', undefined, { outcome: 'busy', leaving: false, stuck: 42 }),
      entry('developer-05', { commits: 1 }, { leaving: false }),
    ]);
    expect(warnings).toEqual([]);
    expect(done!.rows!.map((row) => row.cells.join(' | '))).toEqual([
      'developer-03 | folder and branch deleted, with 2 commits not in main, 1 changed file',
      'developer-04 | its work is merged, but its process is stopped: a later rein team sweep resets it',
      'developer-05 | in progress: 1 commit not in main',
    ]);
    expect(done!.text).toEqual(['2 folders whose work is already in main were removed.']);
    expect(done!.next).toEqual([{ say: 'To let developer-04 go on:', commands: ['kill -CONT 42'] }]);
  });
});
