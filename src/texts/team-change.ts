/** Changing a team that already exists (`rein team edit` and `set`, ADR 0010), in both languages; `menu-texts.ts` joins the subjects (ADR 0009). */

const listed = (names: readonly string[], lang: string): string => new Intl.ListFormat(lang, { style: 'long', type: 'conjunction' }).format(names);

export const teamChangeEn = {
  /** What `rein team edit` and `rein team set` say, about a team that already exists (ADR 0010). */
  change: {
    nothing: (usage: string): string => `Nothing to change. Usage: ${usage}`,
    saved: (team: string, file: string, tier: string, worktrees: boolean, max?: number): string => {
      const members = max === undefined ? '' : `, member limit ${max}`;
      return `Saved team ${team} to ${file}: tier ${tier}, worktrees ${worktrees ? 'on' : 'off'}${members}.`;
    },
    notDynamic: (team: string): string => `Team ${team} is not dynamic, so it has no member limit: --max works only in a dynamic team.`,
    maxRefused: (command: string): string =>
      `Only you can raise the member limit. A Claude Code session, or a command with no terminal to answer in, cannot do that: run it yourself in a terminal outside Claude Code: ${command}. Nothing was changed.`,
    tier: (run: string, tier: string, was: string): string => `Team ${run}: tier ${tier} (was ${was}).`,
    restarted: (members: string): string => `Restarted with the new tier: ${members}.`,
    busy: (command: string, members: string): string =>
      `Busy, they take it at their next restart (${command}, or rein team refresh --all --force to restart them now): ${members}.`,
    leadTier: 'The lead takes it when it starts again: if it still runs, /exit in it, then rein team resume.',
    worktreesOff: (run: string, cwd: string): string => `Team ${run}: new members share ${cwd}.`,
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
  },
  /** What `rein team set` shows (ADR 0032). `change` above also words a resume with a new tier. */
  teamSet: {
    tier: (run: string, tier: string, was: string): string => (tier === was ? `Team ${run} already used cost tier ${tier}.` : `Team ${run} now uses cost tier ${tier} (it was ${was}).`),
    worktreesOff: (run: string, cwd: string): string => `From now on, new members of team ${run} work directly in ${cwd}.`,
    worktreesOn: (run: string, base: string): string => `From now on, new members of team ${run} that write code get their own folder (worktree), made from ${base}.`,
    max: (run: string, max: number, was: number): string => `Team ${run} can now have up to ${max} members at once (it was ${was}).`,
    restarted: (members: string): string => `Restarted with the new tier: ${members}.`,
    down: (members: string): string => `Not running, so the new tier waits for their next start: ${members}.`,
    pinned: 'No session changes model or effort: their values were set by hand.',
    unchanged: 'No session changes model or effort.',
    missingPersona: (members: string): string => `Their persona was not found, so model and effort stay as they were: ${members}.`,
    keep: (members: readonly string[]): string =>
      members.length === 1 ? `${members[0]} keeps its own folder until it leaves the team.` : `${listed(members, 'en')} keep their own folders until they leave the team.`,
    stay: 'Current members stay where they are.',
    maxBelow: (active: number, max: number): string => `${active} members are active, over the new limit of ${max}. Nobody is removed, and nobody new comes in until the team is under it.`,
    busy: (members: string): string => `Busy, so not restarted: ${members}. When they are idle, run:`,
    busyNow: 'Or, to restart them now and interrupt their work:',
    notReached: (members: string): string => `Not known to have the new tier: ${members}. See how they are with rein team status.`,
    leadDown: 'The lead is not running. To start it again:',
    leadKeeps: 'The lead still has its old instructions. Tell it now, or type /exit in it and run:',
    leadTier: 'The lead takes its new model and effort when it starts again. Type /exit in it and run:',
  },
  /** What `rein team refresh` shows, a row for each member. */
  refresh: {
    noMembers: (run: string): string => `Team ${run} has no members to restart.`,
    /** Said before several members restart, which takes seconds each. */
    restarting: (force: boolean): string => (force ? 'Restarting the members…' : 'Restarting the members that are idle…'),
    done: (members: number): string => (members === 1 ? '1 member restarted with the current context.' : `${members} members restarted with the current context.`),
    none: 'No member was restarted.',
    sameConversation: 'its conversation goes on',
    newConversation: 'a new conversation: it had never saved one',
    elsewhere: 'another rein started it meanwhile, so it was left alone',
    down: 'not running: it takes the current context when it starts',
    startThem: 'To start the ones that are not running:',
    failed: (members: number): string => (members === 1 ? '1 member was not restarted.' : `${members} members were not restarted.`),
  },
};

