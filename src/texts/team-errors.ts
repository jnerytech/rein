/** The errors about a team's commands, records, worktrees and sessions, in both languages; `say.ts` makes them. */
import type { Message } from '../message.js';
import { LAST_REIN_FOR_OLDER, migrateGuide, olderCanResume, olderRunMessage } from '../shared/run-record.js';

export const teamErrorsEn = {
  teamErrors: {
    // Records, runs and what starts them.
    invalidRunId: (id: string): string => `Invalid team run id "${id}".`,
    olderRun: (run: string, version: number): string => olderRunMessage(run, version),
    /** The same, in its parts, for a person. */
    olderRunShown: (run: string, version: number): Message => {
      const prune = `rein team prune ${run}`;
      if (!olderCanResume(version)) {
        return {
          mark: 'failed',
          title: `This rein cannot open team ${run}: an older version made it.`,
          text: [`Neither this version nor ${LAST_REIN_FOR_OLDER} can resume it. (Record version ${version}.)`],
          next: [{ say: 'Close any tmux session it left (tmux ls lists them), then delete its record for good:', commands: [prune] }],
        };
      }
      return {
        mark: 'failed',
        title: `This rein cannot open team ${run}: an older version made it.`,
        text: [`Nothing is lost. (Record version ${version}.)`],
        next: [
          { say: 'To keep working with it, go back to the older version:', commands: [`npm install -g @jnerytech/rein@${LAST_REIN_FOR_OLDER}`, `rein team resume ${run}`] },
          { say: 'Or, to move it to this version, follow this guide:', commands: [migrateGuide('en')] },
          { say: 'Only if you no longer need it: close any tmux session it left (tmux ls lists them), then delete its record for good:', commands: [prune] },
        ],
      };
    },
    programMember: (name: string): string => `${name} runs on another program than Claude Code and is not started from here: \`rein team refresh ${name}\` restarts it.`,
    notRunRecord: (path: string): string => `${path} is not a regular file of a team run's size, so rein does not read it.`,
    otherRun: (path: string, named: string): string => `The record ${path} names another run ("${named}"), so rein does not use it.`,
    stopped: (run: string): string => `Team ${run} is stopped: bring it back with rein team resume ${run} first.`,
    busy: (run: string, pid: number | undefined, path: string): string => `Team ${run} is busy: another rein team command (pid ${pid ?? '?'}) holds ${path}. Try again in a moment.`,
    noRunningTeam: 'No running team for this folder. Start one with rein team.',
    teamNotRunning: (run: string, others: number): string => {
      const which = others ? `Of the ${others + 1} stopped teams here, ${run} is the newest` : `Team ${run} is stopped`;
      const rest = others ? ' rein team list shows the others.' : '';
      return `No team is running in this folder. ${which}: bring it back with rein team resume ${run}.${rest}`;
    },
    severalTeams: (resumable: boolean, runs: string): string => {
      const are = resumable ? 'can be resumed' : 'are running';
      return `Several teams ${are} here; pass --run with one of: ${runs}.`;
    },
    nothingToResume: (stopped: readonly string[]): string => {
      if (!stopped.length) return 'Nothing to resume here.';
      const back = stopped.length > 1 ? 'to bring one back, run rein team resume <run>' : `to bring it back, run rein team resume ${stopped[0]}`;
      return `No team here is waiting to come back. You stopped ${stopped.join(', ')}: ${back}.`;
    },
    noHost: (kind: string): string => `session host ${kind} is not available in this rein`,
    atLimit: (run: string, active: number, max: number): string => {
      const full = active > max ? `has ${active} active members, more than its limit of ${max}` : `already has ${max} active members (its limit)`;
      return `Team ${run} ${full}. Remove one with rein team remove <member> first. The user can also raise the limit, in a terminal outside Claude Code: rein team set --max <n> --run ${run}`;
    },
    notAllowed: (persona: string, run: string, allowed: string): string => `Persona "${persona}" is not allowed in team ${run}. Allowed: ${allowed}.`,
    takenMemberName: (name: string, run: string): string => `Member name "${name}" is invalid or already in team ${run}.`,
    bypassNotAccepted: (folder: string, claudeDir: string): string =>
      `This team's members run in yolo mode, with every permission check skipped, and nobody has accepted Claude Code's warning about it yet (Claude Code folder: ${claudeDir}). Members in the background cannot answer it, and only a person can. ` +
      `Run "rein --developer" in ${folder} once, read the warning, accept it if you agree, exit, and run the command again. A new team can also start without that mode: with --safe, or with --mode auto if all its models have auto mode, which not every model does.`,
    bypassUnknown: (folder: string): string =>
      `rein cannot tell whether Claude Code's warning about skipped permission checks was accepted. If the members stay at "starting", run "rein --developer" in ${folder}, answer the warning there, then stop the team and resume it.`,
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
    // Adding, finding and attaching members.
    startsNew: (flag: string, example: string, target: string): string => `${flag} starts a new member; pass a persona (rein team add ${example}), not the member ${target}.`,
    namesNew: (example: string, target: string): string => `--name names a new member; pass a persona (rein team add ${example}), not the member ${target}.`,
    alreadyIn: (target: string, run: string, state: string): string => `${target} is already in team ${run} (${state}).`,
    unknownTarget: (target: string, personas: string): string => `Unknown persona or member "${target}". Personas: ${personas}.`,
    severalRemoved: (run: string, persona: string, list: string): string =>
      `Team ${run} has several removed ${persona} members: ${list}. Bring one back with rein team add <name>, or start a new one with rein team add ${persona} --new.`,
    keepsProfile: (name: string): string => `${name} keeps its profile: --profile is for a new member.`,
    personaGone: (name: string, persona: string): string => `${name} uses the persona "${persona}", which no longer exists.`,
    removedWhileStarting: (name: string, run: string): string => `${name} was removed from team ${run} while it started: its session was stopped.`,
    sessionExists: (kind: string, id: string, what: string, stop: string): string => `A ${kind} session named ${id} already exists, so ${what}. Close it (${stop}) and run the command again.`,
    notStarted: (run: string): string => `team ${run} was not started`,
    notAdded: (name: string, revived: boolean): string => {
      const how = revived ? 'brought back' : 'added';
      return `${name} was not ${how}`;
    },
    ambiguousMember: (name: string, matches: string): string => `"${name}" matches ${matches}; pick one.`,
    leadNotMember: (run: string): string => `The lead is not a member; stop the whole team with rein team stop ${run}.`,
    noMemberAmong: (run: string, name: string, members: string): string => {
      const list = members || '(none)';
      return `Team ${run} has no member "${name}". Members: ${list}.`;
    },
    alreadyRemoved: (name: string, run: string): string => `${name} was already removed from team ${run}.`,
    notRunning: (name: string, kind: string, id: string): string => `${name} is not running (${kind} session ${id} is gone).`,
    claudeOnlyPersona: (persona: string): string =>
      `The persona "${persona}" runs on Claude Code only: its text is about Claude Code sessions and asks you with that program's tools. Every other persona runs on opencode, your own included.`,
    promptTooLong: (persona: string, program: string): string => `The persona "${persona}" and the team's text are longer than a member on ${program} takes.`,
    noProjectTeam: (name: string): string => `No project team "${name}". See rein team list.`,
    // Restarting, resuming and deleting.
    removedBringBack: (name: string, run: string): string => `${name} was removed from team ${run}: bring it back with rein team add ${name}.`,
    leadNotRefreshed: 'refresh does not restart the lead. Its new context applies when it starts again: type /restart in it, or run rein team resume if it has ended.',
    openOutside: (name: string, kind: string, id: string): string => `${name} is open outside its ${kind} session ${id}: close it there first.`,
    notClosedYet: (name: string): string => `${name} was stopped, but its Claude Code has not closed yet: run rein team resume once it has.`,
    notOwnSession: (name: string, kind: string, id: string): string => `${name}'s ${kind} session ${id} is not its own (it runs another command, or none rein could read), so rein left it and did not restart over it. Close it there first.`,
    notStopped: (name: string, why: string): string => `${name} was not stopped: ${why}.`,
    cannotRefreshSelf: (name: string): string => `${name} cannot refresh itself: ask the lead to.`,
    stuck: (name: string): string => `${name} is stuck (rein team status says how to let it go on): try again once it is idle.`,
    busyMember: (name: string): string => `${name} is busy: try again when it is idle.`,
    changedSinceCheck: (name: string): string => `${name} was not idle when rein checked what it needs to start again, so it was left as it is: run the command again.`,
    fixThenResume: (why: string): string => `${why} Run rein team resume after fixing it.`,
    couldNotStart: (name: string, why: string): string => `${name} was stopped, but could not start again (${why}): run rein team resume.`,
    tooOldToRefresh: "Claude Code is too old to refresh a session's prompt",
    doesNotRun: (bin: string): string => `${bin} does not run, so no member was restarted.`,
    notTried: (names: string): string => `not tried: ${names} (fix tmux and run rein team refresh again)`,
    teamPersonaGone: (run: string, persona: string, available: string): string => `Team ${run} uses the persona "${persona}", which no longer exists. Available: ${available}.`,
    stoppedWhileResuming: (run: string, started: string): string => {
      const before = started ? ` Started before that: ${started}.` : '';
      return `Team ${run} was stopped while it was resuming: no further member was started.${before}`;
    },
    notRunId: (id: string): string => `"${id}" is not a team run id (like imgx-team-01). See rein team list.`,
    otherRunKept: (id: string, named: string): string => `The record of team run "${id}" names another run ("${named}"); not deleted.`,
    runIsRunning: (id: string, run: string): string => `${id} is running: rein team stop ${run} first`,
    needsYes: 'not a terminal: add --yes to delete without asking',
    whichRuns: 'Which runs? Name them: rein team prune <run>... --yes (see rein team list), or run it in a terminal to pick.',
    // The team's copy and the choice of where worktrees go.
    gitSteps: {
      listFiles: 'list the files',
      findIndex: 'find the index',
      prepare: 'prepare the copy',
      readStaged: 'read what is staged',
      listCopy: 'list the copy',
      leaveSecrets: 'leave the secrets out',
      lastCommit: 'read the last commit',
      compare: 'compare the copy',
      writeCopy: 'write the copy',
      commitCopy: 'commit the copy',
      listCopies: 'list the copies',
      keepAt: (ref: string): string => `keep the copy at ${ref}`,
      readRef: (ref: string): string => `read ${ref}`,
      deleteRef: (ref: string): string => `delete ${ref}`,
    },
    gitCouldNot: (what: string, folder: string, why: string): string => `git could not ${what} in ${folder}: ${why}`,
    noRepository: (folder: string): string => `${folder} is in no git repository, or in one with no files of its own.`,
    noState: (folder: string, why: string): string => `git could not read the state of ${folder}: ${why}`,
    notCopied: (folder: string, why: string): string => `git could not copy ${folder}: ${why}`,
    notKept: (ref: string, folder: string): string => `git could not keep the copy at ${ref} in ${folder}.`,
    notAChoice: (file: string): string => `${file}: "worktrees" is not a choice rein wrote; fix or delete it`,
    choiceUnreadable: (file: string, why: string): string => `${file}: rein cannot read it (${why}); fix or delete it`,
    notSettings: (file: string): string => `${file}: not rein's settings; fix or delete it`,
    notAFolder: (file: string): string => `${file}: "worktrees" is not a folder rein wrote; fix or delete it`,
    // A member on opencode: the program, its server and its start.
    windowsOpencode: (path: string, install: string): string => `The opencode found (${path}) is the Windows one. Install it inside WSL: ${install}`,
    opencodeMissing: (install: string): string => `opencode is not installed. Install it: ${install}`,
    opencodeVersion: (bin: string, version: string | undefined, minimum: string, install: string): string => {
      const what = version ? `is version ${version}` : 'does not say its version';
      return `The opencode at ${bin} ${what}. rein needs version ${minimum} or a later version 2: ${install}`;
    },
    routesGone: (routes: string): string => `This opencode does not serve what rein uses: ${routes}. Update rein, or install the opencode version 2 that rein knows.`,
    stillStarting: (lock: string): string => `Another opencode member is still starting (${lock} is held). Try again in a moment.`,
    serverEnded: (rest: string): string => `opencode's server ended while starting.${rest}`,
    serverSlow: (rest: string): string => `opencode's server did not answer in time.${rest}`,
    startingElsewhere: (member: string): string => `${member} is not started: another process is starting it.`,
    unusableMember: 'The record names a member rein cannot use.',
    noOpencodeSession: (name: string): string => `${name} has no usable opencode session in the record.`,
    tooManySessions: 'the database of its provider has too many sessions for rein to check their permissions: run `rein opencode logout <provider>`.',
    noModel: (name: string): string => `${name} has no model. An opencode member needs one, as provider/model.`,
    readOnly: (run: string): string => `rein's record of team ${run} is read-only here, so nothing was changed. A member on opencode can only read it: run this in a terminal outside the team.`,
    leftRunning: (name: string, kept: string, path: string): string => `${name} is not started: ${kept}. If that process is not rein's, delete ${path}.`,
    systemTooLong: (name: string, size: number, most: number): string =>
      `${name} is not started: its system text is too long for opencode (${size} of ${most} bytes). Shorten the persona or the project's instructions.`,
    noPartYet: (name: string, hasGuards: boolean): string => {
      const part = hasGuards ? 'prompt' : 'guards';
      return `${name} is not started: rein has no ${part} for an opencode member yet.`;
    },
  },
};

