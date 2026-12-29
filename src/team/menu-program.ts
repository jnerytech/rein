/**
 * The program of a member in the team menu (ADR 0021, step 2c): asked only where the project already uses opencode
 * (ADR 0025), and with the rules of a team file. Nothing here accepts a provider: the start asks.
 */
import { note, text } from '../clack.js';
import type { MenuTexts } from '../menu-texts.js';
import { askStep, BACK, choose, type Step } from '../prompts.js';
import { programModelFault } from '../shared/agent-state.js';
import { EFFORT_NAME } from '../shared/hub-status.js';
import type { TeamDef } from './definition.js';

/** What was chosen for one session; `NONE` or absent stands for "default". */
export interface SessionChoice {
  /** Only a member's. `model` is then `provider/model`, and `effort` a variant of it. */
  program?: 'opencode';
  model?: string;
  effort?: string;
  autocompact?: string;
}

/** Where the questions read and write the choice of one member. */
export interface ChoiceOf {
  who: string;
  get(): SessionChoice;
  set(choice: SessionChoice): void;
}

/** The names of the members on another program. */
export const otherPrograms = (def: TeamDef): string[] => def.members.filter((member) => member.program !== undefined).map((member) => member.name);

/** Says why the worktrees stay on, for a team with a member that needs them; false when it has none. */
export function keepsWorktrees(t: MenuTexts, def: TeamDef): boolean {
  const names = otherPrograms(def);
  if (names.length > 0) note(t.team.worktreesNeeded(names.join(', ')), t.team.workplaceTitle);
  return names.length > 0;
}

/** Claude Code or opencode, for one member. Its model and effort mean something else in each, so a change clears them. */
export const programQuestion = (t: MenuTexts, { who, get, set }: ChoiceOf, worktrees: boolean): Step => async () => {
  const was = get().program ?? 'claude';
  const picked = await choose<'claude' | 'opencode'>(
    t,
    t.team.programFor(who),
    [
      { value: 'claude', label: 'Claude Code' },
      { value: 'opencode', label: 'opencode', hint: worktrees ? t.team.opencodeHint : t.team.opencodeNeedsWorktrees, disabled: !worktrees },
    ],
    was,
  );
  if (picked === BACK) return 'back';
  if (picked !== was) set(picked === 'opencode' ? { program: 'opencode' } : {});
  return 'next';
};

/** The model of a member on opencode, typed: a list of them would need a server of opencode. */
const modelQuestion = (t: MenuTexts, { who, get, set }: ChoiceOf): Step => async () => {
  const words = t.commandErrors;
  const typed = await askStep(
    text({
      message: t.team.opencodeModelFor(who),
      placeholder: t.team.opencodeModelForm,
      initialValue: get().model ?? '',
      validate: (input) => {
        const model = (input ?? '').trim();
        if (model === '') return t.team.opencodeModelMissing;
        const fault = programModelFault(model);
        return fault && words.modelProblems[fault];
      },
    }),
    t,
  );
  if (typed === BACK) return 'back';
  set({ ...get(), model: typed.trim() });
  return 'next';
};

const effortQuestion = (t: MenuTexts, { who, get, set }: ChoiceOf): Step => async () => {
  const typed = await askStep(
    text({
      message: t.team.opencodeEffortFor(who),
      initialValue: get().effort ?? '',
      validate: (input) => ((input ?? '').trim() === '' || EFFORT_NAME.test(input!.trim()) ? undefined : t.team.opencodeBadEffort),
    }),
    t,
  );
  if (typed === BACK) return 'back';
  const choice = { ...get() };
  delete choice.effort;
  set({ ...choice, ...(typed.trim() ? { effort: typed.trim() } : {}) });
  return 'next';
};

/** The questions of a member that may be on opencode: its program, then those of that program, `claude` being the usual ones. */
export function memberQuestions(t: MenuTexts, choice: ChoiceOf, worktrees: boolean, claude: Step[]): Step[] {
  const only = (program: SessionChoice['program'], step: Step): Step => (returning) => (choice.get().program === program ? step(returning) : Promise.resolve('skip'));
  return [
    programQuestion(t, choice, worktrees),
    ...[modelQuestion(t, choice), effortQuestion(t, choice)].map((step) => only('opencode', step)),
    ...claude.map((step) => only(undefined, step)),
  ];
}
