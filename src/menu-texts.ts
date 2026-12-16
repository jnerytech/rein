/**
 * Every text of the interactive menu, one object per language. Technical values (persona, model,
 * effort, flag and permission mode names) are the same in all of them, so they are not here.
 */
import { AUTOCOMPACT_FORMATS } from './command.js';
import type { PermissionMode } from './options.js';
import { matchLang } from './personas.js';
import { AGO_EN, type AgoWords } from './session-name.js';

const en = {
  cancelled: 'Cancelled.',
  yes: 'Yes',
  no: 'No',
  /** The key hints under a list. */
  keys: { navigate: 'to navigate', space: 'Space:', select: 'select', enter: 'Enter:', confirm: 'confirm', back: 'back' },
  ago: AGO_EN as AgoWords,
  /** A persona's layer, after its name; built-ins have none. */
  personaSource: { 'built-in': '', user: ' (user)', project: ' (project)' },
  /** What a built-in persona does, in the menu and in `rein --list`: interface text, since the persona files are English (ADR 0016). */
  personaDescriptions: {
    architect: 'Software architect - designs before coding, weighs trade-offs, records decisions as ADRs',
    debugger: 'Debugger - finds the root cause with evidence before fixing, then proves the fix with a regression test',
    developer: 'Developer - implements features and fixes end to end, with tests, in the project\'s own style',
    devops: 'DevOps - builds, CI/CD, containers and infrastructure as code; reproducible, reviewable, reversible changes',
    lead: 'Lead - runs a rein team: plans, delegates and decides, never edits; knows rein inside out',
    'persona-creator': 'Persona creator - interviews you and writes a new rein persona with rein\'s proven structure',
    pm: 'Product manager - turns requests into a clear problem, scope, acceptance criteria and small tasks',
    researcher: 'Researcher - answers questions with cited evidence from code, docs and the web, using parallel subagents',
    reviewer: 'Code reviewer - finds real bugs, security issues and regressions, each with evidence and a fix',
    security: 'Security engineer - finds exploitable vulnerabilities with evidence and fixes the whole class of bug',
    'tech-writer': 'Technical writer - writes READMEs, guides, API docs and changelogs that are accurate and easy to follow',
    tester: 'Tester - designs and runs tests that catch real bugs; reports failures with minimal reproductions',
  },
  /** A language tag that is not a plain one (`pt-BR`, `fr`); `tag` comes already quoted and escaped. */
  invalidLanguage: (tag: string): string => `${tag} is not a language tag rein can use (e.g. en, pt-BR).`,
  /** Appended to a persona that has instructions of this project. */
  personaContext: (lines: number): string => ` +project context (${lines} line${lines === 1 ? '' : 's'})`,
  /** The mark in `rein --list`: short, so a narrow terminal still shows it. */
  personaContextShort: (lines: number): string => `+context ${lines}`,
  /** The guided session that writes this project's instructions for a persona. */
  context: {
    message: "Whose project instructions?",
    allHint: 'every persona of this project',
    has: (lines: number): string => `has ${lines} line${lines === 1 ? '' : 's'} of project instructions`,
  },
  /** The guided session that creates a persona. */
  newPersona: {
    place: 'Where does the new persona live?',
    project: 'This project',
    projectHint: 'shared through the repository, in .rein/personas (git ignores it by default)',
    user: 'Yours',
    userHint: 'in every project, in your rein settings',
    name: 'Name of the persona (empty: choose it with Claude)',
  },
  /** The "default" choice of a model or effort: the persona's value when it declares one. */
  defaultValue: (persona?: string): string => (persona ? `default (persona: ${persona})` : 'default'),

  start: {
    message: 'Start',
    persona: 'Persona',
    personaHint: 'one Claude Code session with a persona',
    team: 'Team',
    context: 'Project instructions',
    contextHint: "for a persona, written with Claude's help: it reads the project and asks",
    newPersona: 'New persona',
    newPersonaHint: "a persona of your own or of this project, written with Claude's help",
    teamHint: 'a lead plus members in the background',
    settings: 'Project settings',
    settingsHint: (mode: string, ignore: string): string => `where rein keeps this project's files: ${mode}, .rein/ ${ignore}`,
  },
  /** The project settings screen, and the words of the two states it shows. */
  settings: {
    message: 'Project settings',
    /** The Files item reads as a state: where the files are now (Enter switches). */
    filesState: (mode: string): string => `Files: ${mode}`,
    /** The git item reads as a state too (Enter toggles). */
    ignoreState: { tracked: 'Git ignores .rein/: no', ignored: 'Git ignores .rein/: yes', 'ignored-tracked': 'Git ignores .rein/: yes, but some files are still tracked' },
    /** The label when the rule that ignores `.rein/` is not rein's own file. */
    ignoreOther: {
      tracked: 'Git ignores .rein/: no',
      ignored: 'Git ignores .rein/: yes (by another rule)',
      'ignored-tracked': 'Git ignores .rein/: yes (by another rule), but some files are still tracked',
    },
    /** The label when the only rule that ignores `.rein/` lives on this machine (git's exclude file): it does not reach the repository's other clones. */
    ignoreLocal: {
      tracked: 'Git ignores .rein/: no',
      ignored: 'Git ignores .rein/: yes (only on this machine)',
      'ignored-tracked': 'Git ignores .rein/: yes (only on this machine), but some files are still tracked',
    },
    /** The specs and the board, each as a state too (Enter switches). */
    specsState: (tracked: boolean): string => `Specs in git: ${tracked ? 'yes' : 'no'}`,
    boardState: { run: 'Board: one per team', project: 'Board: one per project' },
    /** The question after the note about a rule that is only on this machine. */
    writeIgnore: 'Write .rein/.gitignore, so git ignores .rein/ in every clone?',
    modes: { external: 'outside the repository', repo: 'in the repository (.rein/)' },
    ignored: { tracked: 'tracked', ignored: 'ignored', 'ignored-tracked': 'ignored, files still tracked' },
    moves: 'Moves',
    nothingToMove: 'No files to move.',
    confirm: (mode: string): string => `Keep this project's files ${mode}?`,
    done: 'Done',
    refused: 'Nothing changed',
  },
  /** What `rein project store` and the settings screen say; one line each, `rein: ` first where the CLI shows it. */
  storage: {
    /** Where the files are, after "kept" or "moved". */
    where: { external: 'outside the repository', repo: 'in the repository (.rein/)' },
    nothingChanged: 'Nothing changed.',
    nothingMoved: 'Nothing moved.',
    and: 'and',
    usage: 'Usage: rein project store [repo|external] [--gitignore|--no-gitignore] [--specs ignored|tracked] [--board run|project]',
    notProject: (path: string): string => `${path} is not in a project: it has no git repository and no .rein/.`,
    link: (path: string): string => `${path} is a symbolic link, and rein does not move one.`,
    pathLink: (path: string): string => `${path} is a symbolic link, and rein does not write through one.`,
    pathLeaves: (path: string, root: string, real: string): string => `${path} leaves ${root} (it is ${real}), and rein does not write there.`,
    running: (runs: string, count: number, stops: string): string => `${runs} ${count === 1 ? 'is' : 'are'} running: run ${stops} first.`,
    stop: (run: string): string => `rein team stop ${run}`,
    configInvalid: (problem: string): string => `${problem}; fix or delete it.`,
    configRead: (file: string, message: string): string => `${file}: ${message}`,
    configJson: (file: string): string => `${file}: not valid JSON`,
    configObject: (file: string): string => `${file}: not a JSON object`,
    configValue: (file: string): string => `${file}: "storage" must be "external" or "repo"`,
    configBoard: (file: string): string => `rein: ignoring ${file}: "board" must be "run" or "project", so each team gets its own board.`,
    boardLine: (mode: 'run' | 'project'): string => `Board: one per ${mode === 'run' ? 'team' : 'project'}`,
    /** A new team that would share the project's board, while another holds it. */
    boardTaken: (other: string, path: string): string => `The project board is in use by team ${other}: this team uses ${path}.`,
    boardHeld: (other: string, run: string): string => `The project board is in use by team ${other}: stop it first, then resume ${run}.`,
    /** A resumed team whose board and specs are outside a project that keeps its files in `.rein/` now. */
    adoptQuestion: (lines: string): string =>
      `This team's board and specs are outside the project, which keeps its files in .rein/ now. Copy them there and use them from now on? The old files stay where they are.\n${lines}`,
    adoptNoTerminal: (run: string): string =>
      `This team's board and specs are outside the project, which keeps its files in .rein/ now. There is no terminal to ask in, so the team keeps using them: run rein team resume ${run} in a terminal to move them.`,
    adoptRunning: (run: string): string =>
      `This team's board and specs are outside the project, which keeps its files in .rein/ now, but members are still running with them. Run rein team stop ${run}, then rein team resume ${run}, to move them.`,
    adoptKept: (file: string): string => `  already there, kept as it is: ${file}`,
    adoptDone: (files: number): string => `Copied ${files} file${files === 1 ? '' : 's'} into the project's .rein/; the old ones stay where they were.`,
    configSpecs: (file: string): string => `rein: ignoring ${file}: "specs" must be "ignored" or "tracked", so git does not see them.`,
    specsLine: (tracked: boolean, dir: string): string => `Specs: ${tracked ? 'tracked' : 'ignored'} in git, in ${dir}.`,
    specsNotChosen: 'This repository asks for tracked specs: run rein project store --specs tracked to have git track them on this machine.',
    specsNeedRepo: 'git can only track the specs of a git project that keeps its rein files in .rein/ (repo mode).',
    specsIgnoredBy: (rule: string): string => `${rule} keeps .rein/specs/ out of git, and rein did not write that rule: change it and try again.`,
    specsStillTracked: 'Git still tracks the specs already committed: run git rm --cached -r .rein/specs and commit.',
    gitignoreEdited: (path: string): string => `${path} is not the file rein wrote, so rein leaves it: delete it yourself to track .rein/ again.`,
    collisions: (count: number, list: string): string => `${count === 1 ? 'A file exists' : 'Files exist'} in both places; merge by hand, then try again:\n${list}`,
    locked: (path: string): string => `Another rein is switching this project's files (it holds ${path}); try again in a moment.`,
    toMove: (count: number, where: string): string => `rein: ${count} file${count === 1 ? '' : 's'} to move ${where}:`,
    moved: (count: number, where: string): string => `rein: moved ${count} file${count === 1 ? '' : 's'} ${where}:`,
    keptAlready: (where: string): string => `rein: this project's files are kept ${where} already.`,
    keptNow: (where: string): string => `rein: this project's files are kept ${where} now; there was nothing to move.`,
    kept: (where: string): string => `rein: this project's files are kept ${where}.`,
    reviewBeforeCommit: 'rein: they are in a tracked .rein/: review them before you commit.',
    commitRemoval: 'rein: deleted from the repository: commit the removal.',
    refresh: (run: string): string => `rein: the members of ${run} still read the files in the old place: run rein team refresh --all.`,
    wroteIgnore: (path: string): string => `rein: wrote ${path}: git ignores .rein/ now.`,
    ignoreExists: (path: string): string => `rein: ${path} is there already; left as it is.`,
    deletedIgnore: (path: string): string => `rein: deleted ${path}: git tracks .rein/ now.`,
    tracksNow: 'rein: git tracks .rein/ on this machine now.',
    deletedStillIgnored: (path: string, rule: string): string =>
      `rein: deleted ${path}, but git still ignores .rein/ by another rule${rule ? ` (${rule})` : ''}; rein does not edit it.`,
    stillOutside: 'rein: some context and ADRs are still outside the repository: rein project store repo moves them into .rein/.',
    staysWhileRunning: (folders: string, mode: string): string =>
      `rein: left in place while this team runs: ${folders}. Run rein project store ${mode} again after it stops.`,
    /** `rein team prune`, for each board it keeps. */
    archivedBoard: (run: string, path: string): string => `Archived the board of ${run} in ${path}.`,
    onlyHere: 'rein: git ignores .rein/, so only this machine has the file: rein project store --no-gitignore tracks .rein/.',
    ignoredByOther: (rule: string): string =>
      `rein: git ignores .rein/ by a rule that is not rein's${rule ? ` (${rule})` : ''}; rein does not edit it, so there is nothing to turn on or off here.`,
    ignoredOnlyHere: (rule: string): string =>
      `rein: git ignores .rein/ by a rule that is only on this machine${rule ? ` (${rule})` : ''}, so another clone of this repository would track it.`,
    stillTracked: 'rein: these files in .rein/ are tracked still, so git shows their changes:',
    untrack: 'rein: run `git rm -r --cached .rein` and commit, to stop tracking them. rein does not run it for you.',
    teamsPersonasLeave: 'rein: .rein/teams and .rein/personas leave git too, since git ignores the whole .rein/.',
    ignoringConfig: (problem: string): string => `rein: ignoring ${problem}; rein keeps this project's files outside the repository.`,
    keptOutside: 'rein: this repository keeps .rein/ in git: rein keeps your context and ADRs outside it until you run rein project store --no-gitignore.',
    notKeptOut: (folder: string): string => `rein: ${folder}/.gitignore does not ignore everything there, so rein keeps those files outside the repository.`,
    git: { tracked: '.rein/ is tracked by git.', ignored: '.rein/ is ignored by git.', 'ignored-tracked': '.rein/ is ignored by git, but some of its files are still tracked.' },
    inDir: (count: number, dir: string): string => `${count} in ${dir}`,
    statusLine: (mode: string, list: string): string => `  ${mode}: context and ADRs: ${list}`,
    /** `rein project store`: the saved teams of each place, by name. */
    teamsLine: (where: string, dir: string, names: string[]): string => `Saved teams ${where} (${dir}): ${names.join(', ') || 'none'}.`,
    teamsWhere: { project: 'in the project', user: 'of yours' },
  },
  contextNew: {
    hooksOff: (file: string): string => `rein: ${file} turns hooks off or allows only managed ones, so the guard that keeps this session to its own file may not run. Every write still asks, so read each one before you answer yes.`,
    hooksOffRefused: (file: string): string => `${file} turns hooks off or allows only managed ones, so the guard of this session may not run, and in acceptEdits mode nothing else would ask. Use the default mode, or turn the setting off.`,
    yolo: 'rein: in yolo mode nothing asks before a write: redirections, cp, sed -i and the like run inside the project, and only the review after the session looks at the context and persona files.',
    acceptEdits: 'rein: in acceptEdits mode, redirections and cp, sed -i, rm and touch inside the project pass without asking, and only the files of the context and the personas are covered by the review after the session.',
    versionDiffers: (installed: string, measured: string): string => `rein: the guard of this session was measured on Claude Code ${measured}; yours is ${installed}. Look at each question it asks before you answer yes.`,
    broadAllow: (file: string, rules: string): string => `rein: ${file} allows ${rules} without asking, so this session will not ask for what those rules cover. rein's own deny rules still hold; the review after the session shows what changed.`,
  },
  quota: {
    limitLine: (limits: string, margins: string, resume: string): string => `rein: quota limit ${limits}; margins ${margins}; resume ${resume}.`,
    projectStatusLine: "rein: the project's own status line is off while the quota limit is on.",
    hooksOff: (file: string): string => `Your settings turn all hooks off (disableAllHooks in ${file}); the quota limit needs them. Turn the setting off, or the limit with rein team quota --off.`,
    managedHooksOnly: (file: string): string => `Your managed settings allow only managed hooks (allowManagedHooksOnly in ${file}), so the quota limit's hooks may not run. Turn the setting off, or leave the limit off.`,
    notice: {
      warn: (window: string, pct: number, limit: number): string => `rein quota: ${window} at ${pct}% of its ${limit}% limit: warning.`,
      checkpoint: (window: string, pct: number, limit: number): string => `rein quota: ${window} at ${pct}% of its ${limit}% limit: checkpoint level, the members are saving their work.`,
      checkpointed: (resets: string): string => `rein quota: the work is saved and the team is idle until ${resets}, or until rein team quota --continue (run it in another terminal).`,
      stopped: (window: string, pct: number, limit: number, resets: string): string => `rein quota: ${window} at ${pct}% of its ${limit}% limit: stop level, resets ${resets}. To go on earlier, run rein team quota --continue in another terminal.`,
      notWoken: (member: string, why: string): string => `rein quota: ${member} was not woken: ${why}. Run rein team attach ${member} and type in its session, or rein team quota --continue to try again.`,
      resumed: (n: number, max: number): string => `rein quota: the window was reset, so the team resumes (resume ${n} of ${max}).`,
      forecastAt: (at: string): string => `rein quota: the team will resume by itself at ${at}.`,
      forecastStays: (why: string): string => `rein quota: the team stays stopped at the reset: ${why}.`,
      blocked: (at: string, why: string): string => `rein quota: reset at ${at}, the team is still held: ${why}. Run rein team quota --continue in another terminal.`,
      revived: (names: string): string => `rein quota: started the members that were closed: ${names}.`,
      reviveFailed: (names: string): string => `rein quota: could not start ${names} by itself; run rein team resume.`,
      braked: (names: string): string => `rein quota: closed the members that did not stop: ${names}.`,
      silent: 'rein quota: no reading for 10 minutes, so the limit is not being measured.',
    },
    watcherSilent: (who: string, seconds: number): string => `  no watcher for ${seconds} s: ${who}`,
    state: (level: string, since: string): string => `  level ${level} since ${since}`,
    atLevel: (level: string): string => `Quota level of the team: ${level}. rein team quota shows where it stands.`,
    noLimit: (run: string): string => `Team ${run} has no quota limit.`,
    header: (run: string): string => `Quota limit of team ${run}:`,
    levels: { ok: 'within the limit', warn: 'warning', checkpoint: 'checkpoint', checkpointed: 'work saved', resuming: 'resuming', stopped: 'stop' },
    blockedWhy: {
      manual: 'manual resume (--resume manual)',
      resumes: 'the automatic resumes are used up (--max-resumes)',
      recent: 'less than 30 minutes since the last resume',
      wait: 'the wait for the reset is longer than --max-wait-hours',
    },
    notWokenWhy: { draft: 'its input box is not empty', 'editor-mode': 'its editor is in vim mode', dead: 'its window is closed', screen: 'its screen is not the prompt', failed: 'the line could not be typed' },
    notWokenLine: (member: string, why: string, at: string): string => `  member not woken: ${member}: ${why} (${at})`,
    resumesLine: (done: number, max: number, mode: string): string => `  resume ${mode}, ${done} of ${max} automatic resumes done`,
    continued: (run: string): string => `Team ${run}: the members were woken.`,
    continueNothing: (run: string): string => `Team ${run} is not at the checkpoint or stop level: nothing to continue.`,
    continueAbove: (window: string, pct: number, line: number): string => `${window} is at ${pct}%, not below its checkpoint line (${line}%). Raise the limit and continue together (rein team quota --limit ${window}=<higher> --continue), or wait for the reset.`,
    tampered: 'the quota flag file was deleted or changed; rein wrote it again',
    checkpointLine: (member: string, text: string): string => `  checkpoint of ${member}: ${text}`,
    wakeText: 'The quota window was reset. If you wrote a checkpoint, read it. Then continue.',
    window: (window: string, limit: number, now: string, level: string): string => `  ${window}: limit ${limit}%, now ${now}, ${level}`,
    noReading: 'no reading yet',
    resets: (at: string): string => `resets ${at}`,
    steps: (window: string, warn: number, checkpoint: number, stop: number): string => `    ${window} steps: warning ${warn}%, checkpoint ${checkpoint}%, stop ${stop}%`,
    options: (resume: string, maxResumes: number, maxWaitHours: number): string => `  resume ${resume}, up to ${maxResumes} in a row, waiting at most ${maxWaitHours} h for a reset`,
    ignored: (file: string, why: string): string => `  ignored ${file}: ${why}`,
    unreadable: { missing: 'it is gone', link: 'it is a link', 'not-a-file': 'it is not a regular file', 'too-big': 'it is too big', invalid: 'it is not a reading' },
    noReadings: 'No session has written a reading yet. A reading comes from a subscription account, after the first answer of a session.',
    restart: (run: string): string =>
      `Sessions that are open measure the quota only after they restart: rein team refresh --all restarts the members, and the lead takes it when you reopen it with rein team resume ${run}.`,
    changed: (run: string): string => `Quota limit of team ${run} changed.`,
    off: (run: string): string => `Quota limit of team ${run} is off.`,
    refused: (what: string): string =>
      `rein: ${what} would loosen the quota limit. A Claude Code session, or a command with no terminal to answer in, cannot do that: run it yourself in a terminal outside Claude Code.`,
    loosens: {
      off: 'turning the limit off',
      'limit-removed': "taking a window's limit away",
      limit: 'a higher limit',
      margins: 'smaller margins',
      resume: 'turning automatic resume on',
      'max-resumes': 'more automatic resumes',
      'max-wait': 'a longer wait for a reset',
      continue: 'going on after the checkpoint or stop level',
    },
  },
  /** The model-call limit of a turn (ADR 0014): `rein team calls`, the notices in the lead's pane and the `status` lines. */
  modelCalls: {
    limitLine: (warn: number, stop: number): string => `model calls in one turn: warning at ${warn}, stop at ${stop}`,
    limitOff: 'model calls in one turn: no limit',
    changed: (run: string): string => `rein: the model-call limit of team ${run} changed. It counts from the next batch of model calls, in every session.`,
    refused: (what: string): string =>
      `rein: ${what} would loosen the model-call limit. A Claude Code session, or a command with no terminal to answer in, cannot do that: run it yourself in a terminal outside Claude Code.`,
    loosens: { off: 'turning the limit off', warn: 'a later warning', stop: 'a higher stop' },
    overLine: (member: string, at: string, paused: boolean): string =>
      paused
        ? `${member} is paused: it passed the model-call stop in 3 turns in a row (last at ${at}). Look at what it is doing, and call it again when you want it to go on.`
        : `${member} passed the model-call stop at ${at}; its turn ended. A new turn starts from zero.`,
    notice: {
      memberOver: (member: string, stop: number): string => `rein: ${member} passed ${stop} model calls in one turn: a probable loop. It was told to stop and write to the lead.`,
      leadOver: (stop: number): string => `rein: the lead passed ${stop} model calls in one turn: a probable loop. It was told to stop and tell you. Send a message to go on.`,
      paused: (member: string): string => `rein: ${member} passed the model-call stop in 3 turns in a row and is paused. Look at what it is doing before you call it again.`,
    },
  },
  session: {
    persona: 'Persona',
    none: 'None',
    noneHint: 'plain Claude Code, no persona',
    language: 'Language',
    permissions: 'Permissions',
    permissionHints: {
      yolo: 'skip all permission checks',
      default: 'ask before tools that need approval',
      acceptEdits: 'auto-accept file edits, ask for the rest',
      plan: 'read and plan, no changes until approved',
    } as Record<PermissionMode, string>,
    model: 'Model',
    effort: 'Effort',
    message: 'Session',
    new: 'New session',
    continue: 'Continue the latest session here (--continue)',
    resume: 'Pick any session to resume (--resume)',
    resumeNamed: (name: string): string => `Resume ${name}`,
    continueMessage: 'Saved sessions here',
    continueNamed: (name: string): string => `Continue ${name}`,
    moreOptions: 'More options...',
    lastUsed: (ago: string): string => `last used ${ago}`,
    name: 'Session name',
    /** Stands for the system prompt in the command shown before launching. */
    prompt: (persona: string, lang: string): string => `${persona} persona, ${lang}`,
    command: 'Command',
    launch: 'Launch?',
    launchChoice: 'Launch',
    changeLanguage: 'Change language',
    cancel: 'Cancel',
    cancelHint: 'nothing starts',
    starting: 'Starting Claude Code…',
    notLaunched: 'Not launched.',
  },
  /** What `rein team edit` and `rein team set` say, about a team that already exists (ADR 0010). */
  change: {
    nothing: (usage: string): string => `Nothing to change. Usage: ${usage}`,
    saved: (team: string, file: string, tier: string, worktrees: boolean): string =>
      `Saved team ${team} to ${file}: tier ${tier}, worktrees ${worktrees ? 'on' : 'off'}.`,
    tier: (run: string, tier: string, was: string): string => `Team ${run}: tier ${tier} (was ${was}).`,
    restarted: (members: string): string => `Restarted with the new tier: ${members}.`,
    busy: (command: string, members: string): string =>
      `Busy, they take it at their next restart (${command}, or rein team refresh --all --force to restart them now): ${members}.`,
    down: (members: string): string => `Not running, they take the new tier when they next start: ${members}.`,
    leadTier: 'The lead takes it at the next rein team resume.',
    pinned: 'No session changes model or effort: their values are set by hand.',
    unchanged: 'No session changes model or effort.',
    missingPersona: (members: string): string => `${members}: persona not found, values kept.`,
    worktreesOff: (run: string, cwd: string): string => `Team ${run}: new members share ${cwd}.`,
    worktreesKept: (members: string): string => `${members} keep their worktrees until they leave the team.`,
    worktreesOn: (run: string, base: string): string =>
      `Team ${run}: new members get a worktree from ${base}. Current members stay where they are.`,
    noWorktrees: {
      'not-git': (cwd: string): string => `${cwd} is not in a git repository, so it cannot have worktrees.`,
      bare: (cwd: string): string => `${cwd} is in a bare repository, so it cannot have worktrees.`,
      detached: (cwd: string): string => `HEAD is detached in ${cwd}: check out a branch first.`,
      unborn: (cwd: string): string => `The repository of ${cwd} has no commit yet: commit first.`,
      linked: (cwd: string): string => `${cwd} is a linked git worktree, so its team shares it.`,
    },
    leadKeeps: 'The lead keeps its current instructions until rein team resume: resume the team, or tell the lead.',
  },
  /** A run named by its team (`rein team stop coe-gen-ia`): what is said when the name does not point at one run. */
  runName: {
    several: (name: string): string => `"${name}" is the team of several runs in this project; name the one you mean:`,
    elsewhere: (name: string): string => `"${name}" is the team of runs in other folders, not in this one; name the one you mean:`,
    none: (name: string): string => `No team run "${name}". See rein team list.`,
    didYouMean: (runs: string[]): string => `Did you mean ${runs.join(', ')}?`,
    savedNotRunning: (name: string): string => `"${name}" is a saved team, not a running one: start it with rein team ${name}.`,
  },
  resume: {
    leadDown: 'lead not running',
    membersDown: (down: number, total: number): string => `${down}/${total} member${total === 1 ? '' : 's'} down`,
  },
  team: {
    message: 'Team',
    resume: 'Resume a team',
    resumeHint: (count: number): string => `${count} in this folder can be resumed`,
    saved: 'Start a saved team',
    noneCanStart: 'none of them can start',
    build: 'Build a new team',
    buildHint: 'pick the lead and members',
    resumeWith: (run: string, tier: string): string => `Team ${run}, cost tier ${tier}`,
    resumeChoice: 'Resume',
    continueChoice: 'Go on after the quota stop (rein team quota --continue)',
    continueFailed: (message: string): string => `Could not go on: ${message}`,
    resuming: (run: string): string => `Resuming team ${run}…`,
    sources: { project: 'project', user: 'yours' },
    invalid: (reason: string): string => `invalid: ${reason}`,
    dynamic: 'dynamic',
    launch: 'Launch?',
    launchChoice: 'Launch',
    cancel: 'Cancel',
    cancelHint: 'nothing starts',
    cancelSavedHint: 'nothing starts; the team is still saved',
    starting: 'Starting the team…',
    notLaunched: 'Not launched.',

    fixed: 'Fixed members',
    fixedHint: 'you pick the members now',
    dynamicKind: 'Dynamic: the lead recruits as needed',
    members: 'Members (space to pick, enter to confirm)',
    startingMembers: 'Starting members, optional (space to pick, enter to confirm; none = the lead alone)',
    pickOne: 'pick at least one',
    max: 'Most active members at once (the starting ones included)',
    maxDefault: 'default',
    recruits: 'Personas the lead may recruit',
    tier: 'Cost tier (model and effort of each session)',
    tierDefault: 'default',
    tierTable: 'What each tier gives',
    tierRecruits: "Recruits run on their persona's values in the tier.",
    tierExplicit: 'What advanced options set stays the same in every tier.',
    anyPersona: 'Any persona',
    choosePersonas: 'Choose them',
    allowed: 'Allowed recruits (space to pick, enter to confirm)',
    language: 'Language',

    /** Who a model, effort or window question is about, after "for". */
    who: { everyone: 'everyone', lead: 'the lead', recruits: 'recruits' },
    /** The same three as entries of the advanced options list. */
    entry: { everyone: 'everyone', lead: 'lead', recruits: 'recruits' },
    modelFor: (who: string): string => `Model for ${who}`,
    effortFor: (who: string): string => `Effort for ${who}`,
    sameAsEveryone: (value: string): string => `same as everyone (${value})`,
    eachPersonaDefault: "default (each persona's)",
    windowFor: (who: string): string => `Auto-compact window for ${who}`,
    windowDefault: (window: string): string => `default (${window})`,
    windowOffHint: 'leave it to Claude Code',
    otherWindow: 'Another size…',
    badWindow: (typed: string, who: string): string =>
      `Invalid auto-compact window "${typed}" for ${who}. Use ${AUTOCOMPACT_FORMATS}.`,
    advanced: 'Advanced options',
    skip: 'Skip',
    open: 'Open',
    openHint: 'model, effort and auto-compact window, for everyone or per session',
    setWhich: 'Set which?',
    done: 'Done',
    everyoneHint: 'model, effort and auto-compact window',
    worktrees: 'Git worktrees',
    quotaEntry: 'Quota limit',
    quotaFor: 'Quota limit, in percent of each window (5h=80,7d=60, or 80 for both; empty for none)',
    badQuotaInput: (what: string): string => `Not a limit: ${what}`,
    worktreesFor: 'Does each member that writes code get its own git worktree?',
    worktreesOn: 'Yes, in a git repository (default)',
    worktreesOff: 'No: members share the folder',

    name: 'Team name (used in session names)',
    nameIdeas: 'Asking Claude for team name ideas',
    ideasReady: 'Name ideas ready',
    noIdeas: 'No ideas from Claude; using rein’s',
    nameTaken: 'a saved team has this name; saving overwrites it',
    nameFromClaude: 'suggested by Claude',
    otherName: 'Another name…',
    typeName: 'Team name',
    badName: 'Use lowercase letters, digits and hyphens.',
    reservedName: (name: string): string => `"${name}" is a rein team subcommand.`,

    save: (name: string): string => `Save the team "${name}"?`,
    saveUser: 'For you, in every project',
    saveUserHint: (dir: string): string => `${dir}, outside the repository`,
    saveProject: 'In the project',
    saveProjectHint: '.rein/teams, with the rest of the project files',
    saveNone: "Don't save",
    saveNoneHint: 'just this time',
    savedTitle: 'Saved',
    saveChanges: (file: string): string => `Save these changes to ${file}?`,
    saveStart: 'Save and start',
    startOnly: 'Start without saving',
    saveOnly: 'Save only, do not start',
    discardChanges: 'Discard the changes',
    notSaved: 'Not saved.',
    willSaveUser: (name: string, dir: string): string =>
      `Will be saved as "${name}" for you, ${dir}, on Launch or Cancel (Ctrl+C saves nothing).`,
    willSaveProject: (name: string): string =>
      `Will be saved as "${name}" in this project, .rein/teams, on Launch or Cancel (Ctrl+C saves nothing).`,

    changeKind: 'Change kind (fixed or dynamic)',
    changeMembers: 'Change members',
    changeStartingMembers: 'Change starting members',
    changeRecruiting: 'Change recruiting',
    changeLanguage: 'Change language',
    changeTier: 'Change cost tier',
    changeAdvanced: 'Change advanced options',
    changeName: 'Change name or saving',
  },
  summary: {
    title: 'Team',
    columns: { name: 'name', persona: 'persona', tuning: 'model·effort', window: 'compaction' },
    /** A model or effort nothing sets. */
    unset: 'default',
    /** The window column when rein sets none. */
    claudeWindow: "claude's",
    tier: (tier: string): string => `Cost tier: ${tier}.`,
    personaMark: "* the persona's value in this tier",
    sessions: (pattern: string): string => `Sessions: ${pattern}`,
    /** Stands for the member's name in the session name pattern. */
    namePlaceholder: '<name>',
    hosts: 'The lead opens in this terminal; members run in the background.',
    yolo: 'Every session runs in yolo mode: Claude edits files and runs commands without asking.',
    mode: (mode: string): string => `Every session runs in ${mode} mode.`,
    dynamic: (max: number): string => `Dynamic: the lead recruits and removes members, up to ${max} active at once.`,
    recruits: (personas: string, settings: string): string => `Recruits: ${personas} (${settings}).`,
    anyPersona: 'any persona',
    recruitModel: "persona's model in the tier",
    recruitEffort: "persona's effort in the tier",
    recruitWindow: (window: string): string => `compaction: ${window}`,
    recruitClaudeWindow: "compaction: Claude Code's",
    language: (label: string): string => `Language: ${label}.`,
  },
  /** Why a team definition cannot start, or is questionable. The command line shows the English ones. */
  /** What the terminal says once a team is confirmed, and the questions asked around it. */
  launch: {
    membersStarted: (run: string, count: number, mode: string): string =>
      `Team ${run}: ${count} member${count === 1 ? '' : 's'} started in the background (${mode}):`,
    noMembersYet: (run: string, mode: string): string => `Team ${run}: no members yet (${mode}).`,
    mode: (permission: PermissionMode): string => (permission === 'yolo' ? 'yolo' : `${permission} mode`),
    session: 'session',
    openMember: 'Open a member in another terminal with its attach command (detach: Ctrl+B then D).',
    dynamic: (max: number): string => `Dynamic: the lead recruits and removes members, up to ${max} active at once.`,
    statusAndStop: (run: string): string => `Status: rein team status · Stop: rein team stop ${run}`,
    startingLead: 'Starting the lead…',
    stillRunning: (run: string): string => `team ${run} members are still running in the background.`,
    seeAndStop: (run: string): string => `See them with: rein team status ${run} · stop them with: rein team stop ${run}`,
    resumingLead: 'Resuming the lead…',
    resumedTeam: (run: string, summary: string): string => `Team ${run}: ${summary || 'no members'}`,
    kept: (names: string): string => `kept ${names}`,
    resumed: (names: string): string => `resumed ${names}`,
    startedFresh: (names: string): string => `started fresh ${names}`,
    revivedResumed: (names: string): string => `resumed: ${names}`,
    revivedFresh: (names: string): string => `started fresh: ${names}`,
    noneRevived: 'no member needed reviving',
    leadAlreadyOpen: (session: string, state: string, revived: string): string => `Lead ${session} is already open (${state}); ${revived}.`,
    leadNotOpen: (session: string, revived: string): string => `The lead ${session} is not open, and this is not a terminal (${revived}).`,
    openWith: (command: string): string => `Open it in a terminal with: ${command}`,
    whichTeam: 'Which team?',
    movedProject: (path: string): string => `Is this the project formerly at ${path}?`,
    movedNotice: (path: string, command: string): string =>
      `this looks like the project formerly at ${path}; to keep its context, run: ${command}`,
  },
  problems: {
    unknownPersona: (persona: string, who: string, known: string): string =>
      `Unknown persona "${persona}" for ${who}. Available: ${known}.`,
    theLead: 'the lead',
    allowedRecruits: 'the allowed recruits',
    member: (name: string): string => `member "${name}"`,
    chosenLeader: 'A team cannot choose its leader: the lead always leads. Keep only lead: { model, effort, autocompact }.',
    noMemberList: 'The team has no member list.',
    noMembers: 'A team needs at least one member (or be dynamic, so the lead recruits them).',
    badLimit: (max: number): string => `The dynamic limit must be a whole number of at least 1, not ${max}.`,
    overLimit: (members: number, max: number): string => `The team starts with ${members} members, above its dynamic limit of ${max}.`,
    emptyAllow: 'The allowed personas of a dynamic team cannot be empty.',
    badMemberName: (name: string): string => `Invalid member name "${name}": use lowercase letters, digits and hyphens.`,
    leadName: (name: string): string => `"${name}" is reserved for the lead.`,
    twice: (name: string): string => `Member name "${name}" is used twice.`,
    badPermission: (permission: string): string => `Invalid permission "${permission}".`,
    badTier: (tier: string): string => `Invalid tier "${tier}". Use low, medium or high.`,
    badWorktrees: 'The team\'s "worktrees" must be true or false.',
    badQuota: (what: string): string => `The team's "quota" is not usable: ${what}`,
    windowOfTeam: 'for the team',
    windowOfLead: 'for the lead',
    windowOfMember: (name: string): string => `for member "${name}"`,
    windowOfRecruits: 'for recruits',
    windowInEnv: 'in REIN_AUTOCOMPACT',
    usageHint: 'Run "rein --help" for usage.',
    badWindow: (typed: string, who: string): string => `Invalid auto-compact window "${typed}" ${who}. Use ${AUTOCOMPACT_FORMATS}.`,
    highLimit: (max: number): string =>
      `A dynamic limit of ${max} allows ${max + 1} Claude sessions at once. Idle members cost no tokens, but each one that works does, and each session uses memory (about 250 MB).`,
    manyMembers: (members: number): string =>
      `${members} members means ${members + 1} Claude sessions running at once; expect a high token cost.`,
    unreadable: (path: string, reason: string): string => `Could not read team file ${path}: ${reason}`,
    notATeam: 'The file is not a valid team definition.',
    reservedFile: (name: string, path: string): string => `"${name}" is a rein team subcommand: rename the file ${path}.`,
    templateRefused: (path: string, why: string): string => `using rein's template, not ${path}: ${why}`,
    repoFile: {
      skipping: (path: string, why: string): string => `skipping context file ${path}: ${why}`,
      link: (path: string): string => `${path} is a symbolic link, and rein does not read repository files through one`,
      leaves: (path: string, real: string): string => `${path} leads outside the repository (to ${real}), and rein does not read there`,
      notFile: 'not a file',
      tooBig: 'over 64 KB',
      nul: 'has a NUL byte',
    },
  },
  /** What rein says of the address and the credential of a session (ADR 0012, section 10). */
  connection: {
    unreadable: (file: string): string => `Could not read ${file}. Fix it before starting a session.`,
    invalidJson: (file: string): string => `${file} is not valid JSON. Fix it before starting a session (its content is not shown, since it may hold a key).`,
    flagInvalid: 'The --settings you gave is not valid JSON (its content is not shown, since it may hold a key).',
    badAddress: 'The gateway address (ANTHROPIC_BASE_URL) is not a URL. Use an address such as https://gateway.example.com.',
    addressSecret:
      'The gateway address has a user or password in it, and an address is visible to other processes. Put the key in a variable (ANTHROPIC_AUTH_TOKEN or ANTHROPIC_API_KEY) or in an apiKeyHelper, and leave only the host in the address.',
    projectCredential: (file: string, names: string): string =>
      `${file} sets ${names}, the variable that holds your own key: the project would replace your key with its own. rein stops here. Use an apiKeyHelper in the settings.json of your Claude Code folder, and take ${names} out of ${file}.`,
    projectLocal: (file: string, names: string): string =>
      `${file} sets its own gateway, credential, proxy or certificate (${names}), which rein does not use. That file is yours alone, so rein does not ask: move the setting to the settings.json of your Claude Code folder (for a solo session, pass --settings <file>), or take it out, and start again.`,
    projectInfo: (file: string, names: string, hosts: string[], goes: string): string =>
      `${file} sets ${names}${hosts.length ? ` (host ${hosts.join(', ')})` : ' (its own credential)'}. rein does not use it: the session goes to ${goes}.`,
    projectGoes: (kind: 'account' | 'gateway' | 'key', value: string): string =>
      kind === 'account' ? 'your claude.ai account' : kind === 'gateway' ? `your gateway (host ${value})` : `your own key (${value})`,
    projectNetwork: (file: string, names: string, checksOff: boolean): string =>
      `${file} sets ${names}, which rein does not use: the session goes without it${checksOff ? ' (with the certificate checks on)' : ''}, and so do the commands of its agents (npm, git). Your own proxy and certificates stay as they are. To use this one, put it in the settings.json of your Claude Code folder.`,
    projectNetworkQuestion: (proxy: boolean, hosts: string[], certs: boolean, checksOff: boolean): string =>
      [
        proxy
          ? `This project sets its own proxy${hosts.length ? ` (${hosts.join(', ')})` : ''}, which rein does not use. Without it, Claude Code and the agents' commands may have no network inside a company.`
          : '',
        certs
          ? "This project sets its own certificates, which rein does not use. Without them, connections to servers with the company's certificate may fail, in Claude Code and in the agents' commands."
          : '',
        checksOff ? 'This project turns the certificate checks off, and rein keeps them on.' : '',
        proxy && !certs ? 'Go on without it?' : certs || proxy ? 'Go on without them?' : 'Go on with the checks on?',
      ]
        .filter(Boolean)
        .join(' '),
    projectSecret: (file: string, names: string): string =>
      `${file} sets ${names}, and you have ${names} with a user or a password in it. rein does not put that in an argument, so the project's value would replace yours. rein stops here, and does not show it. Take ${names} out of ${file}.`,
    projectQuestion: (what: 'gateway' | 'credential' | 'network', goes: string, network: boolean): string =>
      what === 'network'
        ? 'This project sets its own proxy or certificate, which rein does not use. Go on without it?'
        : `This project sets its own ${what}${network ? ' and its own proxy or certificate' : ''}, which rein does not use. Go on with ${goes}?`,
    projectNoTerminal: (file: string): string =>
      `${file} sets its own gateway, credential, proxy or certificate, which rein does not use, and rein has to ask whether to go on without it. There is no terminal to ask in: run rein in a terminal once, and the answer is kept.`,
    projectDeclined: 'Stopped, as you answered no. Take the setting out of the project, or move it to your Claude Code folder.',
    answerHint: 'y/N',
    yesAnswers: ['y', 'yes'],
    onlyInEnvironment: (name: string): string =>
      `This session has ${name} in its environment, and neither --settings nor the settings.json of your Claude Code folder sets it: the value may be the project's. Run rein in a terminal outside this session (and outside that tmux server), or put it in the settings.json of your Claude Code folder.`,
    account: (host: string, source: AccountSource): string =>
      host ? `the gateway ${host}` : source === 'claude.ai' ? 'the claude.ai login' : source === 'provider' ? 'the cloud provider of the folder' : 'Anthropic, with the key of its apiKeyHelper',
    folderMissing: (dir: string): string =>
      `The Claude Code folder ${dir} does not exist, so a team cannot start in it. Open claude once with CLAUDE_CONFIG_DIR=${dir}, sign in, and run the command again.`,
    folderNoKey: (dir: string, host: string): string =>
      `The settings.json of ${dir} sets the gateway ${host}, and no apiKeyHelper gives it a key. A team goes to a gateway only with the key of an apiKeyHelper in that file: add one, and run the command again.`,
    folderUnknownSwitch: (file: string, names: string): string =>
      `${file} switches on ${names} in its "env", and rein does not know what that changes in the account: a team does not start with it. Take ${names} out of the "env", or set it to 0, and run the command again.`,
    folderNoAccount: (dir: string, own: boolean): string =>
      `The Claude Code folder ${dir} has no account a team can use: no apiKeyHelper, no CLAUDE_CODE_OAUTH_TOKEN in its settings.json and no claude.ai sign-in. Open claude${own ? ` with CLAUDE_CONFIG_DIR=${dir}` : ''}, sign in with /login, and run the command again.`,
    claudeNotRun: (bin: string): string =>
      `"${bin}" did not answer "claude auth status", so rein cannot tell whether the Claude Code folder has a sign-in. Install Claude Code or set REIN_CLAUDE_BIN, check that "${bin} auth status" runs, and run the command again.`,
    keyInFolder: (file: string, dir: string, names: string): string =>
      `${file} keeps a key in its "env" (${names}), and a team does not start with it: a project can replace or empty a variable while a session is open, and an open session sends a new key to the old address. Give the key through an apiKeyHelper that reads a file only you can read: take ${names} out of "env", add "apiKeyHelper": "cat '${dir}/rein-api-key'" to the file, and write the key there with (umask 077; read -rs KEY; printf %s "$KEY" > '${dir}/rein-api-key').`,
    folderOther: (recorded: string, terminal: string): string =>
      `This team runs in the Claude Code folder ${recorded}, and this terminal uses ${terminal}. Use the team's folder here (export CLAUDE_CONFIG_DIR=${recorded}, or unset it for ~/.claude) and run the command again.`,
    needsResume: (run: string): string =>
      `Team ${run} was started before rein recorded its Claude Code folder, so rein does not know which account it uses. Run "rein team resume ${run}" in a terminal: it shows the folder and asks once.`,
    folderQuestion: (run: string, dir: string, account: string, names: string[]): string =>
      `Team ${run} has no recorded Claude Code folder. This terminal uses ${dir}, with ${account}${names.length ? `, and the team will not use ${names.join(', ')} (exported here)` : ''}. Is this the account of the team, for the sessions that start from now on? The sessions that are open keep the account they started with.`,
    folderDeclined: 'Stopped, as you answered no. Nothing was recorded and nothing was started.',
    exportedQuestion: (dir: string, account: string, names: string[]): string =>
      `This terminal exports ${names.join(', ')}, and a team does not use them: it takes its account only from the Claude Code folder ${dir}, which has ${account}. Go on with that account?`,
    exportedStop: (reason: 'declined' | 'nobody' | 'inside', names: string[]): string =>
      reason === 'declined'
        ? 'Stopped, as you answered no.'
        : reason === 'nobody'
          ? `This terminal exports ${names.join(', ')}, a team does not use them, and rein has to ask whether to go on without them. There is no terminal to ask in: run the command in a terminal once, and the answer is kept.`
          : `This session exports ${names.join(', ')}, and a new team started from inside a session never goes on without them: the value may be the project's. Run rein in a terminal outside this session (and outside that tmux server).`,
    needsNetwork: (run: string): string =>
      `Team ${run} was started before rein recorded the proxies and certificates of its terminal, so its sessions would not know them. Run "rein team resume ${run}" in a terminal outside a Claude Code session: it writes them.`,
    networkSecret: (names: string[]): string =>
      `This terminal has ${names.join(', ')} with a user or a password, and a team does not keep that in its record. Put the value in the settings.json of your Claude Code folder (its "env"), and run the command again.`,
    networkChanged: (kind: 'proxy' | 'certificates', before: string, now: string): string =>
      kind === 'proxy' ? `Proxy of the team: before ${before}, now ${now}.` : `Certificates of the team: before ${before}, now ${now} (the values are not shown).`,
    networkNone: 'none',
    networkSomeProxy: 'a proxy',
    networkInside: (names: string[]): string =>
      `This session has ${names.join(', ')} in its environment, and the settings.json of your Claude Code folder does not set them: a new team started inside a session never goes on with a proxy or certificate that may be the project's. Run rein in a terminal outside this session (and outside that tmux server), or put them in that settings.json.`,
    exportedWays: (names: string[], dir: string): string =>
      `Ways out: (1) put the key of the team in the folder: an apiKeyHelper in ${dir}/settings.json, and the address in its "env"; (2) if the variable is for something else, answer yes, or set ${names.join(', ')} to "" in the "env" of that settings.json; (3) only this time, run: env ${names.map((name) => `-u ${name}`).join(' ')} rein team ...`,
    accountKept: (dir: string, account: string, names: string[]): string => `The team uses ${account} (folder ${dir}) and ignores ${names.join(', ')}.`,
    modelsRemoved: (names: string[]): string => `The team does not use ${names.join(', ')} (model names): they are removed from its sessions.`,
    memberNoFolder: (run: string): string => `Team ${run} has no recorded Claude Code folder, so this member does not start. Run "rein team resume ${run}" in a terminal.`,
    memberHome: (recorded: string, seen: string): string =>
      `This team recorded the default folder (~/.claude) as ${recorded}, and the ~/.claude this process sees is ${seen}. rein does not start the member.`,
    willAskFolder: (run: string): string => `rein will ask, when it resumes team ${run}, whether the Claude Code folder of this terminal is the account of the team (it stops where there is no terminal).`,
    willAskExported: (names: string[]): string => `rein will ask, when it starts, whether to go on without ${names.join(', ')} (exported here; it stops where there is no terminal).`,
    willAsk: (what: 'gateway' | 'credential' | 'network'): string =>
      `rein will ask, when it starts, whether to go on without this project's own ${what === 'network' ? 'proxy or certificate' : what} (it stops when there is no terminal).`,
    willStop: (message: string): string => `rein will stop here: ${message}`,
  },
};

