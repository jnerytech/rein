/** Ending a team: stop, sweep, prune and remove, in both languages; `menu-texts.ts` joins the subjects (ADR 0009). */

export const teamEndEn = {
  /** What `rein team stop` ends with. */
  stopTeam: {
    stopped: (count: number, run: string): string => `Stopped ${count} member session${count === 1 ? '' : 's'} of team ${run}.`,
    already: (run: string): string => `Team ${run} is already stopped.`,
    comeBack: (run: string): string => `To come back to it, with its conversations: rein team resume ${run}`,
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
    staysNote:
      "Team notes and safe copies stay: `git for-each-ref refs/rein/paused/<run>` lists a run's copies, and `git restore --source=<reference> -- <file>` brings a file back. `rein team resume` no longer works for a deleted run.",
    closes: (count: number): string => {
      const sessions = count === 1 ? 'tmux session whose program has' : 'tmux sessions whose programs have';
      return `, and closes ${count} ${sessions} exited`;
    },
    worktreesToo: ' Worktrees and branches of members are deleted even with unmerged or uncommitted work.',
    deletesAll: (closes: string): string => `Deletes rein's records and task boards${closes}. Specs and Claude Code conversations are kept.`,
    deletes: (closes: string): string => `Deletes rein's records${closes}. Task boards are archived; specs and Claude Code conversations are kept.`,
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
    deleted: (run: string, closed: readonly string[]): string => {
      const also = closed.length ? ` and closed ${closed.join(', ')}` : '';
      return `Deleted team run ${run}${also}.`;
    },
    busy: (run: string): string => `${run} is busy (another rein holds its lock); try again`,
    noRuns: 'No team runs.',
    noRunsHere: 'No team runs in this folder.',
    pick: 'Team runs to delete (space selects, enter confirms)',
    nothingDeleted: 'Nothing deleted.',
    olderResumable: (runs: string, version: string): string => `Still resumable with rein ${version}, and not after this: ${runs}.`,
    confirm: (list: string, note: string): string => `Delete these team runs?\n${list}\n${note}`,
  },
  /** What `rein team remove` says of the member and its session. */
  removeMember: {
    wasRunning: (member: string, run: string): string => `${member} had been removed from team ${run}, and its session was still running: stopped.`,
    removed: (member: string, run: string): string => `Removed ${member} from team ${run}.`,
    notStopped: (member: string, why: string): string => `${member} was not stopped: ${why}`,
    broughtBack: (member: string): string => `${member} was brought back meanwhile, so its session was not stopped.`,
    messagesLeft: (why: string): string => `the team's messages were left as they are: ${why}`,
    notLookedFor: (member: string, why: string): string => `${member}: what it may have left running was not looked for: ${why}`,
  },
};

export const teamEndPt: typeof teamEndEn = {
  stopTeam: {
    stopped: (count, run) => (count === 1 ? `1 sessão de membro da equipe ${run} encerrada.` : `${count} sessões de membros da equipe ${run} encerradas.`),
    already: (run) => `A equipe ${run} já está parada.`,
    comeBack: (run) => `Para voltar a ela, com as conversas: rein team resume ${run}`,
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
    staysNote:
      'As notas da equipe e as cópias de segurança ficam: `git for-each-ref refs/rein/paused/<run>` lista as cópias de uma execução, e `git restore --source=<reference> -- <file>` traz um arquivo de volta. `rein team resume` não funciona mais para uma execução apagada.',
    closes: (count) => (count === 1 ? ', e fecha 1 sessão tmux cujo programa saiu' : `, e fecha ${count} sessões tmux cujos programas saíram`),
    worktreesToo: ' As worktrees e branches dos membros são apagadas mesmo com trabalho não integrado ou sem commit.',
    deletesAll: (closes) => `Apaga os registros e os quadros de tarefas do rein${closes}. As specs e as conversas do Claude Code ficam.`,
    deletes: (closes) => `Apaga os registros do rein${closes}. Os quadros de tarefas são arquivados; as specs e as conversas do Claude Code ficam.`,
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
    deleted: (run, closed) => {
      const also = closed.length ? `, fechando ${closed.join(', ')}` : '';
      return `Execução ${run} apagada${also}.`;
    },
    busy: (run) => `${run} está ocupada (outro rein está com a trava); tente de novo`,
    noRuns: 'Nenhuma execução de equipe.',
    noRunsHere: 'Nenhuma execução de equipe nesta pasta.',
    pick: 'Execuções a apagar (espaço marca, enter confirma)',
    nothingDeleted: 'Nada foi apagado.',
    olderResumable: (runs, version) => `Ainda dá para retomar com o rein ${version}, e depois disto não: ${runs}.`,
    confirm: (list, note) => `Apagar estas execuções?\n${list}\n${note}`,
  },
  removeMember: {
    wasRunning: (member, run) => `${member} já tinha sido removido da equipe ${run}, e a sessão dele ainda rodava: parada.`,
    removed: (member, run) => `${member} removido da equipe ${run}.`,
    notStopped: (member, why) => `${member} não foi parado: ${why}`,
    broughtBack: (member) => `${member} foi trazido de volta nesse meio-tempo, então a sessão dele não foi parada.`,
    messagesLeft: (why) => `as mensagens da equipe ficaram como estavam: ${why}`,
    notLookedFor: (member, why) => `${member}: não foi verificado o que ele pode ter deixado rodando: ${why}`,
  },
};
