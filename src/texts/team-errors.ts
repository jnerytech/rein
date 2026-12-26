/** The errors about a team's commands, records, worktrees and sessions, in both languages; `say.ts` makes them. */
import { olderRunMessage } from '../shared/run-record.js';

export const teamErrorsEn = {
  teamErrors: {
    // Records, runs and what starts them.
    invalidRunId: (id: string): string => `Invalid team run id "${id}".`,
    olderRun: (run: string, version: number): string => olderRunMessage(run, version),
    programMember: (name: string): string => `${name} runs on another program than Claude Code, which this rein does not start again yet: a new member has to be added in its place.`,
    notRunRecord: (path: string): string => `${path} is not a regular file of a team run's size, so rein does not read it.`,
    otherRun: (path: string, named: string): string => `The record ${path} names another run ("${named}"), so rein does not use it.`,
    stopped: (run: string): string => `Team ${run} is stopped: bring it back with rein team resume ${run} first.`,
    busy: (run: string, pid: number | undefined, path: string): string => `Team ${run} is busy: another rein team command (pid ${pid ?? '?'}) holds ${path}. Try again in a moment.`,
    noRunningTeam: 'No running team for this folder. Start one with rein team.',
    severalTeams: (resumable: boolean, runs: string): string => {
      const are = resumable ? 'can be resumed' : 'are running';
      return `Several teams ${are} here; pass --run with one of: ${runs}.`;
    },
    nothingToResume: (stopped: string): string =>
      stopped ? `Nothing to resume here. Stopped teams: ${stopped} — resume one with rein team resume <run>.` : 'Nothing to resume here.',
    noHost: (kind: string): string => `session host ${kind} is not available in this rein`,
    atLimit: (run: string, active: number, max: number): string => {
      const full = active > max ? `has ${active} active members, more than its limit of ${max}` : `already has ${max} active members (its limit)`;
      return `Team ${run} ${full}. Remove one with rein team remove <member> first. The user can also raise the limit, in a terminal outside Claude Code: rein team set --max <n> --run ${run}`;
    },
    notAllowed: (persona: string, run: string, allowed: string): string => `Persona "${persona}" is not allowed in team ${run}. Allowed: ${allowed}.`,
    takenMemberName: (name: string, run: string): string => `Member name "${name}" is invalid or already in team ${run}.`,
    notTrusted: (root: string | undefined, cwd: string): string => {
      const untrusted = root ? `the repository ${root}` : cwd;
      return (
        `Claude Code has not trusted ${untrusted} yet, and background members cannot answer its trust prompt. ` +
        `Run "claude" in ${root ?? cwd} once, accept the prompt, exit, and run the command again.`
      );
    },
    noMember: (run: string, name: string): string => `Team ${run} has no member "${name}".`,
    memberRemoved: (name: string, run: string): string => `${name} was removed from team ${run}.`,
    profileNoFiles: (name: string): string => `${name} has a profile, and its command line names no profile files: start it again with rein team resume.`,
    leadProfileNoFiles: (run: string): string => `The lead of ${run} has a profile, and its command line names no profile files: start it again with rein team resume.`,
  },
};

export const teamErrorsPt: typeof teamErrorsEn = {
  teamErrors: {
    // Records, runs and what starts them.
    invalidRunId: (id) => `Id de run de equipe inválido: "${id}".`,
    olderRun: (run, version) => `a run ${run} é de um rein mais antigo (registro na versão ${version}): feche à mão a sessão tmux que ela tiver deixado (tmux ls) e depois rein team prune ${run}`,
    programMember: (name) => `${name} roda em outro programa que não o Claude Code, e este rein ainda não o abre de novo: é preciso adicionar um membro novo no lugar.`,
    notRunRecord: (path) => `${path} não é um arquivo comum do tamanho de uma run de equipe, então o rein não o lê.`,
    otherRun: (path, named) => `O registro ${path} é de outra run ("${named}"), então o rein não o usa.`,
    stopped: (run) => `A equipe ${run} está parada: traga-a de volta antes, com rein team resume ${run}.`,
    busy: (run, pid, path) => `A equipe ${run} está ocupada: outro comando rein team (pid ${pid ?? '?'}) está com ${path}. Tente de novo daqui a pouco.`,
    noRunningTeam: 'Nenhuma equipe rodando nesta pasta. Inicie uma com rein team.',
    severalTeams: (resumable, runs) => {
      const are = resumable ? 'podem ser retomadas' : 'estão rodando';
      return `Várias equipes ${are} aqui; passe --run com uma destas: ${runs}.`;
    },
    nothingToResume: (stopped) =>
      stopped ? `Nada para retomar aqui. Equipes paradas: ${stopped} — retome uma com rein team resume <run>.` : 'Nada para retomar aqui.',
    noHost: (kind) => `este rein não tem o host de sessões ${kind}`,
    atLimit: (run, active, max) => {
      const full = active > max ? `tem ${active} membros ativos, mais que o limite de ${max}` : `já tem ${max} membros ativos (o limite)`;
      return `A equipe ${run} ${full}. Antes, remova um com rein team remove <member>. O usuário também pode aumentar o limite, num terminal fora do Claude Code: rein team set --max <n> --run ${run}`;
    },
    notAllowed: (persona, run, allowed) => `A persona "${persona}" não é permitida na equipe ${run}. Permitidas: ${allowed}.`,
    takenMemberName: (name, run) => `O nome de membro "${name}" é inválido ou já está na equipe ${run}.`,
    notTrusted: (root, cwd) => {
      const untrusted = root ? `no repositório ${root}` : `em ${cwd}`;
      return (
        `O Claude Code ainda não confia ${untrusted}, e os membros em segundo plano não podem responder à pergunta de confiança dele. ` +
        `Rode "claude" em ${root ?? cwd} uma vez, aceite a pergunta, saia e rode o comando de novo.`
      );
    },
    noMember: (run, name) => `A equipe ${run} não tem o membro "${name}".`,
    memberRemoved: (name, run) => `${name} foi removido da equipe ${run}.`,
    profileNoFiles: (name) => `${name} tem um perfil, e a linha de comando dele não nomeia os arquivos do perfil: abra-o de novo com rein team resume.`,
    leadProfileNoFiles: (run) => `A líder de ${run} tem um perfil, e a linha de comando dela não nomeia os arquivos do perfil: abra-a de novo com rein team resume.`,
  },
};
