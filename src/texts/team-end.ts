/** Ending a team: stop, sweep, prune and remove, in both languages; `menu-texts.ts` joins the subjects (ADR 0009). */

export const teamEndEn = {
  /** What `rein team stop` ends with. */
  stopTeam: {
    /** The whole team stopped: the lead, when it was, and the members. */
    all: (run: string, lead: boolean, members: number): string => {
      const who = [...(lead ? ['the lead'] : []), ...(members ? [`${members} member${members === 1 ? '' : 's'}`] : [])];
      return who.length ? `Team ${run} is stopped: ${who.join(' and ')}.` : `Team ${run} is stopped.`;
    },
    /** Sessions of it run where rein does not find them. */
    goesOn: (run: string, names: string): string => `Team ${run} is NOT stopped: still running: ${names}.`,
    elsewhere: (folder: string): string => `rein did not find their sessions in the tmux of this terminal: they are in another tmux server, or in a terminal, where they were opened (folder ${folder}).`,
    stopThere: 'To stop them, type this in the terminal or the tmux where the team was started:',
    leadStopped: 'The lead is stopped.',
    /** Some of it was left running, which is said too. */
    stopped: (count: number, run: string): string => `Stopped ${count} member session${count === 1 ? '' : 's'} of team ${run}.`,
    leadStillUp: 'The lead is still running in tmux. End it from your own terminal:',
    /** A lead rein did not put in a tmux session of its own is the person's to close. */
    butLead: (run: string, members: number): string => {
      const ended = `${members} member${members === 1 ? '' : 's'} stopped`;
      const counted = members ? `: ${ended}` : '';
      return `Team ${run} is stopped, except for its lead${counted}.`;
    },
    leadOpen: (folder: string): string => `The lead is still open. It runs outside rein's tmux sessions, so rein does not close it: it is in the terminal, the pane of your own tmux or another tmux server, where you started it (folder ${folder}).`,
    leadClose: 'To end it, type this in the lead:',
    already: (run: string): string => `Team ${run} is already stopped.`,
    resume: 'To resume this team, with its conversations:',
    newer: (run: string): string => `run ${run} was written by a newer rein; stopped its sessions without updating the record`,
    notMarked: (why: string, run: string): string => `${why} The sessions are being stopped, but ${run} is not marked stopped.`,
  },
  /** What the sweep says of each member's worktree: at `rein team sweep`, `stop`, `remove`, `prune` and `resume`. */
  sweep: {
    newer: (run: string): string => `run ${run} was written by a newer rein; its worktrees were not swept`,
    /** What is left of a member's worktree when its start failed. */
    undoKept: (member: string, path: string, branch: string, why: string): string => `${member}: kept ${path} and branch ${branch}: ${why}`,
    undoFolderGone: 'its folder is not available',
    undoHoldsWork: (kind: string): string => `it holds work (${kind})`,
    undoKeptFolder: (member: string, path: string, why: string): string => `${member}: kept ${path}: ${why}`,
    undoFailed: (member: string, path: string, why: string): string => `${member}: could not remove ${path}: ${why}`,
    nothing: (run: string): string => `Team ${run} has no worktrees to sweep.`,
    commits: (count: number, base: string): string => `${count} commit${count === 1 ? '' : 's'} not in ${base}`,
    content: (base: string): string => `content not in ${base}`,
    changed: (count: number): string => `${count} changed file${count === 1 ? '' : 's'}`,
    submodules: (count: number, names: string): string => `${count} submodule${count === 1 ? '' : 's'} checked out (${names})`,
    head: (commit: string | undefined, branch: string): string => `HEAD at ${commit ?? 'another commit'}, not on ${branch}`,
    unconfirmed: (on: string): string => {
      const where = on ? `on ${on}` : 'on no branch';
      return `it is ${where}, outside rein's own folders or not on the member's branch, so --discard deletes it only after a yes in a terminal`;
    },
    gone: 'its worktree is gone; rein team resume or add creates it again',
    unreadable: (code: string): string => `rein cannot look at it (${code}), so its worktree and branch stay`,
    badMount: "the mount point in the run record is not a path, so its worktree and branch stay; if that disk is gone for good, --discard drops them",
    unmounted: (mount: string): string => `nothing is mounted at ${mount}, so its worktree and branch stay; if that disk is gone for good, --discard drops them`,
    filesStay: 'its files were not deleted: they stay on that disk',
    sessionOpen: 'its session is still open',
    resumed: 'its run was resumed or stopped while the sweep ran; the worktree is as it was',
    memberChanged: 'its member was removed or brought back while the sweep ran; the worktree is as it was',
    lateCommit: 'a commit made while the sweep ran',
    branchKeeps: 'its worktree is removed, its branch keeps the commit; rein team resume or add recreates the worktree',
    changedMeanwhile: 'it changed while the sweep ran',
    submoduleLeaving: (member: string): string =>
      `first commit and push what the submodule holds; then rein team remove ${member} --discard (or rein team prune --discard) deletes the worktree, and what was not pushed with it`,
    submoduleStays: (member: string): string =>
      `to free it, ask ${member} to commit and push what the submodule holds, then empty the submodule's folder there, keeping the folder; this deletes what was not pushed`,
    place: (path: string, branch: string): string => `${path} on ${branch}`,
    keptAsIs: (member: string, note: string | undefined, where: string): string => `${member}: kept (${note}) in ${where}`,
    notChanged: 'not changed',
    keptWork: (member: string, leaving: boolean, detail: string, where: string): string => `${member}: kept ${leaving ? 'unmerged work' : 'in progress'} (${detail}) in ${where}`,
    takeWork: (base: string, branch: string): string => `to take its commits into ${base}: git merge ${branch}`,
    /** The parts of a message of what a sweep did (ADR 0032): `rein team stop`, `remove` and `sweep`. */
    checked: (run: string): string => `Checked the folders of team ${run}.`,
    inBase: (names: string, base: string): string => `All the work of ${names} is already in ${base}.`,
    removedFolders: (count: number, base: string): string =>
      count === 1 ? `1 folder whose work is already in ${base} was removed.` : `${count} folders whose work is already in ${base} were removed.`,
    notInBase: (count: number, base: string, unchecked: boolean): string => {
      const who = count === 1 ? '1 member has' : `${count} members have`;
      const or = unchecked ? ', or that rein could not check' : '';
      return `${who} work that is not in ${base}${or}. None of it was deleted.`;
    },
    untouched: (count: number): string => (count === 1 ? 'rein did not change the folder of 1 member.' : `rein did not change the folders of ${count} members.`),
    folder: (path: string): string => `Its folder is ${path}`,
    folders: (path: string): string => `Their folders are in ${path}`,
    merge: (base: string, others: boolean, changed: boolean): string => {
      const also = others ? ', and the same for the others' : '';
      const stay = changed ? ' (changed files stay in their folders)' : '';
      return `To merge the commits into ${base}, run this while on ${base}${also}${stay}:`;
    },
    keep: (names: string, count: number): string =>
      count === 1 ? `To keep the commit of ${names} even after its folder is removed:` : `To keep the commits of ${names} even after their folders are removed:`,
    keepFirst: 'To keep such a commit even after its folder is removed, and the same for the others:',
    goOn: (member: string): string => `To let ${member} go on:`,
    onBranch: (commit: string, name: string): string => `commit ${commit}, on branch ${name}`,
    inTag: (commit: string, name: string): string => `commit ${commit}, in tag ${name}`,
    onNoBranch: (commit: string): string => `commit ${commit}, on no branch`,
    unchecked: (commit: string | undefined, base: string): string => {
      const which = commit === undefined ? 'another commit' : `commit ${commit}`;
      return `${which}, rein could not check if it is in ${base}`;
    },
    inProgress: (work: string): string => `in progress: ${work}`,
    resetRow: (base: string): string => `reset to ${base}: its work is merged`,
    unchangedRow: (base: string): string => `already up to date with ${base}`,
    removedRow: (note: string): string => `folder and branch removed; ${note}`,
    discardedRow: (work: string | undefined): string => (work ? `folder and branch deleted, with ${work}` : 'folder and branch deleted'),
    busyRow: 'its work is merged, but it is working: a later rein team sweep resets it',
    stuckRow: 'its work is merged, but its process is stopped: a later rein team sweep resets it',
    reset: (member: string, base: string): string => `${member}: reset to ${base} (merged); its worktree stays`,
    unchanged: (member: string, base: string): string => `${member}: already at ${base}`,
    removed: (member: string): string => `${member}: removed its worktree and branch (merged)`,
    discarded: (member: string, work: string | undefined, where: string): string => {
      const held = work ? ` with ${work}` : '';
      return `${member}: discarded its worktree and branch${held} (${where})`;
    },
    busy: (member: string): string => `${member}: merged, but busy; a later sweep resets it`,
    stuck: (member: string, pid: number): string => `${member}: merged, but stuck (its process is stopped): kill -CONT ${pid} lets it go on, and a later sweep resets it`,
  },
  /** The lines, the picker and the question of `rein team prune`. */
  prune: {
    /** The question of `rein team prune`, part by part (ADR 0032). */
    toDelete: (count: number): string => (count === 1 ? '1 team to delete for good:' : `${count} teams to delete for good:`),
    stillResumes: (version: string): string => `rein ${version} can still resume it`,
    afterThis: (count: number): string => `After this, no version of rein can resume ${count === 1 ? 'it' : 'them'}.`,
    closes: (count: number): string => {
      const sessions = count === 1 ? 'tmux session whose program has' : 'tmux sessions whose programs have';
      return `rein also closes ${count} ${sessions} exited.`;
    },
    whatStays: (boards: boolean): string => `Kept: specs, team notes, conversations, safe copies${boards ? ', archived task boards' : ''}.`,
    workKept: 'A team with work that is not merged or not committed is not deleted.',
    workDeleted: 'Work that is not merged or not committed is deleted too.',
    deleteThem: (count: number): string => (count === 1 ? 'Delete this team?' : `Delete these ${count} teams?`),
    /** What is said after a deletion, about the safe copies. */
    copiesStay: 'Team notes and safe copies stay.',
    noResume: 'rein team resume no longer works for a deleted team.',
    seeCopies: 'To see the safe copies of a deleted team:',
    restoreCopy: 'To bring a file back from one:',
    stopFirst: (run: string): string => `rein team stop ${run} first`,
    isUp: (hint: string): string => `running: ${hint}`,
    states: { stopped: 'stopped', resumable: 'resumable', running: 'running', older: 'older' },
    dead: (count: number): string => `${count} dead session${count === 1 ? '' : 's'}`,
    members: (count: number): string => `${count} member${count === 1 ? '' : 's'}`,
    and: ' and ',
    worktreesOf: (names: string): string => `the worktrees of ${names}`,
    byHand: (what: string): string => `. If the project is gone for good, delete ${what} by hand first`,
    projectAway: (folder: string, run: string, hand: string): string =>
      `the project folder ${folder} is not found, and its disk may only be away; rein team prune --discard ${run} deletes it, with work that is not merged${hand}`,
    branches: (run: string): string => `the branches rein/${run}/*`,
    leftBehind: (run: string, left: string): string => `${run} left ${left}: remove by hand what you no longer need (git worktree list, git worktree remove, git branch -D)`,
    dryRunning: (run: string): string => `${run} is running: skipped`,
    dryNewer: (run: string): string => `${run} was written by a newer rein: skipped`,
    dryAway: (run: string, why: string): string => `${run} is skipped: ${why}`,
    drySkipped: 'is skipped',
    dryHolds: (names: string): string => `holds work in worktrees: skipped (${names}); rein team prune --discard drops it`,
    closing: (ids: string): string => `, closing ${ids}`,
    wouldDelete: (what: string): string => `Would delete ${what}`,
    notClosed: (id: string, how: string): string => `could not close ${id} (close it with ${how})`,
    notRunFolder: (run: string): string => `it is not <project>/.rein/runs/${run}`,
    leftInPlace: (dir: string, why: string): string => `left ${dir} in place: ${why}`,
    resumedMeanwhile: (run: string): string => `${run} was resumed meanwhile; kept`,
    keptUp: (run: string, up: string): string => `${run} is ${up}; kept`,
    keptNewer: (run: string): string => `${run} was written by a newer rein, so it is kept; upgrade rein to prune it`,
    kept: (run: string, why: string): string => `${run} kept: ${why}`,
    holdsWork: (names: string, run: string): string => `its worktrees hold work (${names}); merge it, or run rein team prune --discard ${run}`,
    /** Nothing to merge: what keeps the team is where the folder is. `run` is left out when the way was said already. */
    offBranch: (names: string, count: number, run: string | undefined): string => {
      const what = count === 1 ? `the folder of ${names} is not on its branch` : `the folders of ${names} are not on their branches`;
      const way = count === 1 ? 'it' : 'them';
      return run === undefined ? what : `${what}; to delete ${way} with the team, run rein team prune --discard ${run}`;
    },
    leftAsIs: (names: string, count: number): string => `rein did not change the ${count === 1 ? 'folder' : 'folders'} of ${names}`,
    deleted: (run: string, closed: readonly string[]): string => {
      const also = closed.length ? ` and closed ${closed.join(', ')}` : '';
      return `Deleted team ${run}${also}.`;
    },
    busy: (run: string): string => `${run} is busy (another rein holds its lock); try again`,
    noRuns: 'No team to delete.',
    noRunsHere: 'No team to delete in this folder.',
    pick: 'Teams to delete (space selects, enter confirms)',
    nothingDeleted: 'Nothing deleted.',
  },
  /** What `rein team remove` says of the member and its session. */
  removeMember: {
    elsewhere: (member: string): string => `The session of ${member} is still running: rein did not find it in the tmux of this terminal. It is in another tmux server, or in a terminal, where it was opened: close it there.`,
    wasRunning: (member: string, run: string): string => `${member} had been removed from team ${run}, and its session was still running: stopped.`,
    removed: (member: string, run: string): string => `Removed ${member} from team ${run}.`,
    alreadyRemoved: (member: string, run: string): string => `${member} had already been removed from team ${run}.`,
    notStopped: (member: string, why: string): string => `${member} was not stopped: ${why}`,
    broughtBack: (member: string): string => `${member} was brought back meanwhile, so its session was not stopped.`,
    messagesLeft: (why: string): string => `the team's messages were left as they are: ${why}`,
    notLookedFor: (member: string, why: string): string => `${member}: what it may have left running was not looked for: ${why}`,
  },
};

