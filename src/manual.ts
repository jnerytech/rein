import { contextHelpText } from './help.js';
import { projectPersonaDir, userPersonaDir } from './personas.js';
import { teamHelpText } from './team/help.js';
import { userTeamDir } from './team/definition.js';
import { stateDir } from './team/registry.js';

/** How rein works, generated from the code so it never goes stale. Fills `{{REIN_MANUAL}}`. */
export function reinManual(cwd: string = process.cwd()): string {
  return [
    '## rein manual',
    'rein launches Claude Code sessions with a persona appended to the system prompt.',
    '',
    '### Context and project files',
    '```',
    contextHelpText(),
    '```',
    '',
    '### Teams',
    'You are inside a team already: do not start another with `rein team <name>`, `--members` or `--dynamic`; those are for the user\'s terminal. The rest below is yours, and `rein team resume` from here only restarts members that are down.',
    '```',
    teamHelpText(false),
    '```',
    'The advanced commands and options are in the part "Advanced" at the end of `rein team --help`.',
    '',
    '### Where things live',
    `- Personas: built-in, then user (${userPersonaDir()}/<lang>/<name>.md), then project (${projectPersonaDir(cwd)}/<lang>/<name>.md); a later layer wins. Each file declares \`name: <name>\` in its frontmatter, or rein does not load it.`,
    `- Saved teams: ${userTeamDir()} (user) and .rein/teams in the project; a project team hides a user team of the same name.`,
    `- Running teams: ${stateDir()}/<run>.json (members, session names, host sessions).`,
    `- Task board: <project>/.rein/runs/<run>/board.md in a git project (git never sees it), or ${stateDir()}/<run>/board.md when rein keeps the project's files outside the repository. Kept by the pm and read by the lead. The path in the team text is the one to use.`,
    '- Short specs: in <project>/.rein/specs/ (git never sees them), or in rein\'s private folder for the project when rein keeps its files outside the repository. One per item of work, written by the pm. Pruning a run keeps them.',
    '- ADRs the repository does not keep itself: in <project>/.rein/adr in a git project, ignored by git until the user runs `rein project store --no-gitignore`; else in rein\'s private folder for the project. The architect\'s prompt gives the folder. `rein project store` shows which mode the project uses.',
    "- rein team prune deletes a run's record, folder and lock there, and closes its tmux sessions whose program has exited; Claude Code's conversations are never deleted. Without a terminal (your Bash tool has none) it needs the runs named and `--yes`, and a running run is refused.",
    '- Session names: <folder>-<persona>-NN for single sessions; <run>-<member> and <run>-lead-01 in a team. These names are the addresses for SendMessage and appear in /resume.',
    '- Members run in the session host (tmux), in detached sessions named rein-<run>-<member>; `rein team attach <member> --run <run>` opens one, Ctrl+B then D detaches.',
    '- The lead of a team started outside tmux runs in the tmux session rein-<run>-lead-01, which the user opens with `rein team attach lead`; Ctrl+B then D, or closing the terminal, leaves it running.',
    '- New personas: `rein --persona-creator` interviews the user and writes the file.',
  ].join('\n');
}
