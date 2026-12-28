/** Changing a team that already exists (`rein team edit` and `set`, ADR 0010), in both languages; `menu-texts.ts` joins the subjects (ADR 0009). */

export const teamChangeEn = {
  /** What `rein team edit` and `rein team set` say, about a team that already exists (ADR 0010). */
  change: {
    nothing: (usage: string): string => `Nothing to change. Usage: ${usage}`,
    saved: (team: string, file: string, tier: string, worktrees: boolean, max?: number): string => {
      const members = max === undefined ? '' : `, member limit ${max}`;
      return `Saved team ${team} to ${file}: tier ${tier}, worktrees ${worktrees ? 'on' : 'off'}${members}.`;
    },
    max: (run: string, max: number, was: number): string => `Team ${run}: member limit ${max} (was ${was}).`,
    maxBelow: (active: number, max: number): string =>
      `${active} members are active, more than the limit of ${max}: nobody is removed, and new members are refused until the team is under it.`,
    notDynamic: (team: string): string => `Team ${team} is not dynamic, so it has no member limit: --max works only in a dynamic team.`,
    maxRefused: (command: string): string =>
      `Only you can raise the member limit. A Claude Code session, or a command with no terminal to answer in, cannot do that: run it yourself in a terminal outside Claude Code: ${command}. Nothing was changed.`,
    tier: (run: string, tier: string, was: string): string => `Team ${run}: tier ${tier} (was ${was}).`,
    restarted: (members: string): string => `Restarted with the new tier: ${members}.`,
    busy: (command: string, members: string): string =>
      `Busy, they take it at their next restart (${command}, or rein team refresh --all --force to restart them now): ${members}.`,
    down: (members: string): string => `Not running, they take the new tier when they next start: ${members}.`,
    leadTier: 'The lead takes it when it starts again: if it still runs, /exit in it, then rein team resume.',
    pinned: 'No session changes model or effort: their values are set by hand.',
    unchanged: 'No session changes model or effort.',
    missingPersona: (members: string): string => `${members}: persona not found, values kept.`,
    worktreesOff: (run: string, cwd: string): string => `Team ${run}: new members share ${cwd}.`,
    worktreesKept: (members: string): string => `${members} keep their worktrees until they leave the team.`,
    worktreesOn: (run: string, base: string): string =>
      `Team ${run}: new members get a worktree from ${base}. Current members stay where they are.`,
    noClaude: (bin: string): string => `${bin} does not run, so no member was restarted.`,
    notTried: (members: string): string => `not tried: ${members} (fix tmux and run rein team refresh again)`,
    noWorktrees: {
      'not-git': (cwd: string): string => `${cwd} is not in a git repository, so it cannot have worktrees.`,
      bare: (cwd: string): string => `${cwd} is in a bare repository, so it cannot have worktrees.`,
      detached: (cwd: string): string => `HEAD is detached in ${cwd}: check out a branch first.`,
      unborn: (cwd: string): string => `The repository of ${cwd} has no commit yet: commit first.`,
      linked: (cwd: string): string => `${cwd} is a linked git worktree, so its team shares it.`,
    },
    leadKeeps: 'The lead keeps its current instructions until it starts again: if it still runs, /exit in it, then rein team resume; or tell the lead now.',
  },
};

export const teamChangePt: typeof teamChangeEn = {
  change: {
    nothing: (usage) => `Nada para mudar. Uso: ${usage}`,
    saved: (team, file, tier, worktrees, max) => {
      const members = max === undefined ? '' : `, limite de membros ${max}`;
      return `Equipe ${team} salva em ${file}: tier ${tier}, worktrees ${worktrees ? 'ligadas' : 'desligadas'}${members}.`;
    },
    max: (run, max, was) => `Equipe ${run}: limite de membros ${max} (era ${was}).`,
    maxBelow: (active, max) => `Há ${active} membros ativos, acima do limite de ${max}: ninguém é removido, e membros novos são recusados até a equipe ficar abaixo dele.`,
    notDynamic: (team) => `A equipe ${team} não é dinâmica, então não tem limite de membros: --max só vale em equipe dinâmica.`,
    maxRefused: (command) =>
      `Só você pode aumentar o limite de membros. Uma sessão do Claude Code, ou um comando sem terminal para responder, não pode: rode você mesmo num terminal fora do Claude Code: ${command}. Nada mudou.`,
    tier: (run, tier, was) => `Equipe ${run}: tier ${tier} (era ${was}).`,
    restarted: (members) => `Reiniciados com o tier novo: ${members}.`,
    busy: (command, members) =>
      `Ocupados, pegam o tier novo no próximo reinício (${command}, ou rein team refresh --all --force para reiniciar agora): ${members}.`,
    down: (members) => `Parados, pegam o tier novo quando subirem: ${members}.`,
    leadTier: 'A líder pega o tier novo quando abrir de novo: se ainda estiver rodando, use /exit nela e depois rein team resume.',
    pinned: 'Nenhuma sessão muda de modelo ou effort: os valores delas foram definidos à mão.',
    unchanged: 'Nenhuma sessão muda de modelo ou effort.',
    missingPersona: (members) => `${members}: persona não encontrada, valores mantidos.`,
    worktreesOff: (run, cwd) => `Equipe ${run}: os membros novos dividem ${cwd}.`,
    worktreesKept: (members) => `${members} mantêm as worktrees até sair da equipe.`,
    worktreesOn: (run, base) => `Equipe ${run}: os membros novos ganham uma worktree a partir de ${base}. Os atuais continuam onde estão.`,
    noClaude: (bin) => `${bin} não roda, então nenhum membro foi reiniciado.`,
    notTried: (members) => `não tentados: ${members} (conserte o tmux e rode rein team refresh de novo)`,
    noWorktrees: {
      'not-git': (cwd) => `${cwd} não está num repositório git, então não pode ter worktrees.`,
      bare: (cwd) => `${cwd} está num repositório bare, então não pode ter worktrees.`,
      detached: (cwd) => `O HEAD está solto em ${cwd}: faça checkout de uma branch primeiro.`,
      unborn: (cwd) => `O repositório de ${cwd} ainda não tem commit: faça um commit primeiro.`,
      linked: (cwd) => `${cwd} já é uma worktree de outro checkout, então toda a equipe trabalha nela.`,
    },
    leadKeeps: 'A líder mantém as instruções atuais até abrir de novo: se ainda estiver rodando, use /exit nela e depois rein team resume; ou avise a líder agora.',
  },
};