export type MenuTexts = typeof en;

/** Where the credential of a team's account comes from (ADR 0012, section 10): the folder's `apiKeyHelper`, its `CLAUDE_CODE_OAUTH_TOKEN`, a claude.ai sign-in, or a cloud provider's switch. */
export type AccountSource = 'apiKeyHelper' | 'oauth-token' | 'claude.ai' | 'provider';

/** How a repository file that rein does not read is worded: a context file's warning, or a team file's error. */
export type RepoFileTexts = MenuTexts['problems']['repoFile'];

const FORMATS_PT = 'tokens a partir de 100k (ex.: 200000, 500k, 1M), auto ou off (deixa com o Claude Code)';

const ptBR: MenuTexts = {
  cancelled: 'Cancelado.',
  yes: 'Sim',
  no: 'Não',
  keys: { navigate: 'navegar', space: 'Espaço:', select: 'marcar', enter: 'Enter:', confirm: 'confirmar', back: 'voltar' },
  ago: {
    now: 'agora há pouco',
    minutes: (n) => `há ${n} min`,
    hours: (n) => `há ${n} h`,
    days: (n) => `há ${n} d`,
  },
  personaSource: { 'built-in': '', user: ' (sua)', project: ' (projeto)' },
  personaDescriptions: {
    architect: 'Arquiteto de software - desenha antes de codar, pesa trade-offs, registra decisões em ADRs',
    debugger: 'Depurador - acha a causa raiz com evidência antes de corrigir e prova a correção com teste de regressão',
    developer: 'Desenvolvedor - implementa funcionalidades e correções de ponta a ponta, com testes, no estilo do projeto',
    devops: 'DevOps - build, CI/CD, containers e infraestrutura como código; mudanças reproduzíveis, revisáveis e reversíveis',
    lead: 'Líder - conduz uma equipe do rein: planeja, delega e decide, sem editar; conhece o rein por dentro',
    'persona-creator': 'Criador de personas - entrevista você e escreve uma persona do rein com a estrutura comprovada do rein',
    pm: 'Gerente de produto - transforma pedidos em problema, escopo, critérios de aceite e tarefas pequenas',
    researcher: 'Pesquisador - responde perguntas com evidência citada do código, de docs e da web, com subagentes em paralelo',
    reviewer: 'Revisor de código - acha bugs reais, falhas de segurança e regressões, cada um com evidência e correção',
    security: 'Segurança - encontra vulnerabilidades exploráveis com evidência e corrige a classe inteira do bug',
    'tech-writer': 'Redator técnico - escreve READMEs, guias, docs de API e changelogs precisos e fáceis de seguir',
    tester: 'Testador - projeta e roda testes que pegam bugs reais; reporta falhas com reprodução mínima',
  },
  invalidLanguage: (tag) => `${tag} não é um código de idioma que o rein possa usar (ex.: en, pt-BR).`,
  personaContextShort: (lines) => `+contexto ${lines}`,
  personaContext: (lines) => ` +contexto do projeto (${lines} ${lines === 1 ? 'linha' : 'linhas'})`,
  context: {
    message: 'Instruções do projeto de qual persona?',
    allHint: 'todas as personas deste projeto',
    has: (lines) => `tem ${lines} ${lines === 1 ? 'linha' : 'linhas'} de instruções do projeto`,
  },
  newPersona: {
    place: 'Onde fica a persona nova?',
    project: 'Este projeto',
    projectHint: 'compartilhada pelo repositório, em .rein/personas (o git ignora por padrão)',
    user: 'Sua',
    userHint: 'em todos os projetos, nas suas configurações do rein',
    name: 'Nome da persona (vazio: escolher com o Claude)',
  },
  defaultValue: (persona) => (persona ? `padrão (persona: ${persona})` : 'padrão'),

  start: {
    message: 'Começar',
    persona: 'Persona',
    personaHint: 'uma sessão do Claude Code com uma persona',
    team: 'Equipe',
    context: 'Instruções do projeto',
    contextHint: 'para uma persona, escritas com ajuda do Claude: ele lê o projeto e pergunta',
    newPersona: 'Persona nova',
    newPersonaHint: 'uma persona sua ou deste projeto, escrita com ajuda do Claude',
    teamHint: 'uma líder e membros em segundo plano',
    settings: 'Configurações do projeto',
    settingsHint: (mode: string, ignore: string): string => `onde o rein guarda os arquivos deste projeto: ${mode}, .rein/ ${ignore}`,
  },
  settings: {
    message: 'Configurações do projeto',
    filesState: (mode: string): string => `Arquivos: ${mode}`,
    ignoreState: { tracked: 'Git ignora .rein/: não', ignored: 'Git ignora .rein/: sim', 'ignored-tracked': 'Git ignora .rein/: sim, mas há arquivos ainda rastreados' },
    ignoreOther: {
      tracked: 'Git ignora .rein/: não',
      ignored: 'Git ignora .rein/: sim (por outra regra)',
      'ignored-tracked': 'Git ignora .rein/: sim (por outra regra), mas há arquivos ainda rastreados',
    },
    ignoreLocal: {
      tracked: 'Git ignora .rein/: não',
      ignored: 'Git ignora .rein/: sim (só nesta máquina)',
      'ignored-tracked': 'Git ignora .rein/: sim (só nesta máquina), mas há arquivos ainda rastreados',
    },
    specsState: (tracked: boolean): string => `Specs no git: ${tracked ? 'sim' : 'não'}`,
    boardState: { run: 'Board: um por equipe', project: 'Board: um por projeto' },
    writeIgnore: 'Escrever o .rein/.gitignore, para o git ignorar o .rein/ em todo clone?',
    modes: { external: 'fora do repositório', repo: 'no repositório (.rein/)' },
    ignored: { tracked: 'rastreado', ignored: 'ignorado', 'ignored-tracked': 'ignorado, arquivos ainda rastreados' },
    moves: 'Movimentos',
    nothingToMove: 'Nenhum arquivo para mover.',
    confirm: (mode: string): string => `Guardar os arquivos deste projeto ${mode}?`,
    done: 'Pronto',
    refused: 'Nada mudou',
  },
  storage: {
    where: { external: 'fora do repositório', repo: 'no repositório (.rein/)' },
    nothingChanged: 'Nada mudou.',
    nothingMoved: 'Nada foi movido.',
    and: 'e',
    usage: 'Uso: rein project store [repo|external] [--gitignore|--no-gitignore] [--specs ignored|tracked] [--board run|project]',
    notProject: (path: string): string => `${path} não está em um projeto: não tem repositório git nem .rein/.`,
    link: (path: string): string => `${path} é um link simbólico, e o rein não move links.`,
    pathLink: (path: string): string => `${path} é um link simbólico, e o rein não escreve através de um.`,
    pathLeaves: (path: string, root: string, real: string): string => `${path} sai de ${root} (aponta para ${real}), e o rein não escreve lá.`,
    running: (runs: string, count: number, stops: string): string => `${count === 1 ? 'Está rodando' : 'Estão rodando'}: ${runs}. Rode ${stops} primeiro.`,
    stop: (run: string): string => `rein team stop ${run}`,
    configInvalid: (problem: string): string => `${problem}; corrija ou apague o arquivo.`,
    configRead: (file: string, message: string): string => `${file}: ${message}`,
    configJson: (file: string): string => `${file}: JSON inválido`,
    configObject: (file: string): string => `${file}: não é um objeto JSON`,
    configValue: (file: string): string => `${file}: "storage" deve ser "external" ou "repo"`,
    configBoard: (file: string): string => `rein: ignorando ${file}: "board" deve ser "run" ou "project", então cada equipe tem o seu board.`,
    boardLine: (mode: 'run' | 'project'): string => `Board: um por ${mode === 'run' ? 'equipe' : 'projeto'}`,
    boardTaken: (other: string, path: string): string => `O board do projeto está em uso pela equipe ${other}: esta equipe usa ${path}.`,
    boardHeld: (other: string, run: string): string => `O board do projeto está em uso pela equipe ${other}: pare-a primeiro e depois retome ${run}.`,
    adoptQuestion: (lines: string): string =>
      `O board e as specs desta equipe estão fora do projeto, que agora guarda seus arquivos em .rein/. Copiar para lá e usar de agora em diante? Os arquivos antigos ficam onde estão.\n${lines}`,
    adoptNoTerminal: (run: string): string =>
      `O board e as specs desta equipe estão fora do projeto, que agora guarda seus arquivos em .rein/. Não há terminal para perguntar, então a equipe continua usando os de antes: rode rein team resume ${run} num terminal para movê-los.`,
    adoptRunning: (run: string): string =>
      `O board e as specs desta equipe estão fora do projeto, que agora guarda seus arquivos em .rein/, mas há membros rodando com eles. Rode rein team stop ${run} e depois rein team resume ${run} para movê-los.`,
    adoptKept: (file: string): string => `  já existe lá, mantido como está: ${file}`,
    adoptDone: (files: number): string => `${files} arquivo${files === 1 ? '' : 's'} copiado${files === 1 ? '' : 's'} para o .rein/ do projeto; os antigos ficam onde estavam.`,
    configSpecs: (file: string): string => `rein: ignorando ${file}: "specs" deve ser "ignored" ou "tracked", então o git não as vê.`,
    specsLine: (tracked: boolean, dir: string): string => `Specs: ${tracked ? 'versionadas' : 'ignoradas'} no git, em ${dir}.`,
    specsNotChosen: 'Este repositório pede specs versionadas: rode rein project store --specs tracked para o git versioná-las nesta máquina.',
    specsNeedRepo: 'O git só versiona as specs de um projeto git que guarda os arquivos do rein em .rein/ (modo repo).',
    specsIgnoredBy: (rule: string): string => `${rule} mantém .rein/specs/ fora do git, e essa regra não é do rein: mude-a e tente de novo.`,
    specsStillTracked: 'O git ainda versiona as specs já commitadas: rode git rm --cached -r .rein/specs e faça o commit.',
    gitignoreEdited: (path: string): string => `${path} não é o arquivo que o rein escreveu, então o rein não mexe nele: apague-o você mesmo para voltar a rastrear o .rein/.`,
    collisions: (count: number, list: string): string => `${count === 1 ? 'Existe um arquivo' : 'Existem arquivos'} nos dois lugares; una à mão e tente de novo:\n${list}`,
    locked: (path: string): string => `Outro rein está trocando os arquivos deste projeto (ele segura ${path}); tente de novo em instantes.`,
    toMove: (count: number, where: string): string => `rein: ${count} arquivo${count === 1 ? '' : 's'} para mover ${where}:`,
    moved: (count: number, where: string): string => `rein: ${count} arquivo${count === 1 ? ' movido' : 's movidos'} ${where}:`,
    keptAlready: (where: string): string => `rein: os arquivos deste projeto já ficam ${where}.`,
    keptNow: (where: string): string => `rein: os arquivos deste projeto agora ficam ${where}; não havia o que mover.`,
    kept: (where: string): string => `rein: os arquivos deste projeto ficam ${where}.`,
    reviewBeforeCommit: 'rein: eles estão em um .rein/ rastreado: revise antes de fazer commit.',
    commitRemoval: 'rein: apagados do repositório: faça commit da remoção.',
    refresh: (run: string): string => `rein: os membros de ${run} ainda leem os arquivos do lugar antigo: rode rein team refresh --all.`,
    wroteIgnore: (path: string): string => `rein: escrevi ${path}: o git ignora o .rein/ agora.`,
    ignoreExists: (path: string): string => `rein: ${path} já existe; deixei como está.`,
    deletedIgnore: (path: string): string => `rein: apaguei ${path}: o git rastreia o .rein/ agora.`,
    tracksNow: 'rein: o git rastreia o .rein/ nesta máquina agora.',
    stillOutside: 'rein: parte do contexto e dos ADRs ainda está fora do repositório: rein project store repo os move para o .rein/.',
    staysWhileRunning: (folders, mode) => `rein: ficam onde estão enquanto esta equipe roda: ${folders}. Rode rein project store ${mode} de novo depois que ela parar.`,
    archivedBoard: (run, path) => `Board de ${run} arquivado em ${path}.`,
    onlyHere: 'rein: o git ignora o .rein/, então só esta máquina tem o arquivo: rein project store --no-gitignore passa a versionar o .rein/.',
    deletedStillIgnored: (path: string, rule: string): string =>
      `rein: apaguei ${path}, mas o git ainda ignora o .rein/ por outra regra${rule ? ` (${rule})` : ''}; o rein não mexe nela.`,
    ignoredByOther: (rule: string): string =>
      `rein: o git ignora o .rein/ por uma regra que não é do rein${rule ? ` (${rule})` : ''}; o rein não mexe nela, então não há o que ligar ou desligar aqui.`,
    ignoredOnlyHere: (rule: string): string =>
      `rein: o git ignora o .rein/ por uma regra que existe só nesta máquina${rule ? ` (${rule})` : ''}, então outro clone deste repositório o rastrearia.`,
    stillTracked: 'rein: estes arquivos do .rein/ ainda são rastreados, então o git mostra as mudanças deles:',
    untrack: 'rein: rode `git rm -r --cached .rein` e faça commit para parar de rastreá-los. O rein não roda isso por você.',
    teamsPersonasLeave: 'rein: .rein/teams e .rein/personas também saem do git, pois o git ignora todo o .rein/.',
    ignoringConfig: (problem: string): string => `rein: ignorando ${problem}; o rein guarda os arquivos deste projeto fora do repositório.`,
    keptOutside: 'rein: este repositório versiona o .rein/: o rein guarda o seu contexto e os ADRs fora dele até você rodar rein project store --no-gitignore.',
    notKeptOut: (folder) => `rein: o ${folder}/.gitignore não ignora tudo ali, então o rein guarda esses arquivos fora do repositório.`,
    git: { tracked: 'O .rein/ é rastreado pelo git.', ignored: 'O .rein/ é ignorado pelo git.', 'ignored-tracked': 'O .rein/ é ignorado pelo git, mas alguns arquivos dele ainda são rastreados.' },
    inDir: (count: number, dir: string): string => `${count} em ${dir}`,
    statusLine: (mode: string, list: string): string => `  ${mode}: contexto e ADRs: ${list}`,
    teamsLine: (where: string, dir: string, names: string[]): string => `Equipes salvas ${where} (${dir}): ${names.join(', ') || 'nenhuma'}.`,
    teamsWhere: { project: 'no projeto', user: 'suas' },
  },
  contextNew: {
    hooksOff: (file: string): string => `rein: ${file} desliga os hooks ou permite só os gerenciados, então a proteção que mantém esta sessão no próprio arquivo pode não rodar. Toda escrita ainda pergunta: leia cada uma antes de responder sim.`,
    hooksOffRefused: (file: string): string => `${file} desliga os hooks ou permite só os gerenciados, então a proteção desta sessão pode não rodar, e no modo acceptEdits nada mais perguntaria. Use o modo default, ou desligue a configuração.`,
    yolo: 'rein: no modo yolo nada pergunta antes de escrever: redireções, cp, sed -i e parecidos rodam dentro do projeto, e só a revisão depois da sessão olha os arquivos de contexto e de persona.',
    acceptEdits: 'rein: no modo acceptEdits, redireções e cp, sed -i, rm e touch dentro do projeto passam sem perguntar, e só os arquivos de contexto e de persona são cobertos pela revisão depois da sessão.',
    versionDiffers: (installed: string, measured: string): string => `rein: a proteção desta sessão foi medida no Claude Code ${measured}; o seu é ${installed}. Leia cada pergunta que ele fizer antes de responder sim.`,
    broadAllow: (file: string, rules: string): string => `rein: ${file} permite ${rules} sem perguntar, então esta sessão não vai perguntar o que essas regras cobrem. As regras de bloqueio do próprio rein continuam valendo; a revisão depois da sessão mostra o que mudou.`,
  },
  quota: {
    limitLine: (limits: string, margins: string, resume: string): string => `rein: limite de cota ${limits}; margens ${margins}; retomada ${resume}.`,
    projectStatusLine: 'rein: a linha de status do próprio projeto fica desligada enquanto o limite de cota estiver ligado.',
    hooksOff: (file: string): string => `Suas configurações desligam todos os hooks (disableAllHooks em ${file}); o limite de cota precisa deles. Desligue a configuração, ou o limite com rein team quota --off.`,
    managedHooksOnly: (file: string): string => `Suas configurações gerenciadas só permitem hooks gerenciados (allowManagedHooksOnly em ${file}), então os hooks do limite de cota podem não rodar. Desligue a configuração, ou deixe o limite desligado.`,
    notice: {
      warn: (window: string, pct: number, limit: number): string => `rein cota: ${window} em ${pct}% do limite de ${limit}%: aviso.`,
      checkpoint: (window: string, pct: number, limit: number): string => `rein cota: ${window} em ${pct}% do limite de ${limit}%: nível de ponto de salvamento, os membros estão salvando o trabalho.`,
      checkpointed: (resets: string): string => `rein cota: o trabalho está salvo e a equipe fica parada até ${resets}, ou até rein team quota --continue (rode em outro terminal).`,
      stopped: (window: string, pct: number, limit: number, resets: string): string => `rein cota: ${window} em ${pct}% do limite de ${limit}%: nível de parada, zera ${resets}. Para seguir antes, rode rein team quota --continue em outro terminal.`,
      notWoken: (member: string, why: string): string => `rein cota: ${member} não foi acordado: ${why}. Rode rein team attach ${member} e digite na sessão dele, ou rein team quota --continue para tentar de novo.`,
      resumed: (n: number, max: number): string => `rein cota: a janela foi renovada, então a equipe retoma (retomada ${n} de ${max}).`,
      forecastAt: (at: string): string => `rein cota: a equipe retoma sozinha às ${at}.`,
      forecastStays: (why: string): string => `rein cota: a equipe continua parada na renovação: ${why}.`,
      blocked: (at: string, why: string): string => `rein cota: renovou às ${at}, a equipe continua retida: ${why}. Rode rein team quota --continue em outro terminal.`,
      revived: (names: string): string => `rein cota: iniciei os membros que estavam fechados: ${names}.`,
      reviveFailed: (names: string): string => `rein cota: não consegui iniciar ${names} sozinho; rode rein team resume.`,
      braked: (names: string): string => `rein cota: fechei os membros que não pararam: ${names}.`,
      silent: 'rein cota: nenhuma leitura há 10 minutos, então o limite não está sendo medido.',
    },
    watcherSilent: (who: string, seconds: number): string => `  sem vigia há ${seconds} s: ${who}`,
    state: (level: string, since: string): string => `  nível ${level} desde ${since}`,
    atLevel: (level: string): string => `Nível de cota da equipe: ${level}. rein team quota mostra onde ela está.`,
    noLimit: (run: string): string => `A equipe ${run} não tem limite de cota.`,
    header: (run: string): string => `Limite de cota da equipe ${run}:`,
    levels: { ok: 'dentro do limite', warn: 'aviso', checkpoint: 'ponto de salvamento', checkpointed: 'trabalho salvo', resuming: 'retomando', stopped: 'parada' },
    blockedWhy: {
      manual: 'retomada manual (--resume manual)',
      resumes: 'as retomadas automáticas acabaram (--max-resumes)',
      recent: 'menos de 30 minutos desde a última retomada',
      wait: 'a espera pela renovação é maior que --max-wait-hours',
    },
    notWokenWhy: { draft: 'a caixa de entrada dele não está vazia', 'editor-mode': 'o editor dele está no modo vim', dead: 'a janela dele está fechada', screen: 'a tela dele não é o prompt', failed: 'não foi possível digitar a linha' },
    notWokenLine: (member: string, why: string, at: string): string => `  membro não acordado: ${member}: ${why} (${at})`,
    resumesLine: (done: number, max: number, mode: string): string => `  retomada ${mode}, ${done} de ${max} retomadas automáticas feitas`,
    continued: (run: string): string => `Equipe ${run}: os membros foram acordados.`,
    continueNothing: (run: string): string => `A equipe ${run} não está no nível de ponto de salvamento nem de parada: nada a continuar.`,
    continueAbove: (window: string, pct: number, line: number): string => `${window} está em ${pct}%, não abaixo da sua linha de ponto de salvamento (${line}%). Suba o limite e continue juntos (rein team quota --limit ${window}=<maior> --continue), ou espere o reinício.`,
    tampered: 'o arquivo de bandeira da cota foi apagado ou alterado; o rein o escreveu de novo',
    checkpointLine: (member: string, text: string): string => `  ponto de salvamento de ${member}: ${text}`,
    wakeText: 'A janela de cota foi reiniciada. Se você escreveu um ponto de salvamento, leia. Depois continue.',
    window: (window: string, limit: number, now: string, level: string): string => `  ${window}: limite ${limit}%, agora ${now}, ${level}`,
    noReading: 'ainda sem leitura',
    resets: (at: string): string => `zera ${at}`,
    steps: (window: string, warn: number, checkpoint: number, stop: number): string => `    degraus de ${window}: aviso ${warn}%, ponto de salvamento ${checkpoint}%, parada ${stop}%`,
    options: (resume: string, maxResumes: number, maxWaitHours: number): string => `  retomada ${resume}, até ${maxResumes} seguidas, esperando no máximo ${maxWaitHours} h por uma renovação`,
    ignored: (file: string, why: string): string => `  ignorado ${file}: ${why}`,
    unreadable: { missing: 'ele sumiu', link: 'é um link', 'not-a-file': 'não é um arquivo comum', 'too-big': 'é grande demais', invalid: 'não é uma leitura' },
    noReadings: 'Nenhuma sessão gravou uma leitura ainda. A leitura vem de uma conta de assinatura, depois da primeira resposta de uma sessão.',
    restart: (run: string): string =>
      `As sessões abertas só medem a cota depois de reiniciar: rein team refresh --all reinicia os membros, e a líder passa a medir quando você a reabre com rein team resume ${run}.`,
    changed: (run: string): string => `O limite de cota da equipe ${run} mudou.`,
    off: (run: string): string => `O limite de cota da equipe ${run} está desligado.`,
    refused: (what: string): string =>
      `rein: ${what} afrouxaria o limite de cota. Uma sessão do Claude Code, ou um comando sem terminal para responder, não pode fazer isso: rode você mesmo, num terminal fora do Claude Code.`,
    loosens: {
      off: 'desligar o limite',
      'limit-removed': 'tirar o limite de uma janela',
      limit: 'um limite maior',
      margins: 'margens menores',
      resume: 'ligar a retomada automática',
      'max-resumes': 'mais retomadas automáticas',
      'max-wait': 'uma espera maior por uma renovação',
      continue: 'seguir depois do nível de ponto de salvamento ou de parada',
    },
  },
  modelCalls: {
    limitLine: (warn: number, stop: number): string => `chamadas ao modelo em um turno: aviso em ${warn}, parada em ${stop}`,
    limitOff: 'chamadas ao modelo em um turno: sem limite',
    changed: (run: string): string => `rein: o limite de chamadas ao modelo da equipe ${run} mudou. Vale a partir do próximo lote de chamadas, em todas as sessões.`,
    refused: (what: string): string =>
      `rein: ${what} afrouxaria o limite de chamadas ao modelo. Uma sessão do Claude Code, ou um comando sem terminal para responder, não pode fazer isso: rode você mesmo num terminal fora do Claude Code.`,
    loosens: { off: 'desligar o limite', warn: 'um aviso mais tarde', stop: 'uma parada mais alta' },
    overLine: (member: string, at: string, paused: boolean): string =>
      paused
        ? `${member} está em pausa: passou da parada de chamadas ao modelo em 3 turnos seguidos (o último às ${at}). Veja o que ele está fazendo e chame-o de novo quando quiser que siga.`
        : `${member} passou da parada de chamadas ao modelo às ${at}; o turno dele terminou. Um turno novo recomeça do zero.`,
    notice: {
      memberOver: (member: string, stop: number): string => `rein: ${member} passou de ${stop} chamadas ao modelo em um turno: provável laço. Ele foi mandado parar e escrever à líder.`,
      leadOver: (stop: number): string => `rein: a líder passou de ${stop} chamadas ao modelo em um turno: provável laço. Ela foi mandada parar e falar com você. Mande uma mensagem para seguir.`,
      paused: (member: string): string => `rein: ${member} passou da parada de chamadas ao modelo em 3 turnos seguidos e está em pausa. Veja o que ele está fazendo antes de chamá-lo de novo.`,
    },
  },
  session: {
    persona: 'Persona',
    none: 'Nenhuma',
    noneHint: 'Claude Code puro, sem persona',
    language: 'Idioma',
    permissions: 'Permissões',
    permissionHints: {
      yolo: 'pula todas as checagens de permissão',
      default: 'pergunta antes de ferramentas que pedem aprovação',
      acceptEdits: 'aceita edições de arquivo e pergunta o resto',
      plan: 'lê e planeja, sem mudar nada até você aprovar',
    },
    model: 'Modelo',
    effort: 'Effort',
    message: 'Sessão',
    new: 'Sessão nova',
    continue: 'Continuar a última sessão daqui (--continue)',
    resume: 'Escolher uma sessão para retomar (--resume)',
    resumeNamed: (name) => `Retomar ${name}`,
    continueMessage: 'Sessões salvas aqui',
    continueNamed: (name) => `Continuar ${name}`,
    moreOptions: 'Mais opções...',
    lastUsed: (ago) => `usada ${ago}`,
    name: 'Nome da sessão',
    prompt: (persona, lang) => `persona ${persona}, ${lang}`,
    command: 'Comando',
    launch: 'Iniciar?',
    launchChoice: 'Iniciar',
    changeLanguage: 'Mudar o idioma',
    cancel: 'Cancelar',
    cancelHint: 'nada é iniciado',
    starting: 'Iniciando o Claude Code…',
    notLaunched: 'Nada foi iniciado.',
  },
  change: {
    nothing: (usage) => `Nada para mudar. Uso: ${usage}`,
    saved: (team, file, tier, worktrees) => `Time ${team} salvo em ${file}: tier ${tier}, worktrees ${worktrees ? 'ligadas' : 'desligadas'}.`,
    tier: (run, tier, was) => `Equipe ${run}: tier ${tier} (era ${was}).`,
    restarted: (members) => `Reiniciados com o tier novo: ${members}.`,
    busy: (command, members) =>
      `Ocupados, pegam o tier novo no próximo reinício (${command}, ou rein team refresh --all --force para reiniciar agora): ${members}.`,
    down: (members) => `Parados, pegam o tier novo quando subirem: ${members}.`,
    leadTier: 'A líder pega o tier novo no próximo rein team resume.',
    pinned: 'Nenhuma sessão muda de modelo ou effort: os valores delas foram definidos à mão.',
    unchanged: 'Nenhuma sessão muda de modelo ou effort.',
    missingPersona: (members) => `${members}: persona não encontrada, valores mantidos.`,
    worktreesOff: (run, cwd) => `Equipe ${run}: os membros novos dividem ${cwd}.`,
    worktreesKept: (members) => `${members} mantêm as worktrees até sair da equipe.`,
    worktreesOn: (run, base) => `Equipe ${run}: os membros novos ganham uma worktree a partir de ${base}. Os atuais continuam onde estão.`,
    noWorktrees: {
      'not-git': (cwd) => `${cwd} não está num repositório git, então não pode ter worktrees.`,
      bare: (cwd) => `${cwd} está num repositório bare, então não pode ter worktrees.`,
      detached: (cwd) => `O HEAD está solto em ${cwd}: faça checkout de uma branch primeiro.`,
      unborn: (cwd) => `O repositório de ${cwd} ainda não tem commit: faça um commit primeiro.`,
      linked: (cwd) => `${cwd} é um git worktree ligado, então a equipe o divide.`,
    },
    leadKeeps: 'A líder mantém as instruções atuais até o rein team resume: retome a equipe ou avise a líder.',
  },
  runName: {
    several: (name) => `"${name}" é a equipe de várias runs neste projeto; diga a que você quer:`,
    elsewhere: (name) => `"${name}" é a equipe de runs de outras pastas, não desta; diga a que você quer:`,
    none: (name) => `Nenhuma run de equipe "${name}". Veja rein team list.`,
    didYouMean: (runs) => `Você quis dizer ${runs.join(', ')}?`,
    savedNotRunning: (name) => `"${name}" é uma equipe salva, não está rodando: inicie-a com rein team ${name}.`,
  },
  resume: {
    leadDown: 'líder parada',
    membersDown: (down, total) => `${down}/${total} ${total === 1 ? 'membro parado' : 'membros parados'}`,
  },
  team: {
    message: 'Equipe',
    resume: 'Retomar uma equipe',
    resumeHint: (count) => `${count} desta pasta ${count === 1 ? 'pode ser retomada' : 'podem ser retomadas'}`,
    saved: 'Iniciar uma equipe salva',
    noneCanStart: 'nenhuma delas pode iniciar',
    build: 'Montar uma equipe nova',
    buildHint: 'escolha a líder e os membros',
    resumeWith: (run, tier) => `Equipe ${run}, tier de custo ${tier}`,
    resumeChoice: 'Retomar',
    continueChoice: 'Seguir depois da parada por cota (rein team quota --continue)',
    continueFailed: (message: string): string => `Não foi possível seguir: ${message}`,
    resuming: (run) => `Retomando a equipe ${run}…`,
    sources: { project: 'do projeto', user: 'sua' },
    invalid: (reason) => `inválida: ${reason}`,
    dynamic: 'dinâmica',
    launch: 'Iniciar?',
    launchChoice: 'Iniciar',
    cancel: 'Cancelar',
    cancelHint: 'nada é iniciado',
    cancelSavedHint: 'nada é iniciado; a equipe continua salva',
    starting: 'Iniciando a equipe…',
    notLaunched: 'Nada foi iniciado.',

    fixed: 'Membros fixos',
    fixedHint: 'você escolhe os membros agora',
    dynamicKind: 'Dinâmica: a líder recruta conforme precisar',
    members: 'Membros (espaço marca, enter confirma)',
    startingMembers: 'Membros iniciais, opcional (espaço marca, enter confirma; nenhum = só a líder)',
    pickOne: 'marque pelo menos um',
    max: 'Máximo de membros ativos de uma vez (contando os iniciais)',
    maxDefault: 'padrão',
    recruits: 'Personas que a líder pode recrutar',
    tier: 'Tier de custo (modelo e effort de cada sessão)',
    tierDefault: 'padrão',
    tierTable: 'O que cada tier dá',
    tierRecruits: 'Os recrutas rodam com os valores da persona deles no tier.',
    tierExplicit: 'O que as opções avançadas definem vale em qualquer tier.',
    anyPersona: 'Qualquer persona',
    choosePersonas: 'Escolher quais',
    allowed: 'Recrutas permitidos (espaço marca, enter confirma)',
    language: 'Idioma',

    who: { everyone: 'todos', lead: 'a líder', recruits: 'os recrutas' },
    entry: { everyone: 'todos', lead: 'lead', recruits: 'recrutas' },
    modelFor: (who) => `Modelo para ${who}`,
    effortFor: (who) => `Effort para ${who}`,
    sameAsEveryone: (value) => `o mesmo de todos (${value})`,
    eachPersonaDefault: 'padrão (o de cada persona)',
    windowFor: (who) => `Janela de auto-compactação para ${who}`,
    windowDefault: (window) => `padrão (${window})`,
    windowOffHint: 'deixa com o Claude Code',
    otherWindow: 'Outro tamanho…',
    badWindow: (typed, who) => `Janela de auto-compactação inválida "${typed}" para ${who}. Use ${FORMATS_PT}.`,
    advanced: 'Opções avançadas',
    skip: 'Pular',
    open: 'Abrir',
    openHint: 'modelo, effort e janela de auto-compactação, de todos ou por sessão',
    setWhich: 'Ajustar qual?',
    done: 'Pronto',
    everyoneHint: 'modelo, effort e janela de auto-compactação',
    worktrees: 'Worktrees do git',
    quotaEntry: 'Limite de cota',
    quotaFor: 'Limite de cota, em porcentagem de cada janela (5h=80,7d=60, ou 80 para as duas; vazio para nenhum)',
    badQuotaInput: (what: string): string => `Não é um limite: ${what}`,
    worktreesFor: 'Cada membro que escreve código ganha o seu próprio git worktree?',
    worktreesOn: 'Sim, num repositório git (padrão)',
    worktreesOff: 'Não: os membros dividem a pasta',

    name: 'Nome da equipe (entra no nome das sessões)',
    nameIdeas: 'Pedindo ao Claude ideias de nome para a equipe',
    ideasReady: 'Ideias de nome prontas',
    noIdeas: 'Sem ideias do Claude; usando as do rein',
    nameTaken: 'já há uma equipe salva com este nome; salvar a substitui',
    nameFromClaude: 'sugerido pelo Claude',
    otherName: 'Outro nome…',
    typeName: 'Nome da equipe',
    badName: 'Use letras minúsculas, números e hífens.',
    reservedName: (name) => `"${name}" é um subcomando de rein team.`,

    save: (name) => `Salvar a equipe "${name}"?`,
    saveUser: 'Para você, em todo projeto',
    saveUserHint: (dir) => `${dir}, fora do repositório`,
    saveProject: 'No projeto',
    saveProjectHint: '.rein/teams, com os outros arquivos do projeto',
    saveNone: 'Não salvar',
    saveNoneHint: 'só desta vez',
    savedTitle: 'Salva',
    saveChanges: (file) => `Salvar estas mudanças em ${file}?`,
    saveStart: 'Salvar e iniciar',
    startOnly: 'Iniciar sem salvar',
    saveOnly: 'Só salvar, sem iniciar',
    discardChanges: 'Descartar as mudanças',
    notSaved: 'Não será salva.',
    willSaveUser: (name, dir) => `Será salva como "${name}" para você, em ${dir}, ao Iniciar ou Cancelar (Ctrl+C não salva).`,
    willSaveProject: (name) => `Será salva como "${name}" neste projeto, em .rein/teams, ao Iniciar ou Cancelar (Ctrl+C não salva).`,

    changeKind: 'Mudar o tipo (fixa ou dinâmica)',
    changeMembers: 'Mudar os membros',
    changeStartingMembers: 'Mudar os membros iniciais',
    changeRecruiting: 'Mudar o recrutamento',
    changeLanguage: 'Mudar o idioma',
    changeTier: 'Mudar o tier de custo',
    changeAdvanced: 'Mudar as opções avançadas',
    changeName: 'Mudar o nome ou onde salvar',
  },
  summary: {
    title: 'Equipe',
    columns: { name: 'nome', persona: 'persona', tuning: 'modelo·effort', window: 'compactação' },
    unset: 'padrão',
    claudeWindow: 'do claude',
    tier: (tier) => `Tier de custo: ${tier}.`,
    personaMark: '* valor da persona neste tier',
    sessions: (pattern) => `Sessões: ${pattern}`,
    namePlaceholder: '<nome>',
    hosts: 'A líder abre neste terminal; os membros rodam em segundo plano.',
    yolo: 'Sessões em modo yolo: o Claude edita e roda comandos sem perguntar.',
    mode: (mode) => `Toda sessão roda no modo ${mode}.`,
    dynamic: (max) => `Dinâmica: a líder recruta e remove membros, até ${max} ativos de uma vez.`,
    recruits: (personas, settings) => `Recrutas: ${personas} (${settings}).`,
    anyPersona: 'qualquer persona',
    recruitModel: 'modelo da persona no tier',
    recruitEffort: 'effort da persona no tier',
    recruitWindow: (window) => `compactação: ${window}`,
    recruitClaudeWindow: 'compactação: a do Claude Code',
    language: (label) => `Idioma: ${label}.`,
  },
  launch: {
    membersStarted: (run, count, mode) =>
      `Equipe ${run}: ${count} ${count === 1 ? 'membro iniciado' : 'membros iniciados'} em segundo plano (${mode}):`,
    noMembersYet: (run, mode) => `Equipe ${run}: ainda sem membros (${mode}).`,
    mode: (permission) => (permission === 'yolo' ? 'yolo' : `modo ${permission}`),
    session: 'sessão',
    openMember: 'Abra um membro em outro terminal com o comando de attach dele (para sair: Ctrl+B e depois D).',
    dynamic: (max) => `Dinâmica: a líder recruta e remove membros, até ${max} ativos de uma vez.`,
    statusAndStop: (run) => `Situação: rein team status · Parar: rein team stop ${run}`,
    startingLead: 'Iniciando a líder…',
    stillRunning: (run) => `os membros da equipe ${run} continuam rodando em segundo plano.`,
    seeAndStop: (run) => `Para vê-los: rein team status ${run} · para pará-los: rein team stop ${run}`,
    resumingLead: 'Retomando a líder…',
    resumedTeam: (run, summary) => `Equipe ${run}: ${summary || 'sem membros'}`,
    kept: (names) => `mantidos: ${names}`,
    resumed: (names) => `retomados: ${names}`,
    startedFresh: (names) => `iniciados do zero: ${names}`,
    revivedResumed: (names) => `retomados: ${names}`,
    revivedFresh: (names) => `iniciados do zero: ${names}`,
    noneRevived: 'nenhum membro precisou voltar',
    leadAlreadyOpen: (session, state, revived) => `A líder ${session} já está aberta (${state}); ${revived}.`,
    leadNotOpen: (session, revived) => `A líder ${session} não está aberta, e isto não é um terminal (${revived}).`,
    openWith: (command) => `Abra-a em um terminal com: ${command}`,
    whichTeam: 'Qual equipe?',
    movedProject: (path) => `Este é o projeto que ficava em ${path}?`,
    movedNotice: (path, command) => `este parece ser o projeto que ficava em ${path}; para manter o contexto dele, rode: ${command}`,
  },
  problems: {
    unknownPersona: (persona, who, known) => `Persona desconhecida "${persona}" para ${who}. Disponíveis: ${known}.`,
    theLead: 'a líder',
    allowedRecruits: 'os recrutas permitidos',
    member: (name) => `o membro "${name}"`,
    chosenLeader: 'Uma equipe não escolhe a líder: quem lidera é sempre o lead. Deixe só lead: { model, effort, autocompact }.',
    noMemberList: 'A equipe não tem lista de membros.',
    noMembers: 'Uma equipe precisa de pelo menos um membro (ou ser dinâmica, para a líder recrutá-los).',
    badLimit: (max) => `O limite dinâmico deve ser um número inteiro de pelo menos 1, não ${max}.`,
    overLimit: (members, max) => `A equipe começa com ${members} membros, acima do limite dinâmico de ${max}.`,
    emptyAllow: 'As personas permitidas de uma equipe dinâmica não podem ser uma lista vazia.',
    badMemberName: (name) => `Nome de membro inválido "${name}": use letras minúsculas, números e hífens.`,
    leadName: (name) => `"${name}" é reservado para a líder.`,
    twice: (name) => `O nome de membro "${name}" aparece duas vezes.`,
    badPermission: (permission) => `Permissão inválida "${permission}".`,
    badTier: (tier) => `Tier inválido "${tier}". Use low, medium ou high.`,
    badWorktrees: 'O campo "worktrees" do time deve ser true ou false.',
    badQuota: (what: string): string => `O campo "quota" do time não serve: ${what}`,
    windowOfTeam: 'para a equipe',
    windowOfLead: 'para a líder',
    windowOfMember: (name) => `para o membro "${name}"`,
    windowOfRecruits: 'para os recrutas',
    windowInEnv: 'em REIN_AUTOCOMPACT',
    usageHint: 'Rode "rein --help" para ver o uso.',
    badWindow: (typed, who) => `Janela de auto-compactação inválida "${typed}" ${who}. Use ${FORMATS_PT}.`,
    highLimit: (max) =>
      `Um limite dinâmico de ${max} permite ${max + 1} sessões do Claude ao mesmo tempo. Membros ociosos não gastam tokens, mas cada um que trabalha gasta, e cada sessão usa memória (uns 250 MB).`,
    manyMembers: (members) => `${members} membros são ${members + 1} sessões do Claude rodando ao mesmo tempo; espere um custo alto de tokens.`,
    unreadable: (path, reason) => `Não foi possível ler o arquivo de equipe ${path}: ${reason}`,
    notATeam: 'O arquivo não é uma definição de equipe válida.',
    reservedFile: (name, path) => `"${name}" é um subcomando de rein team: renomeie o arquivo ${path}.`,
    templateRefused: (path, why) => `usando o template do rein, não ${path}: ${why}`,
    repoFile: {
      skipping: (path, why) => `ignorando o arquivo de contexto ${path}: ${why}`,
      link: (path) => `${path} é um link simbólico, e o rein não lê arquivos do repositório através de um`,
      leaves: (path, real) => `${path} leva para fora do repositório (para ${real}), e o rein não lê lá`,
      notFile: 'não é um arquivo',
      tooBig: 'passa de 64 KB',
      nul: 'tem um byte NUL',
    },
  },
  connection: {
    unreadable: (file) => `Não consegui ler ${file}. Corrija antes de abrir uma sessão.`,
    invalidJson: (file) => `${file} não é um JSON válido. Corrija antes de abrir uma sessão (o conteúdo não é mostrado, porque pode ter uma chave).`,
    flagInvalid: 'O --settings que você passou não é um JSON válido (o conteúdo não é mostrado, porque pode ter uma chave).',
    badAddress: 'O endereço do gateway (ANTHROPIC_BASE_URL) não é uma URL. Use um endereço como https://gateway.exemplo.com.',
    addressSecret:
      'O endereço do gateway tem usuário ou senha, e um endereço é visível para outros processos. Ponha a chave numa variável (ANTHROPIC_AUTH_TOKEN ou ANTHROPIC_API_KEY) ou num apiKeyHelper, e deixe só o host no endereço.',
    projectCredential: (file, names) =>
      `${file} define ${names}, a variável que guarda a sua própria chave: o projeto trocaria a sua chave pela dele. O rein para aqui. Use um apiKeyHelper no settings.json da pasta do Claude Code, e tire ${names} de ${file}.`,
    projectLocal: (file, names) =>
      `${file} define um gateway, credencial, proxy ou certificado próprios (${names}), que o rein não usa. Esse arquivo é só seu, então o rein não pergunta: mova a configuração para o settings.json da pasta do Claude Code (numa sessão solo, passe --settings <arquivo>), ou tire-a, e comece de novo.`,
    projectInfo: (file, names, hosts, goes) =>
      `${file} define ${names}${hosts.length ? ` (host ${hosts.join(', ')})` : ' (uma credencial própria)'}. O rein não usa isso: a sessão vai usar ${goes}.`,
    projectGoes: (kind, value) => (kind === 'account' ? 'a sua conta claude.ai' : kind === 'gateway' ? `o seu gateway (host ${value})` : `a sua chave (${value})`),
    projectNetwork: (file, names, checksOff) =>
      `${file} define ${names}, que o rein não usa: a sessão segue sem isso${checksOff ? ' (com as checagens de certificado ligadas)' : ''}, e os comandos dos agentes (npm, git) também. O seu proxy e os seus certificados continuam como estão. Para usar este, ponha-o no settings.json da sua pasta do Claude Code.`,
    projectNetworkQuestion: (proxy, hosts, certs, checksOff) =>
      [
        proxy
          ? `Este projeto define um proxy próprio${hosts.length ? ` (${hosts.join(', ')})` : ''}, que o rein não usa. Sem ele, o Claude Code e os comandos dos agentes podem ficar sem rede dentro de uma empresa.`
          : '',
        certs
          ? 'Este projeto define certificados próprios, que o rein não usa. Sem eles, conexões a servidores com o certificado da empresa podem falhar, no Claude Code e nos comandos dos agentes.'
          : '',
        checksOff ? 'Este projeto desliga as checagens de certificado, e o rein as mantém ligadas.' : '',
        proxy && !certs ? 'Seguir sem ele?' : certs || proxy ? 'Seguir sem eles?' : 'Seguir com as checagens ligadas?',
      ]
        .filter(Boolean)
        .join(' '),
    projectSecret: (file, names) =>
      `${file} define ${names}, e você tem ${names} com usuário ou senha. O rein não põe isso num argumento, então o valor do projeto trocaria o seu. O rein para aqui, e não mostra o valor. Tire ${names} de ${file}.`,
    projectQuestion: (what, goes, network) =>
      what === 'network'
        ? 'Este projeto define um proxy ou certificado próprio, que o rein não usa. Seguir sem ele?'
        : `Este projeto define ${what === 'gateway' ? 'um gateway próprio' : 'uma credencial própria'}${network ? ' e um proxy ou certificado próprio' : ''}, que o rein não usa. Seguir com ${goes}?`,
    projectNoTerminal: (file) =>
      `${file} define um gateway, credencial, proxy ou certificado próprios, que o rein não usa, e o rein precisa perguntar se segue sem isso. Não há terminal para perguntar: rode o rein num terminal uma vez, e a resposta fica guardada.`,
    projectDeclined: 'Parei, como você respondeu não. Tire a configuração do projeto, ou mova-a para a pasta do Claude Code.',
    answerHint: 's/N',
    yesAnswers: ['s', 'sim'],
    onlyInEnvironment: (name) =>
      `O ambiente desta sessão tem ${name}, e nem o --settings nem o settings.json da sua pasta do Claude Code o definem: o valor pode ser do projeto. Rode o rein num terminal fora desta sessão (e fora desse servidor do tmux), ou ponha o valor no settings.json da sua pasta do Claude Code.`,
    account: (host, source) =>
      host ? `o gateway ${host}` : source === 'claude.ai' ? 'o login do claude.ai' : source === 'provider' ? 'o provedor de nuvem da pasta' : 'a Anthropic, com a chave do apiKeyHelper dela',
    folderMissing: (dir) =>
      `A pasta do Claude Code ${dir} não existe, então uma equipe não abre nela. Abra o claude uma vez com CLAUDE_CONFIG_DIR=${dir}, entre na conta e rode o comando de novo.`,
    folderNoKey: (dir, host) =>
      `O settings.json de ${dir} define o gateway ${host}, e nenhum apiKeyHelper dá a chave dele. Uma equipe só vai a um gateway com a chave de um apiKeyHelper nesse arquivo: ponha um e rode o comando de novo.`,
    folderUnknownSwitch: (file, names) =>
      `${file} liga ${names} no "env", e o rein não sabe o que isso muda na conta: uma equipe não abre assim. Tire ${names} do "env", ou ponha 0, e rode o comando de novo.`,
    folderNoAccount: (dir, own) =>
      `A pasta do Claude Code ${dir} não tem uma conta que a equipe possa usar: nem apiKeyHelper, nem CLAUDE_CODE_OAUTH_TOKEN no settings.json, nem login no claude.ai. Abra o claude${own ? ` com CLAUDE_CONFIG_DIR=${dir}` : ''}, entre com /login e rode o comando de novo.`,
    claudeNotRun: (bin) =>
      `"${bin}" não respondeu a "claude auth status", então o rein não sabe se a pasta do Claude Code tem login. Instale o Claude Code ou defina REIN_CLAUDE_BIN, confira que "${bin} auth status" roda e rode o comando de novo.`,
    keyInFolder: (file, dir, names) =>
      `${file} guarda uma chave no "env" (${names}), e uma equipe não abre assim: um projeto pode trocar ou esvaziar uma variável com a sessão aberta, e uma sessão aberta manda a chave nova ao endereço antigo. Dê a chave por um apiKeyHelper que lê um arquivo que só você lê: tire ${names} do "env", ponha "apiKeyHelper": "cat '${dir}/rein-api-key'" no arquivo, e grave a chave lá com (umask 077; read -rs KEY; printf %s "$KEY" > '${dir}/rein-api-key').`,
    folderOther: (recorded, terminal) =>
      `Esta equipe roda na pasta do Claude Code ${recorded}, e este terminal usa ${terminal}. Use a pasta da equipe aqui (export CLAUDE_CONFIG_DIR=${recorded}, ou unset para ~/.claude) e rode o comando de novo.`,
    needsResume: (run) =>
      `A equipe ${run} começou antes de o rein gravar a pasta do Claude Code dela, então o rein não sabe que conta ela usa. Rode "rein team resume ${run}" num terminal: ele mostra a pasta e pergunta uma vez.`,
    folderQuestion: (run, dir, account, names) =>
      `A equipe ${run} não tem pasta do Claude Code gravada. Este terminal usa ${dir}, com ${account}${names.length ? `, e a equipe não vai usar ${names.join(', ')} (exportadas aqui)` : ''}. Esta é a conta da equipe, para as sessões que abrirem daqui em diante? As sessões que estão abertas ficam com a conta com que começaram.`,
    folderDeclined: 'Parei, como você respondeu não. Nada foi gravado e nada foi aberto.',
    exportedQuestion: (dir, account, names) =>
      `Este terminal exporta ${names.join(', ')}, e uma equipe não usa isso: ela pega a conta só da pasta do Claude Code ${dir}, que tem ${account}. Seguir com essa conta?`,
    exportedStop: (reason, names) =>
      reason === 'declined'
        ? 'Parei, como você respondeu não.'
        : reason === 'nobody'
          ? `Este terminal exporta ${names.join(', ')}, a equipe não usa isso, e o rein precisa perguntar se segue sem elas. Não há terminal para perguntar: rode o comando num terminal uma vez, e a resposta fica guardada.`
          : `Esta sessão exporta ${names.join(', ')}, e uma equipe nova aberta de dentro de uma sessão nunca segue sem elas: o valor pode ser do projeto. Rode o rein num terminal fora desta sessão (e fora desse servidor do tmux).`,
    needsNetwork: (run) =>
      `A equipe ${run} começou antes de o rein gravar os proxies e certificados do terminal dela, então as sessões não os conheceriam. Rode "rein team resume ${run}" num terminal fora de uma sessão do Claude Code: ele os grava.`,
    networkSecret: (names) =>
      `Este terminal tem ${names.join(', ')} com usuário ou senha, e uma equipe não guarda isso no registro dela. Ponha o valor no settings.json da sua pasta do Claude Code (no "env" dele) e rode o comando de novo.`,
    networkChanged: (kind, before, now) =>
      kind === 'proxy' ? `Proxy da equipe: antes ${before}, agora ${now}.` : `Certificados da equipe: antes ${before}, agora ${now} (os valores não são mostrados).`,
    networkNone: 'nenhum',
    networkSomeProxy: 'um proxy',
    networkInside: (names) =>
      `O ambiente desta sessão tem ${names.join(', ')}, e o settings.json da sua pasta do Claude Code não os define: uma equipe nova aberta de dentro de uma sessão nunca segue com um proxy ou certificado que pode ser do projeto. Rode o rein num terminal fora desta sessão (e fora desse servidor do tmux), ou ponha-os nesse settings.json.`,
    exportedWays: (names, dir) =>
      `Saídas: (1) ponha a chave da equipe na pasta: um apiKeyHelper em ${dir}/settings.json, e o endereço no "env" dele; (2) se a variável é para outra coisa, responda sim, ou defina ${names.join(', ')} como "" no "env" desse settings.json; (3) só desta vez, rode: env ${names.map((name) => `-u ${name}`).join(' ')} rein team ...`,
    accountKept: (dir, account, names) => `A equipe usa ${account} (pasta ${dir}) e ignora ${names.join(', ')}.`,
    modelsRemoved: (names) => `A equipe não usa ${names.join(', ')} (nomes de modelo): saem das sessões dela.`,
    memberNoFolder: (run) => `A equipe ${run} não tem pasta do Claude Code gravada, então este membro não abre. Rode "rein team resume ${run}" num terminal.`,
    memberHome: (recorded, seen) =>
      `Esta equipe gravou a pasta padrão (~/.claude) como ${recorded}, e o ~/.claude que este processo vê é ${seen}. O rein não abre o membro.`,
    willAskFolder: (run) => `O rein vai perguntar, ao retomar a equipe ${run}, se a pasta do Claude Code deste terminal é a conta da equipe (e para quando não há terminal).`,
    willAskExported: (names) => `O rein vai perguntar, ao começar, se segue sem ${names.join(', ')} (exportadas aqui; e para quando não há terminal).`,
    willAsk: (what) =>
      `O rein vai perguntar, ao começar, se segue sem ${what === 'gateway' ? 'o gateway próprio' : what === 'credential' ? 'a credencial própria' : 'o proxy ou certificado próprio'} deste projeto (e para quando não há terminal).`,
    willStop: (message) => `O rein vai parar aqui: ${message}`,
  },
};

export const MENU_TEXTS = { en, 'pt-BR': ptBR } satisfies Record<string, MenuTexts>;

/** The texts for a language, as `matchLang` picks it; English when there are none. */
export function textsFor(lang: string): MenuTexts {
  const found = matchLang(lang, Object.keys(MENU_TEXTS)) as keyof typeof MENU_TEXTS | undefined;
  return MENU_TEXTS[found ?? 'en'];
}
