/** The text of `rein team --help` (ADR 0009), which the lead's manual shares without the part "Advanced". Commands, flags and values keep their names in every language. */
export const teamHelpEn = {
  teamHelp: {
    /** The last line of the help of one command. */
    rest: 'Every command and option: rein team --help',
    basic: `rein team - a lead and background members, each a Claude Code session with a persona

Usage:
  (wherever a <run> is taken, the team's name works too when it points at one run of this folder)
  rein team                              Menu (also: rein → Team): pick a saved team or build one, then start it
  rein team <name> [options]             Start the saved team <name>
  rein team --members a,b,c [options]    Start an ad hoc team with these member personas
  rein team --dynamic [options]          Start a team whose lead recruits and removes members
  rein team add <persona|member> [--new] [--name <n>] [--autocompact <w>] [--run <run>] [--print-cmd]
                                         Start one more member, or bring back a removed one
                                         (--autocompact: that member's own window)
  rein team attach [<member>|lead] [--run <run>]
                                         Open a member, or a lead that runs in tmux, in this terminal (detach with
                                         Ctrl+B then D); with no name, the lead
  rein team status [<run>]               Members, session names, state and attach commands
  rein team status [<run>] --json        The same team as data, for scripts: no path, session name or account
  rein team remove <member> [--discard] [--run <run>]
                                         Stop one member and drop it from the team; its worktree and
                                         branch go too when merged, else they are kept (--discard: dropped)
  rein team copy [--run <run>]           Keep what is in no commit of the folder it runs in, at refs/rein/paused/<run>/, without
                                         touching the files, the branch or what is staged; a secret-looking name is left out
  rein team copy --delete [<date-time> | --all] [--run <run>]
                                         Delete the run's copy; with more than one, name its date and time, or --all
  rein team sweep [<member>...] [--run <run>]
                                         After a merge: reset an idle member's branch to the base, remove
                                         the worktree of a member that left, and list the work it kept
  rein team refresh <member>... | --all [--force] [--run <run>]
                                         Restart idle members so they take the current project context
  rein team edit <team> [--tier <t>] [--worktrees | --no-worktrees] [--max <n>] [--project]
                                         Change a saved team's cost tier, worktrees or member limit;
                                         nothing starts (--project: only the project's file)
  rein team set [--run <run>] [--tier <t>] [--worktrees | --no-worktrees] [--max <n>]
                                         Change a running team's cost tier, worktrees or member limit;
                                         a session cannot raise the limit
  rein team quota [<run>] [--limit <5h=70,7d=50>] [--margins <10,5,2>]... [--resume auto|manual]
                  [--max-resumes <n>] [--max-wait-hours <n>] [--off] [--continue]
                                         Show the quota limit of a running team, or change it, in percent
                                         of a window or in dollars (--limit usd=20); a session
                                         cannot loosen it (a higher limit, --off, smaller margins, --continue),
                                         nor change a limit or margin while the team is held
  rein team calls [<run>] [--max-model-calls <warn=100,stop=200|off>]
                                         Show the model-call limit of a turn, or change it; a session
                                         cannot loosen it (a higher number, off)
  rein team stop [<run>]                 Stop the background members, then a lead in tmux (not from inside the
                                         team), and remove the merged worktrees
  rein team resume [<run>] [--run <run>] [--print-cmd] [--context] [--with-my-setup] [--tier <t>]
                  [--worktrees | --no-worktrees]
                                         Bring back a team: restart missing members, reopen the lead here
                                         (--tier, --worktrees: change them first, as rein team set does;
                                         --context: a guided session updates the project's context first;
                                         --with-my-setup: a team from before isolation keeps your own setup,
                                         or goes back to it)
  rein team list                         Saved, running and resumable teams, each run with its team's name
  rein team prune [<run>... | --all] [--yes] [--dry-run] [--discard]
                                         Delete old runs: pick this folder's (--all: every folder's), or
                                         name them; rein's records only, Claude Code's conversations stay;
                                         also closes the run's tmux sessions whose program has exited.
                                         A run whose worktrees hold unmerged work is kept (--discard: dropped);
                                         task boards are archived (--discard: not)

Options for starting a team:
  --members a,b,c        Member personas; members are numbered per persona (architect-01, architect-02)
  --name <team>          Team name used in session names (default: the saved team's name, else a random one)
  --lang <tag>, --pt     Persona language for every session; alone, the menu in that language
  --tier <t>             Cost tier: low, medium (default) or high; picks each persona's model and effort
                         (see rein --list; a team file can set "tier")
  --model <m>            Model for every session (default: each persona's in the tier; a team file can set one per member)
  --effort <e>           Effort for every session (default: each persona's in the tier)
  --autocompact <w>      Auto-compact window for every session: tokens from 100k, auto or off
                         (default: $REIN_AUTOCOMPACT, else 400000; a team file can set one per session)
  --safe, --mode <m>     Leave yolo mode for every session (default: yolo).
                         auto: a classifier refuses what looks unsafe, the rest runs; not every model has it
  --save <name>          Save the team definition: in the project's .rein/teams in a git project, else in your
                         config folder (~/.config/rein/teams)
  --project              With --save: save it in the project's .rein/teams, wherever the project is
  --user                 With --save: save it in your config folder, for every project
  --print-cmd            Print the commands it would run instead of starting anything (also: add, resume)
  --quota <5h=80,7d=60>  Limit the team's use of the account's quota, in percent of each window (80 sets both);
                         the team is warned, then saves its work, then is stopped. Subscription accounts only
  --quota-margins <10,5,2>  Warning, checkpoint and stop sit this far under the limit (7d=15,8,3 for one window)
  --quota-resume auto|manual  What comes after a stop (default: auto)
  --max-model-calls <warn=100,stop=200|off>  Model calls one session may make in one turn before it is warned, and stopped
                         (default 100 and 200): a member writes the lead, the lead tells you
  --no-worktrees         In a git repository, members share the folder instead of each having a git worktree
                         (a team file can set "worktrees": false)
  --with-my-setup        Every session has your own setup. Without it the team is isolated (rein bring chooses
                         what comes in). Kept for the whole run: resume and add follow it

Options for a dynamic team (only with --dynamic):
  --members a,b,c        Starting members (optional; they count toward --max)
  --max <n>              Most active members at once (default: 8); rein team add refuses more
  --allow a,b,c          Personas the lead may recruit (default: any)
  --recruit-model <m>    Model for recruits (default: the team's, else the persona's)
  --recruit-effort <e>   Effort for recruits (default: the team's, else the persona's)
  --recruit-autocompact <w>
                         Auto-compact window for recruits (default: the team's --autocompact)

Members run in detached tmux sessions named rein-<run>-<member>. The lead runs in the session rein-<run>-lead-01,
shown in this terminal: Ctrl+B then D, or closing the terminal, leaves it running, and rein team attach comes back
to it. This terminal itself is the lead when rein is started inside tmux, on Windows, with a cloud provider's account or
with REIN_LEAD_TMUX=off.
A run is <folder>-<team>-NN and a member <persona>-NN, so sessions are named
like imgx-review-01-architect-01 and imgx-review-01-lead-01; they talk through Claude
Code's SendMessage tool using these names.
Without --run, add/attach/remove/status/stop act on the team of the session they run in
($REIN_TEAM_RUN), else on the team running in this folder; with several, status shows them all and
the others ask which one. attach and remove also take a persona when only one member has it
(rein team attach architect).
remove stops one member and keeps it in the record as removed: resume skips it, and its name is
never given to a new member. add brings a removed member back with its conversation: by persona
when only one of that persona was removed (add tester), or by name (add tester-01); --new starts a new
member instead (tester-02). A brought-back member counts toward a dynamic team's limit again.
refresh restarts members with their own conversation so their system prompt is composed again, after a
project context file changed (see rein context). Only idle or exited members restart: a busy one is
refused unless --force, which interrupts its work. --all takes every active member. The lead is not
restarted: its new context applies at its next rein team resume.
set --tier gives every session the model and effort of the new tier, keeping the ones set by hand,
and restarts the idle members whose values changed. A busy member takes them at its next restart
(rein team refresh, or refresh --all --force to restart them now), the lead at the next
rein team resume, and recruits from then on. set --no-worktrees and --worktrees change where members new to the
team work: the current ones stay where they are, and a removed one comes back to where it worked.
set --max changes a dynamic team's limit from the next rein team add, restarting nobody; a number
under the active members removes nobody, and add refuses until there is room. Raising it (set or
edit) takes your own terminal: a session, or a command with no terminal, can only lower it. The
lead keeps its instructions until rein team resume.
A dynamic team can start with the lead alone; it recruits with rein team add within the limits
above, after you approve the first team, and announces each change.
resume brings a team back after its terminal closed or the machine restarted: members that are
down start again in tmux resuming their own conversation (or as new sessions if they never saved
one), members still up are left alone, and the lead reopens here with its conversation, the
team prompt and REIN_TEAM_RUN, or, one that still runs in tmux, as it is (outside a terminal it only revives members and says how to open the
lead). Without <run> it acts on the session's own team ($REIN_TEAM_RUN), else this folder's
team that has something down; a stopped team is resumed only when named with <run> or --run.
A team that starts in a project with no context asks once, in a terminal, to set the context up first.
Model, effort, tier, window, mode and language come from the run.
Every session gets --autocompact 400000, and only the lead starts with Remote Control; REIN_LANG,
REIN_CLAUDE_BIN, REIN_AUTOCOMPACT and CLAUDE_CODE_AUTO_COMPACT_WINDOW are passed to the members.
A session's auto-compact window is the
first of: its own (team file, the menu's advanced options, or rein team add --autocompact), for a
recruit the recruits' (--recruit-autocompact, the menu or the file), the team's (--autocompact, the
menu or the file), REIN_AUTOCOMPACT, 400000. It is recorded in the run and kept by resume and
refresh. The lead also loads the rein hub (a single session does too; /hub shows its details),
a table above its prompt with each member's state, context, model, cost and activity (/team swaps
it for one line; REIN_HUB=off leaves it out).`,
    /** The end of the help, which a user of a team does not need (ADR 0025, section 5). */
    advanced: `Advanced:
  --quota usd=20, rein team quota --limit usd=20
                                         A limit in dollars on what the team's sessions cost, alone or beside the
                                         windows (5h=80,usd=20); margins: --margins usd=10,5,2. An estimate at list
                                         prices, not a hard cap
  rein team add <persona> --program opencode --model <provider/model> [--effort <variant>]
                                         Add a new member that runs on opencode, on that model. The first time for a
                                         provider you are asked, in a terminal of your own (rein opencode login first).
                                         It follows no --mode: it runs without asking, within rein's limits
  rein team tell <member|lead> < <file>  Inside a session of a team: send the text of the file to a member that runs on
                                         another program, or from it. Prints delivered, queued, not delivered or unknown.
                                         Between Claude sessions, SendMessage is used

  --profile <name>       Gateway profile for the lead and for every member that names none (see rein profile list);
                         with add: of a new member, else the team's. A brought-back member keeps its own,
                         and --profile with it is refused
  --profiles a=p,b=q     A profile for a persona (a=p) or for one member (b=q); a member's wins over its persona's
  --no-env               Ignore the REIN_* profile files: every session uses your own account

  REIN_LEAD_TMUX=off     Environment variable: the lead runs in the terminal itself, not in tmux`,
  },
};

