import { helpText } from './help.js';
import { projectPersonaDir, userPersonaDir } from './personas.js';
import { teamHelpText } from './team/help.js';
import { userTeamDir } from './team/definition.js';
import { stateDir } from './team/registry.js';
/** How rein works, generated from the code so it never goes stale. Fills `{{REIN_MANUAL}}`. */
export function reinManual(cwd = process.cwd()) {
    return [
        '## rein manual',
        'rein launches Claude Code sessions with a persona appended to the system prompt.',
        '',
        '### Command line',
        '```',
        helpText(),
        '```',
        '',
        '### Teams',
        '```',
        teamHelpText(),
        '```',
        '',
        '### Where things live',
        `- Personas: built-in, then user (${userPersonaDir()}/<lang>/<name>.md), then project (${projectPersonaDir(cwd)}/<lang>/<name>.md); a later layer wins. Each file declares \`name: <name>\` in its frontmatter, or rein does not load it.`,
        `- Saved teams: ${userTeamDir()} (user) and .rein/teams in the project; a project team hides a user team of the same name.`,
        `- Running teams: ${stateDir()}/<run>.json (members, session names, host sessions).`,
        `- Task board: ${stateDir()}/<run>/board.md, kept by the pm and read by the lead; outside the repository.`,
        `- Short specs: ${stateDir()}/<run>/specs/, one per item of work, written by the pm.`,
        "- rein team prune deletes a run's record, folder and lock there, and closes its tmux sessions whose program has exited; Claude Code's conversations are never deleted.",
        '- Session names: <folder>-<persona>-NN for single sessions; <run>-<member> and <run>-lead-01 in a team. These names are the addresses for SendMessage and appear in /resume.',
        '- Members run in the session host (tmux), in detached sessions named rein-<run>-<member>; `tmux attach -t <that name>` opens one, Ctrl+B then D detaches.',
        '- New personas: `rein --persona-creator` interviews the user and writes the file.',
    ].join('\n');
}