export const teamErrorsPt: typeof teamErrorsEn = {
  teamErrors: {
    // Records, runs and what starts them.
    invalidRunId: (id) => `Id de run de equipe inválido: "${id}".`,
    olderRun: (run, version) => {
      const what = `a run ${run} é de um rein mais antigo (registro na versão ${version})`;
      const close = 'feche à mão a sessão tmux que ela tiver deixado (tmux ls)';
      if (!olderCanResume(version)) return `${what}: ${close} e depois rein team prune ${run}`;
      return `${what}. Nada se perdeu. Para continuar com esta equipe: npm install -g @jnerytech/rein@${LAST_REIN_FOR_OLDER} e depois rein team resume ${run}. Para passá-la para esta versão: ${migrateGuide('pt-BR')}. Só quando não precisar mais da equipe: ${close} e rode rein team prune ${run}, que apaga o registro de vez.`;
    },
    olderRunShown: (run, version) => {
      const prune = `rein team prune ${run}`;
      if (!olderCanResume(version)) {
        return {
          mark: 'failed',
          title: `Este rein não abre a equipe ${run}: uma versão mais antiga a criou.`,
          text: [`Nem esta versão nem a ${LAST_REIN_FOR_OLDER} conseguem retomá-la. (Registro na versão ${version}.)`],
          next: [{ say: 'Feche a sessão tmux que ela tiver deixado (tmux ls lista as sessões) e apague o registro de vez:', commands: [prune] }],
        };
      }
      return {
        mark: 'failed',
        title: `Este rein não abre a equipe ${run}: uma versão mais antiga a criou.`,
        text: [`Nada se perdeu. (Registro na versão ${version}.)`],
        next: [
          { say: 'Para continuar trabalhando com ela, volte à versão antiga:', commands: [`npm install -g @jnerytech/rein@${LAST_REIN_FOR_OLDER}`, `rein team resume ${run}`] },
          { say: 'Ou, para trazê-la para esta versão, siga este guia:', commands: [migrateGuide('pt-BR')] },
          { say: 'Só se não precisar mais dela: feche a sessão tmux que ela tiver deixado (tmux ls lista as sessões) e apague o registro de vez:', commands: [prune] },
        ],
      };
    },
    programMember: (name) => `${name} roda em outro programa que não o Claude Code e não é iniciado por aqui: o \`rein team refresh ${name}\` o reinicia.`,
    notRunRecord: (path) => `${path} não é um arquivo comum do tamanho de uma run de equipe, então o rein não o lê.`,
    otherRun: (path, named) => `O registro ${path} é de outra run ("${named}"), então o rein não o usa.`,
    stopped: (run) => `A equipe ${run} está parada: traga-a de volta antes, com rein team resume ${run}.`,
    busy: (run, pid, path) => `A equipe ${run} está ocupada: outro comando rein team (pid ${pid ?? '?'}) está com ${path}. Tente de novo daqui a pouco.`,
    noRunningTeam: 'Nenhuma equipe rodando nesta pasta. Inicie uma com rein team.',
    teamNotRunning: (run, others) => {
      const which = others ? `Das ${others + 1} equipes paradas daqui, ${run} é a mais nova` : `A equipe ${run} está parada`;
      const rest = others ? ' O rein team list mostra as outras.' : '';
      return `Nenhuma equipe rodando nesta pasta. ${which}: traga-a de volta com rein team resume ${run}.${rest}`;
    },
    severalTeams: (resumable, runs) => {
      const are = resumable ? 'podem ser retomadas' : 'estão rodando';
      return `Várias equipes ${are} aqui; passe --run com uma destas: ${runs}.`;
    },
    nothingToResume: (stopped) => {
      if (!stopped.length) return 'Nada para retomar aqui.';
      const back = stopped.length > 1 ? 'para trazer uma de volta, rode rein team resume <run>' : `para trazê-la de volta, rode rein team resume ${stopped[0]}`;
      return `Nenhuma equipe daqui está esperando para voltar. Você parou ${stopped.join(', ')}: ${back}.`;
    },
    noHost: (kind) => `este rein não tem o host de sessões ${kind}`,
    atLimit: (run, active, max) => {
      const full = active > max ? `tem ${active} membros ativos, mais que o limite de ${max}` : `já tem ${max} membros ativos (o limite)`;
      return `A equipe ${run} ${full}. Antes, remova um com rein team remove <member>. O usuário também pode aumentar o limite, num terminal fora do Claude Code: rein team set --max <n> --run ${run}`;
    },
    notAllowed: (persona, run, allowed) => `A persona "${persona}" não é permitida na equipe ${run}. Permitidas: ${allowed}.`,
    takenMemberName: (name, run) => `O nome de membro "${name}" é inválido ou já está na equipe ${run}.`,
    bypassNotAccepted: (folder, claudeDir) =>
      `Os membros desta equipe rodam no modo yolo, sem nenhuma checagem de permissão, e ninguém aceitou ainda o aviso do Claude Code sobre isso (pasta do Claude Code: ${claudeDir}). Membros em segundo plano não podem responder a ele, e só uma pessoa pode. ` +
      `Rode "rein --developer" em ${folder} uma vez, leia o aviso, aceite se concordar, saia e rode o comando de novo. Uma equipe nova também pode começar sem esse modo: com --safe, ou com --mode auto se todos os modelos dela tiverem o modo auto, o que nem todo modelo tem.`,
    bypassUnknown: (folder) =>
      `o rein não consegue saber se o aviso do Claude Code sobre pular as checagens de permissão foi aceito. Se os membros ficarem em "starting", rode "rein --developer" em ${folder}, responda ao aviso ali, depois pare a equipe e retome.`,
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
    // Adding, finding and attaching members.
    startsNew: (flag, example, target) => `${flag} cria um membro novo; passe uma persona (rein team add ${example}), e não o membro ${target}.`,
    namesNew: (example, target) => `--name dá nome a um membro novo; passe uma persona (rein team add ${example}), e não o membro ${target}.`,
    alreadyIn: (target, run, state) => `${target} já está na equipe ${run} (${state}).`,
    unknownTarget: (target, personas) => `Persona ou membro desconhecido "${target}". Personas: ${personas}.`,
    severalRemoved: (run, persona, list) =>
      `A equipe ${run} tem vários membros ${persona} removidos: ${list}. Traga um de volta com rein team add <name>, ou crie um novo com rein team add ${persona} --new.`,
    keepsProfile: (name) => `${name} mantém o perfil que tem: --profile é para um membro novo.`,
    personaGone: (name, persona) => `${name} usa a persona "${persona}", que não existe mais.`,
    removedWhileStarting: (name, run) => `${name} foi removido da equipe ${run} enquanto abria: a sessão dele foi encerrada.`,
    sessionExists: (kind, id, what, stop) => `Já existe uma sessão ${kind} chamada ${id}, então ${what}. Feche-a (${stop}) e rode o comando de novo.`,
    notStarted: (run) => `a equipe ${run} não foi aberta`,
    notAdded: (name, revived) => {
      const how = revived ? 'trazido de volta' : 'adicionado';
      return `${name} não foi ${how}`;
    },
    ambiguousMember: (name, matches) => `"${name}" serve para ${matches}; escolha um.`,
    leadNotMember: (run) => `A líder não é um membro; pare a equipe inteira com rein team stop ${run}.`,
    noMemberAmong: (run, name, members) => {
      const list = members || '(nenhum)';
      return `A equipe ${run} não tem o membro "${name}". Membros: ${list}.`;
    },
    alreadyRemoved: (name, run) => `${name} já tinha sido removido da equipe ${run}.`,
    notRunning: (name, kind, id) => `${name} não está rodando (a sessão ${kind} ${id} não existe mais).`,
    claudeOnlyPersona: (persona) =>
      `A persona "${persona}" só roda no Claude Code: o texto dela trata de sessões do Claude Code e faz perguntas a você com as ferramentas desse programa. Qualquer outra persona roda no opencode, as suas também.`,
    promptTooLong: (persona, program) => `A persona "${persona}" e o texto da equipe são mais longos do que um membro no ${program} aceita.`,
    noProjectTeam: (name) => `Nenhuma equipe de projeto "${name}". Veja rein team list.`,
    // Restarting, resuming and deleting.
    removedBringBack: (name, run) => `${name} foi removido da equipe ${run}: para trazê-lo de volta, rode rein team add ${name}.`,
    leadNotRefreshed: 'o refresh não reinicia a líder. O contexto novo dela vale quando ela abrir de novo: digite /restart nela, ou rode rein team resume se ela já encerrou.',
    openOutside: (name, kind, id) => `${name} está aberto fora da sessão ${kind} ${id}: antes, feche-o lá.`,
    notClosedYet: (name) => `${name} foi parado, mas o Claude Code dele ainda não fechou: rode rein team resume quando fechar.`,
    notOwnSession: (name, kind, id) => `a sessão ${kind} ${id} não é de ${name} (ela roda outro comando, ou nenhum que o rein consiga ler), então o rein a deixou e não reiniciou por cima. Antes, feche-a lá.`,
    notStopped: (name, why) => `${name} não foi parado: ${why}.`,
    cannotRefreshSelf: (name) => `${name} não pode se atualizar sozinho: peça à líder.`,
    stuck: (name) => `${name} está travado (rein team status diz como deixá-lo seguir): tente de novo quando ele estiver ocioso.`,
    busyMember: (name) => `${name} está ocupado: tente de novo quando ele estiver ocioso.`,
    changedSinceCheck: (name) => `${name} não estava livre quando o rein conferiu o que ele precisa para abrir de novo, então ficou como está: rode o comando de novo.`,
    fixThenResume: (why) => `${why} Depois de corrigir, rode rein team resume.`,
    couldNotStart: (name, why) => `${name} foi parado, mas não abriu de novo (${why}): rode rein team resume.`,
    tooOldToRefresh: 'o Claude Code é antigo demais para atualizar o prompt de uma sessão',
    doesNotRun: (bin) => `${bin} não roda, então nenhum membro foi reiniciado.`,
    notTried: (names) => `não foram tentados: ${names} (corrija o tmux e rode rein team refresh de novo)`,
    teamPersonaGone: (run, persona, available) => `A equipe ${run} usa a persona "${persona}", que não existe mais. Disponíveis: ${available}.`,
    stoppedWhileResuming: (run, started) => {
      const before = started ? ` Abertos antes disso: ${started}.` : '';
      return `A equipe ${run} foi parada enquanto era retomada: nenhum outro membro foi aberto.${before}`;
    },
    notRunId: (id) => `"${id}" não é um id de run de equipe (como imgx-team-01). Veja rein team list.`,
    otherRunKept: (id, named) => `O registro da run "${id}" é de outra run ("${named}"); não foi apagado.`,
    runIsRunning: (id, run) => `${id} está rodando: antes, rode rein team stop ${run}`,
    needsYes: 'sem terminal: acrescente --yes para apagar sem perguntar',
    whichRuns: 'Quais runs? Diga os nomes: rein team prune <run>... --yes (veja rein team list), ou rode num terminal para escolher.',
    // The team's copy and the choice of where worktrees go.
    gitSteps: {
      listFiles: 'listar os arquivos',
      findIndex: 'achar o índice',
      prepare: 'preparar a cópia',
      readStaged: 'ler o que está no stage',
      listCopy: 'listar a cópia',
      leaveSecrets: 'deixar os segredos de fora',
      lastCommit: 'ler o último commit',
      compare: 'comparar a cópia',
      writeCopy: 'gravar a cópia',
      commitCopy: 'fazer o commit da cópia',
      listCopies: 'listar as cópias',
      keepAt: (ref) => `guardar a cópia em ${ref}`,
      readRef: (ref) => `ler ${ref}`,
      deleteRef: (ref) => `apagar ${ref}`,
    },
    gitCouldNot: (what, folder, why) => `o git não conseguiu ${what} em ${folder}: ${why}`,
    noRepository: (folder) => `${folder} não está em nenhum repositório git, ou está num sem arquivos próprios.`,
    noState: (folder, why) => `o git não conseguiu ler o estado de ${folder}: ${why}`,
    notCopied: (folder, why) => `o git não conseguiu copiar ${folder}: ${why}`,
    notKept: (ref, folder) => `o git não conseguiu guardar a cópia em ${ref}, na pasta ${folder}.`,
    notAChoice: (file) => `${file}: "worktrees" não é uma escolha que o rein gravou; corrija ou apague o arquivo`,
    choiceUnreadable: (file, why) => `${file}: o rein não consegue ler este arquivo (${why}); corrija ou apague o arquivo`,
    notSettings: (file) => `${file}: isto não são as configurações do rein; corrija ou apague o arquivo`,
    notAFolder: (file) => `${file}: "worktrees" não é uma pasta que o rein gravou; corrija ou apague o arquivo`,
    // A member on opencode: the program, its server and its start.
    windowsOpencode: (path, install) => `O opencode encontrado (${path}) é o do Windows. Instale-o dentro do WSL: ${install}`,
    opencodeMissing: (install) => `O opencode não está instalado. Instale-o: ${install}`,
    opencodeVersion: (bin, version, minimum, install) => {
      const what = version ? `é a versão ${version}` : 'não diz a versão';
      return `O opencode em ${bin} ${what}. O rein precisa da versão ${minimum}, ou de uma versão 2 mais nova: ${install}`;
    },
    routesGone: (routes) => `Este opencode não serve o que o rein usa: ${routes}. Atualize o rein, ou instale a versão 2 do opencode que o rein conhece.`,
    stillStarting: (lock) => `Outro membro no opencode ainda está abrindo (${lock} está em uso). Tente de novo daqui a pouco.`,
    serverEnded: (rest) => `o servidor do opencode terminou enquanto abria.${rest}`,
    serverSlow: (rest) => `o servidor do opencode não respondeu a tempo.${rest}`,
    startingElsewhere: (member) => `${member} não foi aberto: outro processo está abrindo esse membro.`,
    unusableMember: 'O registro nomeia um membro que o rein não pode usar.',
    noOpencodeSession: (name) => `${name} não tem no registro uma sessão do opencode que sirva.`,
    tooManySessions: 'o banco do provedor dele tem sessões demais para o rein conferir as permissões: rode `rein opencode logout <provider>`.',
    noModel: (name) => `${name} não tem modelo. Um membro no opencode precisa de um, como provedor/modelo.`,
    readOnly: (run) => `o registro do rein da equipe ${run} é só de leitura aqui, então nada mudou. Um membro no opencode só consegue lê-lo: rode isto num terminal fora da equipe.`,
    leftRunning: (name, kept, path) => `${name} não foi aberto: ${kept}. Se esse processo não for do rein, apague ${path}.`,
    systemTooLong: (name, size, most) =>
      `${name} não foi aberto: o texto de sistema dele é longo demais para o opencode (${size} de ${most} bytes). Encurte a persona ou as instruções do projeto.`,
    noPartYet: (name, hasGuards) => {
      const part = hasGuards ? 'o prompt' : 'as proteções';
      return `${name} não foi aberto: o rein ainda não tem ${part} de um membro no opencode.`;
    },
  },
};