export const teamHelpPt: typeof teamHelpEn = {
  teamHelp: {
    rest: 'Todos os comandos e opções: rein team --help',
    basic: `rein team - uma líder e membros em segundo plano, cada um uma sessão do Claude Code com uma persona

Uso:
  (onde se pede um <run>, o nome da equipe também serve quando aponta uma só execução desta pasta)
  rein team                              Menu (também: rein → Team): escolha uma equipe salva ou monte uma, e abra
  rein team <name> [options]             Abre a equipe salva <name>
  rein team --members a,b,c [options]    Abre uma equipe avulsa com essas personas como membros
  rein team --dynamic [options]          Abre uma equipe cuja líder recruta e remove membros
  rein team add <persona|member> [--new] [--name <n>] [--autocompact <w>] [--run <run>] [--print-cmd]
                                         Abre mais um membro, ou traz de volta um removido
                                         (--autocompact: a janela desse membro)
  rein team attach [<member>|lead] [--run <run>]
                                         Abre neste terminal um membro, ou a líder que roda no tmux (saia com
                                         Ctrl+B e depois D); sem nome, a líder
  rein team status [<run>]               Membros, nomes de sessão, estado e comandos de attach
  rein team status [<run>] --json        A mesma equipe como dados, para scripts: sem caminho, sessão nem conta
  rein team remove <member> [--discard] [--run <run>]
                                         Para um membro e o tira da equipe; a worktree e a branch dele vão junto
                                         quando integradas, senão ficam (--discard: descartadas)
  rein team copy [--run <run>]           Guarda o que não está em commit na pasta onde roda, em refs/rein/paused/<run>/,
                                         sem tocar nos arquivos, na branch nem no stage; nome de segredo fica fora
  rein team copy --delete [<date-time> | --all] [--run <run>]
                                         Apaga a cópia da execução; havendo várias, dê a data e hora, ou --all
  rein team sweep [<member>...] [--run <run>]
                                         Depois de um merge: volta à base a branch de um membro ocioso, remove
                                         a worktree de quem saiu e lista o trabalho que manteve
  rein team refresh <member>... | --all [--force] [--run <run>]
                                         Reinicia membros ociosos para pegarem o contexto atual do projeto
  rein team edit <team> [--tier <t>] [--worktrees | --no-worktrees] [--max <n>] [--project]
                                         Muda o tier de custo, as worktrees ou o limite de membros de uma equipe
                                         salva; nada é aberto (--project: só o arquivo do projeto)
  rein team set [--run <run>] [--tier <t>] [--worktrees | --no-worktrees] [--max <n>]
                                         Muda o tier de custo, as worktrees ou o limite de membros de uma equipe
                                         rodando; uma sessão não sobe o limite
  rein team quota [<run>] [--limit <5h=70,7d=50>] [--margins <10,5,2>]... [--resume auto|manual]
                  [--max-resumes <n>] [--max-wait-hours <n>] [--off] [--continue]
                                         Mostra o limite de cota de uma equipe rodando, ou o muda, em % de
                                         uma janela ou em dólares (--limit usd=20); uma sessão
                                         não o afrouxa (limite maior, --off, margens menores, --continue),
                                         nem muda limite ou margem com a equipe retida
  rein team calls [<run>] [--max-model-calls <warn=100,stop=200|off>]
                                         Mostra o limite de chamadas ao modelo por turno, ou o muda; uma sessão
                                         não o afrouxa (número maior, off)
  rein team stop [<run>]                 Para os membros em segundo plano e depois a líder no tmux (não de
                                         dentro da equipe), e remove as worktrees integradas
  rein team resume [<run>] [--run <run>] [--print-cmd] [--context] [--with-my-setup] [--tier <t>]
                  [--worktrees | --no-worktrees]
                                         Traz uma equipe de volta: reinicia os membros que faltam, reabre a
                                         líder aqui (--tier, --worktrees: muda antes, como rein team set;
                                         --context: antes, uma sessão guiada atualiza o contexto do projeto;
                                         --with-my-setup: uma equipe de antes do isolamento fica com a sua
                                         configuração, ou volta a ela)
  rein team list                         Equipes salvas, rodando e retomáveis, cada execução com o nome da equipe
  rein team prune [<run>... | --all] [--yes] [--dry-run] [--discard]
                                         Apaga execuções antigas: escolha as desta pasta (--all: de todas), ou
                                         dê os nomes; só os registros do rein, as conversas do Claude Code ficam;
                                         também fecha as sessões tmux da execução cujo programa saiu.
                                         Execução com worktree de trabalho não integrado fica (--discard: descarta);
                                         quadros de tarefas são arquivados (--discard: não)

Opções para abrir uma equipe:
  --members a,b,c        Personas, numeradas (architect-01, architect-02)
  --name <team>          Nome da equipe nas sessões (padrão: o da equipe salva, senão um ao acaso)
  --lang <tag>, --pt     Idioma da persona em todas as sessões; sozinho, o menu nesse idioma
  --tier <t>             Tier de custo: low, medium (padrão) ou high; escolhe o modelo e o effort de cada persona
                         (veja rein --list; o arquivo da equipe define "tier")
  --model <m>            Modelo de todas as sessões (padrão: o de cada persona no tier; o arquivo define por membro)
  --effort <e>           Effort de todas as sessões (padrão: o de cada persona no tier)
  --autocompact <w>      Janela de compactação de todas as sessões: tokens a partir de 100k, auto ou off
                         (padrão: $REIN_AUTOCOMPACT, senão 400000; o arquivo da equipe define por sessão)
  --safe, --mode <m>     Sai do modo yolo em todas as sessões (padrão: yolo).
                         auto: um classificador recusa o que parece arriscado, o resto roda; nem todo modelo tem
  --save <name>          Salva a definição: no .rein/teams do projeto, num projeto git, senão na sua pasta de
                         configuração (~/.config/rein/teams)
  --project              Com --save: salva no .rein/teams do projeto, onde quer que ele esteja
  --user                 Com --save: salva na sua pasta de configuração, para todo projeto
  --print-cmd            Mostra os comandos que rodaria, sem abrir nada (também: add, resume)
  --quota <5h=80,7d=60>  Limita o uso da cota da conta pela equipe, em porcento de cada janela (80 vale para as duas);
                         a equipe é avisada, depois salva o trabalho, depois é parada. Só contas de assinatura
  --quota-margins <10,5,2>  Aviso, checkpoint e parada ficam isto abaixo do limite (7d=15,8,3 para uma janela)
  --quota-resume auto|manual  O que vem depois de uma parada (padrão: auto)
  --max-model-calls <warn=100,stop=200|off>  Chamadas ao modelo que uma sessão faz num turno antes do aviso e da parada
                         (padrão 100 e 200): o membro escreve à líder, a líder avisa você
  --no-worktrees         Num repositório git, os membros usam a mesma pasta em vez de uma worktree cada um
                         (o arquivo da equipe pode definir "worktrees": false)
  --with-my-setup        Toda sessão tem a sua configuração pessoal. Sem ele a equipe é isolada (rein bring
                         escolhe o que entra). Vale pela run toda: resume e add seguem

Opções de uma equipe dinâmica (só com --dynamic):
  --members a,b,c        Membros iniciais (opcional; contam para --max)
  --max <n>              Máximo de membros ativos ao mesmo tempo (padrão: 8); rein team add recusa além disso
  --allow a,b,c          Personas que podem ser recrutadas (padrão: todas)
  --recruit-model <m>    Modelo dos recrutas (padrão: o da equipe ou persona)
  --recruit-effort <e>   Effort dos recrutas (padrão: o da equipe ou persona)
  --recruit-autocompact <w>
                         Janela de compactação dos recrutas (padrão: o --autocompact da equipe)

Os membros rodam em sessões tmux separadas chamadas rein-<run>-<member>. A líder roda na sessão rein-<run>-lead-01,
mostrada neste terminal: Ctrl+B e depois D, ou fechar o terminal, a deixam rodando, e rein team attach volta a
ela. O próprio terminal é a líder quando o rein é aberto dentro do tmux, no Windows, com a conta de um provedor de
nuvem ou com REIN_LEAD_TMUX=off.
Uma execução é <pasta>-<equipe>-NN e um membro <persona>-NN, então as sessões se chamam
como imgx-review-01-architect-01 e imgx-review-01-lead-01; elas conversam pela ferramenta SendMessage do Claude
Code usando esses nomes.
Sem --run, add/attach/remove/status/stop valem para a equipe da própria sessão
($REIN_TEAM_RUN), senão para a equipe rodando nesta pasta; havendo várias, status mostra todas e
os outros perguntam qual. attach e remove também aceitam uma persona quando só um membro a tem
(rein team attach architect).
remove para um membro e o mantém no registro como removido: o resume o pula, e o nome dele nunca é
dado a um membro novo. add traz um membro removido de volta com a conversa dele: pela persona
quando só um dela foi removido (add tester), ou pelo nome (add tester-01); --new abre um membro
novo (tester-02). Um membro trazido de volta volta a contar no limite de uma equipe dinâmica.
refresh reinicia membros com a própria conversa para o prompt de sistema ser montado de novo, depois que
um arquivo de contexto do projeto mudou (veja rein context). Só membros ociosos ou encerrados reiniciam:
um ocupado é recusado sem --force, que interrompe o trabalho dele. --all pega todo membro ativo. A
líder não é reiniciada: o contexto novo vale no próximo rein team resume.
set --tier dá a toda sessão o modelo e o effort do tier novo, mantendo os definidos à mão,
e reinicia os membros ociosos cujos valores mudaram. Um membro ocupado os pega no próximo reinício
(rein team refresh, ou refresh --all --force para reiniciá-los agora), a líder no próximo
rein team resume, e os recrutas daí em diante. set --no-worktrees e --worktrees mudam onde trabalham os membros
novos: os atuais ficam onde estão, e um removido volta para onde trabalhava.
set --max muda o limite de uma equipe dinâmica a partir do próximo rein team add, sem reiniciar ninguém;
um número abaixo dos membros ativos não remove ninguém, e add recusa até haver espaço. Subi-lo (set ou
edit) pede um terminal seu: uma sessão, ou um comando sem terminal, só o abaixa. A
líder mantém as instruções até o rein team resume.
Uma equipe dinâmica pode começar só com a líder; ela recruta com rein team add dentro dos limites
acima, depois que você aprova a primeira equipe, e avisa cada mudança.
resume traz uma equipe de volta depois que o terminal fechou ou a máquina reiniciou: os membros
caídos abrem de novo no tmux retomando a própria conversa (ou como sessões novas, se nunca salvaram
uma), os que estão de pé ficam como estão, e a líder reabre aqui com a conversa, o
prompt da equipe e REIN_TEAM_RUN, ou, a que ainda roda no tmux, como está (fora de um terminal só revive os membros e diz como abrir a
líder). Sem <run>, vale para a equipe da própria sessão ($REIN_TEAM_RUN), senão para a desta
pasta que tem algo caído; uma equipe parada só é retomada quando indicada com <run> ou --run.
Uma equipe que começa num projeto sem contexto pergunta uma vez, num terminal, se é para prepará-lo antes.
Modelo, effort, tier, janela, modo e idioma vêm da execução.
Toda sessão recebe --autocompact 400000, e só a líder começa com Remote Control; REIN_LANG,
REIN_CLAUDE_BIN, REIN_AUTOCOMPACT e CLAUDE_CODE_AUTO_COMPACT_WINDOW passam para os membros.
A janela de compactação de uma sessão é a
primeira de: a própria (arquivo da equipe, opções avançadas do menu, ou rein team add --autocompact), para um
recruta a dos recrutas (--recruit-autocompact, do menu ou do arquivo), a da equipe (--autocompact, do
menu ou do arquivo), REIN_AUTOCOMPACT, 400000. Ela fica no registro da execução e é mantida por resume e
refresh. A líder também carrega o rein hub (uma sessão avulsa também; /hub mostra os detalhes),
uma tabela acima do prompt com o estado, o contexto, o modelo, o custo e a atividade de cada membro (/team a
troca por uma linha; REIN_HUB=off a deixa de fora).`,
    advanced: `Avançado:
  --quota usd=20, rein team quota --limit usd=20
                                         Um limite em dólares sobre o que as sessões da equipe gastam, sozinho ou com
                                         as janelas (5h=80,usd=20); margens: --margins usd=10,5,2. É uma estimativa a
                                         preço de tabela, não um teto rígido
  rein team add <persona> --program opencode --model <provider/model> [--effort <variant>]
                                         Acrescenta um membro novo em opencode, nesse modelo. Na primeira vez de um
                                         provedor, pergunta num terminal seu (antes, rein opencode login).
                                         Ele não segue o --mode: roda sem perguntar, nos limites do rein
  rein team tell <member|lead> < <file>  Numa sessão de uma equipe: manda o texto do arquivo a um membro que roda em
                                         outro programa, ou dele. Mostra entregue, na fila, não entregue ou incerto.
                                         Entre sessões do Claude usa-se o SendMessage

  --profile <name>       Perfil de gateway da líder e de todo membro que não indica um (veja rein profile list);
                         com add: o do membro novo, senão o da equipe. Um membro trazido de volta mantém o dele,
                         e --profile com ele é recusado
  --profiles a=p,b=q     Um perfil para uma persona (a=p) ou para um membro (b=q); o do membro vence o da persona
  --no-env               Ignora os arquivos de perfil REIN_*: toda sessão usa a sua própria conta

  REIN_LEAD_TMUX=off     Variável de ambiente: a líder roda no próprio terminal, fora do tmux`,
  },
};