export const teamChangePt: typeof teamChangeEn = {
  change: {
    nothing: (usage) => `Nada para mudar. Uso: ${usage}`,
    saved: (team, file, tier, worktrees, max) => {
      const members = max === undefined ? '' : `, limite de membros ${max}`;
      return `Equipe ${team} salva em ${file}: tier ${tier}, worktrees ${worktrees ? 'ligadas' : 'desligadas'}${members}.`;
    },
    notDynamic: (team) => `A equipe ${team} não é dinâmica, então não tem limite de membros: --max só vale em equipe dinâmica.`,
    maxRefused: (command) =>
      `Só você pode aumentar o limite de membros. Uma sessão do Claude Code, ou um comando sem terminal para responder, não pode: rode você mesmo num terminal fora do Claude Code: ${command}. Nada mudou.`,
    tier: (run, tier, was) => `Equipe ${run}: tier ${tier} (era ${was}).`,
    restarted: (members) => `Reiniciados com o tier novo: ${members}.`,
    busy: (command, members) =>
      `Ocupados, pegam o tier novo no próximo reinício (${command}, ou rein team refresh --all --force para reiniciar agora): ${members}.`,
    leadTier: 'A líder pega o tier novo quando abrir de novo: se ainda estiver rodando, use /exit nela e depois rein team resume.',
    worktreesOff: (run, cwd) => `Equipe ${run}: os membros novos dividem ${cwd}.`,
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
  },
  teamSet: {
    tier: (run, tier, was) => (tier === was ? `A equipe ${run} já usava o tier de custo ${tier}.` : `A equipe ${run} agora usa o tier de custo ${tier} (era ${was}).`),
    worktreesOff: (run, cwd) => `Daqui em diante, membros novos da equipe ${run} trabalham direto em ${cwd}.`,
    worktreesOn: (run, base) => `Daqui em diante, membros novos da equipe ${run} que escrevem código ganham a própria pasta (worktree), criada a partir de ${base}.`,
    max: (run, max, was) => `A equipe ${run} agora pode ter até ${max} membros ao mesmo tempo (eram ${was}).`,
    restarted: (members) => `Reiniciados com o tier novo: ${members}.`,
    down: (members) => `Não estão rodando, então o tier novo vale quando abrirem: ${members}.`,
    pinned: 'Nenhuma sessão muda de modelo ou effort: os valores delas foram definidos à mão.',
    unchanged: 'Nenhuma sessão muda de modelo ou effort.',
    missingPersona: (members) => `A persona não foi encontrada, então modelo e effort ficam como estavam: ${members}.`,
    keep: (members) => (members.length === 1 ? `${members[0]} mantém a própria pasta até sair da equipe.` : `${listed(members, 'pt-BR')} mantêm as próprias pastas até saírem da equipe.`),
    stay: 'Os membros atuais continuam onde estão.',
    maxBelow: (active, max) => `Há ${active} membros ativos, acima do novo limite de ${max}. Ninguém é removido, e ninguém novo entra até a equipe ficar abaixo dele.`,
    busy: (members) => `Ocupados, então não foram reiniciados: ${members}. Quando estiverem livres, rode:`,
    busyNow: 'Ou, para reiniciar agora e interromper o trabalho deles:',
    notReached: (members) => `Não se sabe se já estão no tier novo: ${members}. Veja como estão com rein team status.`,
    leadDown: 'A líder não está rodando. Para abrir de novo:',
    leadKeeps: 'A líder ainda segue as instruções antigas. Avise-a agora, ou digite /exit nela e rode:',
    leadTier: 'A líder pega o modelo e o effort novos quando abrir de novo. Digite /exit nela e rode:',
  },
  refresh: {
    noMembers: (run) => `A equipe ${run} não tem membros para reiniciar.`,
    restarting: (force) => (force ? 'Reiniciando os membros…' : 'Reiniciando os membros ociosos…'),
    done: (members) => (members === 1 ? '1 membro reiniciado com o contexto atual.' : `${members} membros reiniciados com o contexto atual.`),
    none: 'Nenhum membro foi reiniciado.',
    sameConversation: 'a conversa dele continua',
    newConversation: 'conversa nova: ele nunca tinha gravado uma',
    elsewhere: 'outro rein o iniciou nesse meio-tempo, então ficou como está',
    down: 'não está rodando: pega o contexto atual quando abrir',
    startThem: 'Para iniciar os que não estão rodando:',
    failed: (members) => (members === 1 ? '1 membro não foi reiniciado.' : `${members} membros não foram reiniciados.`),
  },
};
