/** The texts of `rein --help`, `rein help <command>` and `rein help all`, which the lead's manual shares in part (ADR 0009). Commands, flags and values keep their names in every language. */
export const helpEn = {
  help: {
    /** `rein --help`: what a first day needs, whole in a terminal of 80 by 24. The rest is in `main`. */
    basic: `rein - launch Claude Code with a persona

Usage:
  rein                        Menu: a persona session, a team, or a new persona
  rein --<persona> [args...]  Start claude with that persona (yolo by default)
  rein --plain [args...]      Start claude with rein's defaults, no persona
  rein team                   Start a team, or bring one back
  rein context new            Claude writes this project's instructions
  rein persona new            Claude writes a new persona

Options:
  --list             List the personas
  --last             With a persona: resume its latest session in this folder
  --safe             Keep Claude's normal permission prompts
  --mode <mode>      auto (a classifier decides what runs), acceptEdits, plan
  --pt               Portuguese, in Claude and in menus (--lang <tag>: other)
  --repo-only        Only this repository's context, none of your own
  --print-cmd        Print the claude command instead of running it

Other arguments go to claude (e.g. -c, --model opus, "a prompt").
rein help <command>: one of team, context, persona, project, memory, note, read
rein help all: every command, option and environment variable`,
    /** Around the part of one command. */
    usage: 'Usage:',
    rest: 'Every command and option: rein help all',
    /** The `rein context` and `rein project` lines. */
    context: `  rein context [status [<persona>]]
                              Show this project's context files and their size
  rein context new [<all|persona>...] [--repo|--project|--global] [--mode <mode>|--safe]
                              Have Claude write this project's instructions for a persona: it reads
                              the project and asks. Saved in .rein/personas/en (git ignores it), or in
                              your private folder for this project when rein keeps the files outside
                              the repository; --project and --global choose a private layer. It starts in
                              the default mode (every write asks), and when it ends rein shows
                              what changed and asks whether to keep it
  rein context review         Finish the review a closed terminal left
  rein context edit <all|persona> [--repo|--project|--global]
                              Edit a context file by hand, in the same place (--global: yours for
                              every project)
  rein context promote <all|persona> [--replace]
                              Move your file for this project into the repository
                              (--replace: take the place of the one there, as the user approved it)
  rein context link <key>     Use that project's private context in this one, e.g. after it moved
  rein context decline [--undo]
                              Do not have a team's lead set this project up (--undo: offer it again)
  rein project store [repo|external] [--gitignore|--no-gitignore]
                     [--specs ignored|tracked] [--board run|project]
                              Show where this project's rein files are kept, or move them: outside
                              the repository, or in its .rein/ (--gitignore: git ignores .rein/;
                              --specs tracked: git tracks the specs; --board project: the
                              project's teams share one task board)
  rein project store --worktrees <folder>|repo|default [--all-projects] [--copy-ignored]
                              Choose where the worktrees of new teams go, for this project or all
                              (default: remove the choice, back to the project's .rein/worktrees, or
                              ~/rein/<project>/worktrees when that cannot be used;
                              --copy-ignored: ignored files such as .env go there too, also when
                              the folder cannot protect them)`,
    /** `userDir`: where the user's own personas are; `context`: the lines above. */
    main: (userDir: string, context: string): string => `rein - launch Claude Code with a persona

Usage:
  rein                        Interactive menu: one persona session, project instructions, a new persona or a team
  rein --<persona> [args...]  Start claude with that persona (yolo by default)
  rein --plain [args...]      Start claude with rein's defaults, no persona
  rein persona new [<name>] [--global|--project|--repo] [--mode <mode>|--safe]
                              Have Claude write a new persona: it reads the project and asks. It goes
                              where this project keeps its files (.rein/personas, or your private folder for it),
                              else in your own personas; --global, --project and --repo choose. It starts in
                              the default mode (every write asks)
  rein persona copy <persona>... [--lang <lang>] [--mode <mode>|--safe]
                              Have Claude write a copy of built-in personas in your language to read. rein
                              never sends it to a model; it is a translation and may differ from the English
  rein team [...]             Start or manage a team of personas (rein team --help)
  rein read [--lang <lang>] [--translate|--no-translate]
                              Write one page with this project's specs, research, notes, task boards and ADRs,
                              to read and hear in a browser, and say where it is. It opens nothing, and
                              the file stays in rein's own folder: it holds your notes, do not share it
  rein setup                  Show the setup a Claude session left for this project, and apply or delete it. The menus
                              and rein team resume show it by themselves
  rein setup facts            What the skill /rein:setup reads in a session: the project, the machine and the choices, as JSON
  rein setup save             Keep the plan it drafted, from standard input. It changes nothing until you say yes to it
  rein setup show <all|persona>
                              Print the project's present instructions, for a change to start from
  rein note [<subject>]       Inside a session of a team, or one started with a persona: write a note of the project
                              from standard input (first line: its description). Without <subject>, the session's
                              own; an empty input deletes. For a session without the write_note tool. With a
                              <subject>, lines right after the description say where it comes from and how to
                              check it: source: (needed), type:, paths:, check_file:, check_text:
  rein memory                 Say yes or no to the preferences and facts that wait, in a terminal
  rein memory status          The notes with a subject that are to check, and why
  rein memory curate          Look after the memory now; --off and --on: whether it also runs by itself
  rein memory undo [<review>] Take back a review, the last one when none is named
  rein memory install         Write rein's memory files in this repository, as its first start does;
                              --all-projects: let rein do that by itself again
  rein memory uninstall       Take them out and keep them out; --all-projects: install by itself nowhere
  rein report [--days <1-14>] [--claude]
                              Write one text file here with the versions in use and rein's log of the
                              last days (3), to send with a bug report; --claude adds the known lines
                              of Claude Code's logs, with none of their text. Sends nothing
  rein log [on|off] [rein|claude]
                              Say whether rein's log and Claude Code's debug log are kept, where and
                              how large; on and off change one or both for every project.
                              REIN_LOG=0 turns both off for one command
  rein secret                 Say whether sessions are kept from reading the passwords of .env
  rein secret on|off          Change that, for every project; off only at your own terminal
  rein secret list            The names in the project's .env and .env.local, each set or empty;
                              never a value
  rein secret add <NAME> [--for "<why>"]
                              Add NAME= to the project's .env, for you to fill in; git must ignore it
  rein secret run <NAME>... -- <command>
                              Run the command with those values in its environment and hide them in
                              what it prints; --all instead of names gives it every one, and hides
                              those of 8 characters or more. It runs with pipes, not a terminal
  rein bring                  What of your own setup this project's isolated sessions get, and what
                              stays out
  rein bring add <kind> <name> [--everyone]
                              Bring one in: a hook, a plugin, a server or your instructions to
                              rein by name; a skill, an agent, a command or your CLAUDE.md as a
                              copy. --everyone writes it in the repository
  rein bring edit|remove <kind> <name>
                              Edit the copy, or take it out
${context}

Options:
  --persona <name>   Same as --<name>
  --lang <tag>       Persona language (default: en, or $REIN_LANG); e.g. pt-BR
  --pt               Shortcut for --lang pt-BR
                     With no persona and no other argument, either one opens the menu in
                     that language (the menu speaks en and pt-BR)
  --safe             Keep Claude's normal permission prompts (same as --mode default)
  --mode <mode>      yolo | default | acceptEdits | auto | plan
                     auto: a classifier refuses what looks unsafe, the rest runs
  --repo-only        Take the context from this repository alone: your own skills, commands, agents,
                     plugins, hooks, MCP servers and CLAUDE.md files stay out, and those of your
                     claude.ai account. A server of its .mcp.json starts once you say yes to it.
                     Also for rein team. It is not a security sandbox
  -i, --interactive  Open the menu even with other arguments
  --list             List available personas, with their model and effort in each team cost tier
                     and where a team member with it works
  --last             With a persona: resume this folder's latest saved session of it
                     (starts a new one if there is none)
  --print-cmd        Print the claude command instead of running it
  -h, --help         Show the basics; rein help <command> shows one command, rein help all everything
  --version          Show rein's version; so does rein version

Any other argument is passed to claude (e.g. -c, --model opus, "a prompt").
A request needs no quotes (rein fix the login page). Quote it beside an option of claude's (other
than -p, -c or --verbose before it), and when its first word is a command of claude's (update).
A persona can set a default --model and --effort (see --list); passing either replaces it.
New persona sessions are named <folder>-<persona>-<NN> unless you pass --name, -c or --resume.
A session only keeps its number once you send it a message; empty ones are not saved.
Every session compacts at 400K tokens (--autocompact 400000); pass --autocompact to change it.
Interactive sessions start with Remote Control on (--remote-control), so claude.ai and the app can drive them;
in a team, only the lead does.

Personas: built-in, then <lang>/<name>.md files in ${userDir} (yours),
then in .rein/personas of the current project (shared through its repository); later ones win.
A persona file declares its file name as "name:" in its frontmatter; without it, rein does not load it.
Environment: REIN_LANG (default persona and menu language), REIN_CLAUDE_BIN (claude binary),
             REIN_AUTOCOMPACT (auto-compact window, default 400000; off = leave it to claude),
             REIN_REMOTE_CONTROL (off = no Remote Control),
             REIN_HUB (off = no rein hub above the prompt of a team lead or a single session),
             REIN_UPDATE_NOTICE (off = never ask npm for a newer rein, nor say there is one)

Advanced:
  rein mcp [--only <folder>]...
                              Serve your teams and personas to another AI program (MCP, over standard
                              input and output): the teams, their status and boards, and the text of a
                              persona. Without --only, the program sees every team
  rein mcp config [--client claude-desktop|claude-code] [--only <folder>]...
                              Print the configuration that has Claude Desktop or Claude Code start it
  rein profile <list|add|edit|key|remove|use|import|test>
                              Keep the gateway profiles of the REIN_* files; the key is asked in a hidden
                              field in a terminal (rein profile --help)
  rein opencode login <provider>
                              Log in to a model provider for the opencode members of this project's
                              teams; run it in the project, in a terminal of your own
  rein opencode logout <provider> [--yes]
                              Delete the key saved for a provider and the members' conversations on it, in this
                              project; --yes where there is no terminal to ask in
  rein opencode allow [<host:port> | --remove <host:port>]
                              Let the opencode members of this project reach an address of this machine or
                              of your network, or list and close them; in a terminal of your own

  --profile <name>   Use a gateway profile from the REIN_* files (.env, .env.local, user profiles.env).
                     rein team takes it too (rein team --help)
  --no-env           Ignore those files in this session`,
  },
};