export const teamEndPt: typeof teamEndEn = {
  stopTeam: {
    all: (run, lead, members) => {
      const who = [...(lead ? ['a líder'] : []), ...(members ? [members === 1 ? '1 membro' : `${members} membros`] : [])];
      return who.length ? `A equipe ${run} foi encerrada: ${who.join(' e ')}.` : `A equipe ${run} foi encerrada.`;
    },
    goesOn: (run, names) => `A equipe ${run} NÃO foi encerrada: ainda rodando: ${names}.`,
    elsewhere: (folder) => `O rein não encontrou as sessões deles no tmux deste terminal: estão em outro servidor tmux, ou num terminal, onde foram abertas (pasta ${folder}).`,
    stopThere: 'Para encerrá-los, digite isto no terminal ou no tmux em que a equipe foi iniciada:',
    leadStopped: 'A líder foi encerrada.',
    stopped: (count, run) => (count === 1 ? `1 sessão de membro da equipe ${run} encerrada.` : `${count} sessões de membros da equipe ${run} encerradas.`),
    leadStillUp: 'A líder continua rodando no tmux. Encerre-a no seu próprio terminal:',
    butLead: (run, members) => {
      const ended = members === 1 ? '1 membro encerrado' : `${members} membros encerrados`;
      const counted = members ? `: ${ended}` : '';
      return `A equipe ${run} foi encerrada, menos a líder${counted}.`;
    },
    leadOpen: (folder) => `A líder continua aberta. Ela roda fora das sessões tmux do rein, então o rein não a fecha: está no terminal, no painel do seu tmux ou em outro servidor tmux, onde você a abriu (pasta ${folder}).`,
    leadClose: 'Para encerrá-la, digite isto na líder:',
    already: (run) => `A equipe ${run} já está parada.`,
    resume: 'Para retomar esta equipe, com as conversas:',
    newer: (run) => `a equipe ${run} foi gravada por um rein mais novo; as sessões dela foram paradas sem atualizar o registro`,
    notMarked: (why, run) => `${why} As sessões estão sendo paradas, mas ${run} não foi marcada como parada.`,
  },
  sweep: {
    newer: (run) => `a equipe ${run} foi gravada por um rein mais novo; as worktrees dela não foram limpas`,
    undoKept: (member, path, branch, why) => `${member}: ${path} e a branch ${branch} foram mantidas: ${why}`,
    undoFolderGone: 'a pasta não está disponível',
    undoHoldsWork: (kind) => `há trabalho ali (${kind})`,
    undoKeptFolder: (member, path, why) => `${member}: ${path} foi mantida: ${why}`,
    undoFailed: (member, path, why) => `${member}: não foi possível remover ${path}: ${why}`,
    nothing: (run) => `A equipe ${run} não tem worktrees para limpar.`,
    commits: (count, base) => (count === 1 ? `1 commit fora de ${base}` : `${count} commits fora de ${base}`),
    content: (base) => `conteúdo fora de ${base}`,
    changed: (count) => (count === 1 ? '1 arquivo alterado' : `${count} arquivos alterados`),
    submodules: (count, names) => (count === 1 ? `1 submódulo baixado (${names})` : `${count} submódulos baixados (${names})`),
    head: (commit, branch) => `HEAD em ${commit ?? 'outro commit'}, fora da branch ${branch}`,
    unconfirmed: (on) => {
      const where = on ? `na branch ${on}` : 'sem branch';
      return `está ${where}, fora das pastas do rein ou da branch do membro, então --discard só apaga depois de um sim num terminal`;
    },
    gone: 'a worktree sumiu; rein team resume ou add cria outra vez',
    unreadable: (code) => `o rein não consegue olhar a pasta (${code}), então a worktree e a branch ficam`,
    badMount: 'o ponto de montagem no registro da execução não é um caminho, então a worktree e a branch ficam; se esse disco não vai voltar, --discard remove as duas',
    unmounted: (mount) => `nada está montado em ${mount}, então a worktree e a branch ficam; se esse disco não vai voltar, --discard remove as duas`,
    filesStay: 'os arquivos não foram apagados: continuam naquele disco',
    sessionOpen: 'a sessão do membro ainda está aberta',
    resumed: 'a execução foi retomada ou parada durante a limpeza; a worktree está como estava',
    memberChanged: 'o membro foi removido ou trazido de volta durante a limpeza; a worktree está como estava',
    lateCommit: 'um commit feito durante a limpeza',
    branchKeeps: 'a worktree foi removida e a branch guarda o commit; rein team resume ou add cria a worktree outra vez',
    changedMeanwhile: 'mudou durante a limpeza',
    submoduleLeaving: (member) =>
      `primeiro faça commit e push do que o submódulo tem; depois rein team remove ${member} --discard (ou rein team prune --discard) apaga a worktree, e junto o que não foi enviado`,
    submoduleStays: (member) =>
      `para liberar, peça a ${member} que faça commit e push do que o submódulo tem, e depois esvazie a pasta do submódulo ali, mantendo a pasta; isso apaga o que não foi enviado`,
    place: (path, branch) => `${path}, branch ${branch}`,
    keptAsIs: (member, note, where) => `${member}: mantida (${note}) em ${where}`,
    notChanged: 'sem mudança',
    keptWork: (member, leaving, detail, where) => `${member}: mantida com ${leaving ? 'trabalho não integrado' : 'trabalho em andamento'} (${detail}) em ${where}`,
    takeWork: (base, branch) => `para levar os commits dele para ${base}: git merge ${branch}`,
    checked: (run) => `Pastas da equipe ${run} verificadas.`,
    inBase: (names, base) => `Todo o trabalho de ${names} já está em ${base}.`,
    removedFolders: (count, base) => (count === 1 ? `1 pasta cujo trabalho já está em ${base} foi removida.` : `${count} pastas cujo trabalho já está em ${base} foram removidas.`),
    notInBase: (count, base, unchecked) => {
      const who = count === 1 ? '1 membro tem' : `${count} membros têm`;
      const or = unchecked ? ', ou que o rein não conseguiu verificar' : '';
      return `${who} trabalho que não está em ${base}${or}. Nada disso foi apagado.`;
    },
    untouched: (count) => (count === 1 ? 'O rein não mexeu na pasta de 1 membro.' : `O rein não mexeu nas pastas de ${count} membros.`),
    folder: (path) => `A pasta fica em ${path}`,
    folders: (path) => `As pastas deles ficam em ${path}`,
    merge: (base, others, changed) => {
      const also = others ? ', e o mesmo para os outros' : '';
      const stay = changed ? ' (arquivos alterados ficam nas pastas)' : '';
      return `Para fazer merge dos commits, rode estando em ${base}${also}${stay}:`;
    },
    keep: (names, count) =>
      count === 1 ? `Para guardar o commit de ${names} mesmo que a pasta seja removida:` : `Para guardar os commits de ${names} mesmo que as pastas sejam removidas:`,
    keepFirst: 'Para guardar um desses commits mesmo que a pasta seja removida, e o mesmo para os outros:',
    goOn: (member) => `Para ${member} seguir:`,
    onBranch: (commit, name) => `commit ${commit}, na branch ${name}`,
    inTag: (commit, name) => `commit ${commit}, na tag ${name}`,
    onNoBranch: (commit) => `commit ${commit}, em nenhuma branch`,
    unchecked: (commit, base) => {
      const which = commit === undefined ? 'outro commit' : `commit ${commit}`;
      return `${which}, o rein não conseguiu verificar se está em ${base}`;
    },
    inProgress: (work) => `em andamento: ${work}`,
    resetRow: (base) => `voltou para ${base}: o trabalho já foi integrado`,
    unchangedRow: (base) => `já está em ${base}`,
    removedRow: (note) => `pasta e branch removidas; ${note}`,
    discardedRow: (work) => (work ? `pasta e branch apagadas, com ${work}` : 'pasta e branch apagadas'),
    busyRow: 'o trabalho já foi integrado, mas o membro está ocupado: um rein team sweep depois volta a pasta para a base',
    stuckRow: 'o trabalho já foi integrado, mas o processo está parado: um rein team sweep depois volta a pasta para a base',
    reset: (member, base) => `${member}: voltou para ${base} (integrada); a worktree fica`,
    unchanged: (member, base) => `${member}: já está em ${base}`,
    removed: (member) => `${member}: worktree e branch removidas (integradas)`,
    discarded: (member, work, where) => {
      const held = work ? ` com ${work}` : '';
      return `${member}: worktree e branch descartadas${held} (${where})`;
    },
    busy: (member) => `${member}: integrada, mas ocupado; uma limpeza depois volta a worktree para a base`,
    stuck: (member, pid) => `${member}: integrada, mas travado (o processo está parado): kill -CONT ${pid} deixa seguir, e uma limpeza depois volta a worktree para a base`,
  },
  prune: {
    toDelete: (count) => (count === 1 ? '1 equipe para apagar de vez:' : `${count} equipes para apagar de vez:`),
    stillResumes: (version) => `o rein ${version} ainda a retoma`,
    afterThis: (count) => `Depois disto, nenhuma versão do rein ${count === 1 ? 'a' : 'as'} retoma.`,
    closes: (count) => (count === 1 ? 'O rein também fecha 1 sessão tmux cujo programa saiu.' : `O rein também fecha ${count} sessões tmux cujos programas saíram.`),
    whatStays: (boards) =>
      boards ? 'Ficam: specs, notas da equipe, conversas, cópias de segurança e quadros de tarefas arquivados.' : 'Ficam: specs, notas da equipe, conversas e cópias de segurança.',
    workKept: 'Equipe com trabalho sem merge ou sem commit não é apagada.',
    workDeleted: 'Trabalho sem merge ou sem commit também é apagado.',
    deleteThem: (count) => (count === 1 ? 'Apagar esta equipe?' : `Apagar estas ${count} equipes?`),
    copiesStay: 'As notas da equipe e as cópias de segurança ficam.',
    noResume: 'rein team resume não funciona mais para uma equipe apagada.',
    seeCopies: 'Para ver as cópias de segurança de uma equipe apagada:',
    restoreCopy: 'Para trazer um arquivo de volta:',
    stopFirst: (run) => `antes, rein team stop ${run}`,
    isUp: (hint) => `rodando: ${hint}`,
    states: { stopped: 'parada', resumable: 'retomável', running: 'rodando', older: 'antiga' },
    dead: (count) => (count === 1 ? '1 sessão encerrada' : `${count} sessões encerradas`),
    members: (count) => (count === 1 ? '1 membro' : `${count} membros`),
    and: ' e ',
    worktreesOf: (names) => `as worktrees de ${names}`,
    byHand: (what) => `. Se o projeto não vai voltar, apague antes à mão ${what}`,
    projectAway: (folder, run, hand) =>
      `a pasta do projeto, ${folder}, não foi encontrada, e o disco dela pode só estar fora; rein team prune --discard ${run} apaga a execução, com o trabalho não integrado${hand}`,
    branches: (run) => `as branches rein/${run}/*`,
    leftBehind: (run, left) => `${run} deixou ${left}: apague à mão o que não precisa mais (git worktree list, git worktree remove, git branch -D)`,
    dryRunning: (run) => `${run} está rodando: pulada`,
    dryNewer: (run) => `${run} foi gravada por um rein mais novo: pulada`,
    dryAway: (run, why) => `${run} é pulada: ${why}`,
    drySkipped: 'é pulada',
    dryHolds: (names) => `tem trabalho em worktrees: pulada (${names}); rein team prune --discard o descarta`,
    closing: (ids) => `, fechando ${ids}`,
    wouldDelete: (what) => `Apagaria ${what}`,
    notClosed: (id, how) => `não foi possível fechar ${id} (feche com ${how})`,
    notRunFolder: (run) => `ela não é <project>/.rein/runs/${run}`,
    leftInPlace: (dir, why) => `${dir} ficou onde está: ${why}`,
    resumedMeanwhile: (run) => `${run} foi retomada nesse meio-tempo; mantida`,
    keptUp: (run, up) => `${run} está ${up}; mantida`,
    keptNewer: (run) => `${run} foi gravada por um rein mais novo, então fica; atualize o rein para apagá-la`,
    kept: (run, why) => `${run} mantida: ${why}`,
    holdsWork: (names, run) => `as worktrees dela têm trabalho (${names}); integre o trabalho, ou rode rein team prune --discard ${run}`,
    offBranch: (names, count, run) => {
      const what = count === 1 ? `a pasta de ${names} não está na branch dela` : `as pastas de ${names} não estão nas branches delas`;
      const way = count === 1 ? 'apagá-la' : 'apagá-las';
      return run === undefined ? what : `${what}; para ${way} junto com a equipe, rode rein team prune --discard ${run}`;
    },
    leftAsIs: (names, count) => `o rein não mexeu ${count === 1 ? 'na pasta' : 'nas pastas'} de ${names}`,
    deleted: (run, closed) => {
      const also = closed.length ? `, fechando ${closed.join(', ')}` : '';
      return `Equipe ${run} apagada${also}.`;
    },
    busy: (run) => `${run} está ocupada (outro rein está com a trava); tente de novo`,
    noRuns: 'Nenhuma equipe para apagar.',
    noRunsHere: 'Nenhuma equipe para apagar nesta pasta.',
    pick: 'Equipes a apagar (espaço marca, enter confirma)',
    nothingDeleted: 'Nada foi apagado.',
  },
  removeMember: {
    elsewhere: (member) => `A sessão de ${member} continua rodando: o rein não a encontrou no tmux deste terminal. Ela está em outro servidor tmux, ou num terminal, onde foi aberta: feche-a lá.`,
    wasRunning: (member, run) => `${member} já tinha sido removido da equipe ${run}, e a sessão dele ainda rodava: parada.`,
    removed: (member, run) => `${member} removido da equipe ${run}.`,
    alreadyRemoved: (member, run) => `${member} já tinha sido removido da equipe ${run}.`,
    notStopped: (member, why) => `${member} não foi parado: ${why}`,
    broughtBack: (member) => `${member} foi trazido de volta nesse meio-tempo, então a sessão dele não foi parada.`,
    messagesLeft: (why) => `as mensagens da equipe ficaram como estavam: ${why}`,
    notLookedFor: (member, why) => `${member}: não foi verificado o que ele pode ter deixado rodando: ${why}`,
  },
};