export const helpPt: typeof helpEn = {
  help: {
    basic: `rein - abre o Claude Code com uma persona

Uso:
  rein                        Menu: sessão de persona, equipe ou persona nova
  rein --<persona> [args...]  Abre o claude com essa persona (yolo por padrão)
  rein --plain [args...]      Abre o claude com os padrões do rein, sem persona
  rein team                   Abre uma equipe, ou traz uma de volta
  rein context new            O Claude escreve as instruções do projeto
  rein persona new            O Claude escreve uma persona nova

Opções:
  --list             Lista as personas
  --last             Com uma persona: retoma a última sessão dela nesta pasta
  --safe             Mantém os pedidos de permissão normais do Claude
  --mode <mode>      auto (classificador decide o que roda), acceptEdits, plan
  --pt               Português, no Claude e nos menus (--lang <tag>: outro)
  --repo-only        Só o contexto deste repositório, sem o seu
  --print-cmd        Mostra o comando claude em vez de rodá-lo

Outros argumentos vão para o claude (p. ex. -c, --model opus, "um pedido").
rein help <command>: team, context, persona, project, memory, note ou read
rein help all: todos os comandos, opções e variáveis de ambiente`,
    usage: 'Uso:',
    rest: 'Todos os comandos e opções: rein help all',
    context: `  rein context [status [<persona>]]
                              Mostra os arquivos de contexto do projeto e o tamanho
  rein context new [<all|persona>...] [--repo|--project|--global] [--mode <mode>|--safe]
                              O Claude escreve as instruções do projeto para uma persona: lê
                              o projeto e pergunta. Ficam em .rein/personas/en (o git ignora), ou na
                              sua pasta privada deste projeto quando o rein guarda os arquivos fora
                              do repositório; --project e --global escolhem uma camada privada.
                              Começa no modo default (toda escrita pergunta) e, no fim, o rein
                              mostra o que mudou e pergunta se é para manter
  rein context review         Termina a revisão que um terminal fechado deixou
  rein context edit <all|persona> [--repo|--project|--global]
                              Edita à mão um arquivo de contexto, no mesmo lugar (--global: o seu,
                              para todo projeto)
  rein context promote <all|persona> [--replace]
                              Leva o seu arquivo deste projeto para o repositório
                              (--replace: no lugar do que está lá, como o usuário aprovou)
  rein context link <key>     Usa neste projeto o contexto privado daquele, p. ex. depois de movê-lo
  rein context decline [--undo]
                              A líder de uma equipe não prepara este projeto (--undo: oferecer
                              de novo)
  rein project store [repo|external] [--gitignore|--no-gitignore]
                     [--specs ignored|tracked] [--board run|project]
                              Mostra onde ficam os arquivos do rein deste projeto, ou os move: fora
                              do repositório, ou no .rein/ dele (--gitignore: o git ignora .rein/;
                              --specs tracked: o git rastreia as specs; --board project: as equipes
                              do projeto usam o mesmo quadro de tarefas)
  rein project store --worktrees <folder>|repo|default [--all-projects] [--copy-ignored]
                              Escolhe onde ficam as worktrees das equipes novas, deste projeto ou
                              de todos (default: desfaz a escolha e volta para .rein/worktrees do
                              projeto, ou ~/rein/<projeto>/worktrees quando essa não serve;
                              --copy-ignored: arquivos ignorados como .env vão junto, mesmo quando
                              a pasta não os protege)`,
    main: (userDir, context) => `rein - abre o Claude Code com uma persona

Uso:
  rein                        Menu interativo: sessão de uma persona, instruções do projeto, persona nova ou equipe
  rein --<persona> [args...]  Abre o claude com essa persona (yolo por padrão)
  rein --plain [args...]      Abre o claude com os padrões do rein, sem persona
  rein persona new [<name>] [--global|--project|--repo] [--mode <mode>|--safe]
                              O Claude escreve uma persona nova: lê o projeto e pergunta. Ela vai
                              para onde o projeto guarda os arquivos (.rein/personas, ou a sua pasta privada dele),
                              senão para as suas personas; --global, --project e --repo escolhem. Começa no
                              modo default (toda escrita pergunta)
  rein persona copy <persona>... [--lang <lang>] [--mode <mode>|--safe]
                              O Claude escreve, para você ler, uma cópia de personas embutidas no seu idioma. O rein
                              nunca a envia a um modelo; é uma tradução e pode diferir do inglês
  rein team [...]             Abre ou gerencia uma equipe de personas (rein team --help)
  rein read [--lang <lang>] [--translate|--no-translate]
                              Grava uma página com as specs, pesquisas, notas, quadros de tarefas e ADRs
                              do projeto, para ler e ouvir no navegador, e diz onde ela está. Não abre
                              nada, e o arquivo fica na pasta do próprio rein: tem as suas notas, não o
                              compartilhe
  rein setup                  Mostra a configuração que uma sessão do Claude deixou para este projeto, e a aplica ou apaga.
                              Os menus e rein team resume a mostram sozinhos
  rein setup facts            O que a skill /rein:setup lê numa sessão: o projeto, a máquina e as opções, em JSON
  rein setup save             Guarda o plano que ela rascunhou, da entrada padrão. Nada muda até você dizer sim a ele
  rein setup show <all|persona>
                              Mostra as instruções atuais do projeto, de onde uma mudança parte
  rein note [<subject>]       Numa sessão de uma equipe, ou aberta com uma persona: grava uma nota do projeto
                              a partir da entrada padrão (primeira linha: a descrição). Sem <subject>, a nota
                              da própria sessão; entrada vazia apaga. Para quem não tem a ferramenta write_note. Com
                              um <subject>, as linhas logo depois da descrição dizem de onde vem e como
                              conferir: source: (obrigatória), type:, paths:, check_file:, check_text:
  rein memory                 Num terminal, diga sim ou não às preferências e fatos que esperam
  rein memory status          As notas com assunto que estão por conferir, e por quê
  rein memory curate          Cuida da memória agora; --off e --on: se isso também roda sozinho
  rein memory undo [<review>] Desfaz uma revisão, a última quando nenhuma é indicada
  rein memory install         Grava os arquivos de memória do rein neste repositório, como no primeiro uso;
                              --all-projects: o rein volta a fazer isso sozinho
  rein memory uninstall       Tira os arquivos e não os regrava; --all-projects: não instala sozinho em lugar nenhum
  rein report [--days <1-14>] [--claude]
                              Grava aqui um arquivo de texto com as versões em uso e o log do rein
                              dos últimos dias (3), para um relato de problema; --claude junta as
                              linhas conhecidas dos logs do Claude Code, sem o texto delas. Nada envia
  rein log [on|off] [rein|claude]
                              Diz se o log do rein e o de depuração do Claude Code são guardados,
                              onde e o tamanho; on e off mudam um ou os dois para todos os projetos.
                              REIN_LOG=0 desliga os dois para um comando
  rein secret                 Diz se as sessões são impedidas de ler as senhas do .env
  rein secret on|off          Muda isso, para todos os projetos; off só no seu próprio terminal
  rein secret list            Os nomes no .env e no .env.local do projeto, cada um preenchido ou
                              vazio; nunca um valor
  rein secret add <NAME> [--for "<why>"]
                              Acrescenta NOME= ao .env do projeto, para você preencher; o git precisa
                              ignorá-lo
  rein secret run <NAME>... -- <command>
                              Executa o comando com esses valores no ambiente e os esconde no que ele
                              imprime; --all no lugar dos nomes entrega todos, e esconde os de 8
                              caracteres ou mais. Ele roda com pipes, não num terminal
  rein bring                  O que da sua própria configuração as sessões isoladas deste projeto
                              recebem, e o que fica de fora
  rein bring add <kind> <name> [--everyone]
                              Traz um item: hook, plugin, servidor ou instruções ao rein pelo
                              nome; skill, agente, comando ou o seu CLAUDE.md como cópia.
                              --everyone escreve no repositório
  rein bring edit|remove <kind> <name>
                              Edita a cópia, ou tira
${context}

Opções:
  --persona <name>   O mesmo que --<name>
  --lang <tag>       Idioma da persona (padrão: en, ou $REIN_LANG); p. ex. pt-BR
  --pt               Atalho para --lang pt-BR
                     Sem persona e sem outro argumento, qualquer um dos dois abre o menu
                     nesse idioma (o menu fala en e pt-BR)
  --safe             Mantém os pedidos de permissão normais do Claude (o mesmo que --mode default)
  --mode <mode>      yolo | default | acceptEdits | auto | plan
                     auto: um classificador recusa o que parece arriscado, o resto roda
  --repo-only        Usa só o contexto deste repositório: ficam de fora as suas skills, comandos,
                     agentes, plugins, hooks, servidores MCP e arquivos CLAUDE.md, e os da sua conta
                     do claude.ai. Um servidor do .mcp.json dele inicia depois do seu sim.
                     Vale também no rein team. Não é um sandbox de segurança
  -i, --interactive  Abre o menu, mesmo com outros argumentos
  --list             Lista as personas, com o modelo e o effort de cada uma em cada tier de custo
                     de equipe e onde trabalha um membro com ela
  --last             Com uma persona: retoma a última sessão salva dela nesta pasta
                     (abre uma nova se não houver)
  --print-cmd        Mostra o comando claude em vez de rodá-lo
  -h, --help         Mostra o básico; rein help <command> mostra um comando, rein help all tudo
  --version          Mostra a versão do rein; rein version também

Qualquer outro argumento vai para o claude (p. ex. -c, --model opus, "um pedido").
Um pedido dispensa aspas (rein fix the login page). Ponha aspas junto de uma opção do claude (fora
-p, -c e --verbose antes dele) e quando a primeira palavra é um comando do claude (update).
Uma persona pode definir um --model e um --effort padrão (veja --list); passar um deles o substitui.
Sessões novas de persona se chamam <pasta>-<persona>-<NN>, a menos que você passe --name, -c ou --resume.
Uma sessão só guarda o número depois que você manda uma mensagem; as vazias não são salvas.
Toda sessão compacta em 400 mil tokens (--autocompact 400000); passe --autocompact para mudar.
Sessões interativas começam com o Remote Control ligado (--remote-control), para o claude.ai e o app
as conduzirem; numa equipe, só a líder.

Personas: embutidas, depois <lang>/<name>.md em ${userDir} (suas),
depois em .rein/personas do projeto atual (compartilhadas pelo repositório); a de depois vence.
O arquivo de uma persona declara o nome dele em "name:" no cabeçalho; sem isso, o rein não o carrega.
Ambiente: REIN_LANG (idioma padrão da persona e do menu), REIN_CLAUDE_BIN (binário do claude),
          REIN_AUTOCOMPACT (janela de compactação, padrão 400000; off = fica por conta do claude),
          REIN_REMOTE_CONTROL (off = sem Remote Control),
          REIN_HUB (off = sem o rein hub acima do prompt da líder ou de uma sessão avulsa),
          REIN_UPDATE_NOTICE (off = não perguntar ao npm por um rein mais novo, nem avisar)

Avançado:
  rein mcp [--only <folder>]...
                              Serve as suas equipes e personas a outro programa de IA (MCP, pela entrada e
                              saída padrão): as equipes, o estado e os quadros delas, e o texto de uma
                              persona. Sem --only, o programa vê todas as equipes
  rein mcp config [--client claude-desktop|claude-code] [--only <folder>]...
                              Mostra a configuração para o Claude Desktop ou o Claude Code abrirem isso
  rein profile <list|add|edit|key|remove|use|import|test>
                              Cuida dos perfis de gateway dos arquivos REIN_*; a chave é pedida num campo
                              oculto, num terminal (rein profile --help)
  rein opencode login <provider>
                              Faz login num provedor de modelos para os membros em opencode das equipes
                              deste projeto; rode no projeto, num terminal seu
  rein opencode logout <provider> [--yes]
                              Apaga a chave salva de um provedor e as conversas dos membros nele, neste
                              projeto; --yes onde não há terminal para perguntar
  rein opencode allow [<host:port> | --remove <host:port>]
                              Deixa os membros em opencode deste projeto alcançarem um endereço desta máquina
                              ou da sua rede, ou lista e fecha; num terminal seu

  --profile <name>   Usa um perfil de gateway dos arquivos REIN_* (.env, .env.local, profiles.env do usuário).
                     rein team também aceita (rein team --help)
  --no-env           Ignora esses arquivos nesta sessão`,
  },
};
