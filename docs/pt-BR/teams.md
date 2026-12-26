# Equipes

[← rein](README.md) · [English](../en/teams.md)

**Nesta página**

- [O menu da equipe](#o-menu-da-equipe)
- [Onde a líder roda](#onde-a-líder-roda)
- [Nomes, várias equipes e a trava](#nomes-várias-equipes-e-a-trava)
- [A líder só coordena](#a-líder-só-coordena)
- [Como as sessões conversam e rodam](#como-as-sessões-conversam-e-rodam)
- [Iniciar uma equipe: opções e verificações](#iniciar-uma-equipe-opções-e-verificações)
- [O limite de cota](#o-limite-de-cota)
- [O limite de chamadas ao modelo em um turno](#o-limite-de-chamadas-ao-modelo-em-um-turno)
- [Como o trabalho flui](#como-o-trabalho-flui)
- [Janela de compactação por sessão](#janela-de-compactação-por-sessão)
- [Onde as equipes ficam guardadas](#onde-as-equipes-ficam-guardadas)
- [O arquivo da equipe](#o-arquivo-da-equipe)
- [Requisitos e limites](#requisitos-e-limites)

`rein team` inicia várias sessões do Claude Code que trabalham juntas. O terminal em que você o roda
vira a **líder**, que planeja, delega e decide, mas não muda o projeto; cada **membro** roda em uma
sessão tmux própria, em segundo plano, com a sua persona, e faz o trabalho.

```sh
rein team                                  # menu: escolha uma equipe salva ou monte uma (também: rein → Equipe)
rein team --members architect,reviewer     # equipe ad hoc, sem menu
rein team --dynamic                        # a líder recruta membros conforme o trabalho pede
rein team feature                          # inicia a equipe salva "feature"
rein team add debugger                     # mais um membro em segundo plano
rein team attach reviewer                  # abre um membro aqui (para sair: Ctrl+B e depois D)
rein team attach lead                      # volta para a líder
rein team status                           # membros, nomes de sessão, modelo·effort, ocioso/ocupado, comandos de attach
rein team remove debugger                  # para um membro e o tira da equipe (--discard descarta também o trabalho não integrado)
rein team add debugger                     # ...e depois o traz de volta com a conversa dele
rein team refresh developer                # reinicia um membro para ele pegar o contexto novo do projeto
rein team edit review --tier low           # muda o tier de custo, as worktrees ou o limite de membros de uma equipe salva
rein team set --tier low                   # o mesmo, para uma equipe em execução
rein team sweep                            # depois de um merge: volta a worktree de cada membro à base
rein team copy                             # guarda o que não está em commit nesta pasta (uma pausa)
rein team stop                             # para os membros em segundo plano
rein team resume                           # traz uma equipe de volta depois que o terminal fechou ou o computador reiniciou
rein team list                             # equipes salvas, em execução e retomáveis
rein team prune                            # escolha runs antigas desta pasta para apagar (só arquivos do rein; as conversas do Claude Code ficam)
```

Ao iniciar, o rein mostra o nome da sessão e o comando `tmux attach` de cada membro, e então abre a líder:

```text
◇  Team imgx-design-review-01: 2 members started in the background (yolo):

   architect-01   session imgx-design-review-01-architect-01   tmux attach -t rein-imgx-design-review-01-architect-01
   reviewer-01    session imgx-design-review-01-reviewer-01    tmux attach -t rein-imgx-design-review-01-reviewer-01
```

A partir daí a líder trabalha para você: aqui ela relata uma mudança que o reviewer verificou, com o
[hub do rein](hub.md) acima do prompt.

![A líder relata uma mudança verificada e pergunta se deve adicionar um membro devops para o merge](../images/team-done.pt-BR.svg)

## O menu da equipe

`rein team` (ou **Equipe** no primeiro passo do `rein`) começa perguntando o que fazer. Ele lista
só as escolhas que existem:

- **Retomar uma equipe**: uma das equipes desta pasta que pode ser [retomada](team-lifecycle.md#retomar-uma-equipe). A retomada começa
  na hora, pois não cria nada novo.
- **Iniciar uma equipe salva**: cada uma tem o rótulo `· sua` (salva em `~/.config/rein/teams`) ou `· do projeto`
  (em `.rein/teams`), por exemplo `arch-council · sua`; a que está em destaque mostra também a pasta e os
  membros, ou por que não pode iniciar. Quando nenhuma equipe salva pode iniciar, a escolha diz `nenhuma delas pode
  iniciar`.
- **Montar uma equipe nova**: **Membros fixos** (você escolhe os membros agora) ou **Dinâmica** (a líder
  recruta conforme precisar; veja [Equipes dinâmicas](team-lifecycle.md#equipes-dinâmicas)).

Uma equipe nova pergunta os membros (a líder sempre está lá), o idioma e o
[tier de custo](usage.md#tiers-de-custo) (`medium`, a menos que você mude), sob uma tabela do modelo·effort que cada tier dá a
cada sessão. Em seguida vêm as **Opções avançadas**, fechadas por padrão (**Pular**). **Abrir** lista o que você pode ajustar,
até **Pronto**: modelo, effort e [janela de compactação](#janela-de-compactação-por-sessão) de todos, da
líder, de cada membro (por exemplo, opus para a líder, sonnet ou haiku para os membros) e, numa equipe dinâmica, dos
recrutas; e **Worktrees do git**, que diz se cada membro que escreve código ganha o seu próprio
[worktree](worktrees.md#onde-os-membros-trabalham-git-worktrees) (sim por padrão, num repositório git). O que você ajusta ali vale mais que o tier.
Uma equipe dinâmica faz perguntas próprias antes disso, depois que os membros são escolhidos: quantos membros ativos de uma
vez no máximo (2 a 12, padrão 8), se a líder pode recrutar qualquer persona ou só as que você escolher, e quais. Depois pergunta o **nome da equipe**. Um nome aleatório de duas palavras, como `calm-otter`, vem primeiro e já
marcado, e **Sortear outro nome** traz outro. A lista também tem ideias do Claude (uma chamada rápida ao haiku com a pasta,
a branch e as personas; sem ferramentas, não salva como sessão), nomes feitos das personas e a opção de digitar o seu. Por
fim pergunta onde salvar a equipe.

Antes de iniciar, o rein mostra um resumo: uma tabela com a persona, o modelo·effort (`*` marca o valor da
persona no tier da equipe) e a janela de compactação (`400k`; `do claude` quando o rein não passa nenhuma) de cada sessão, o
tier (`Tier de custo: medium.`), como os nomes de sessão são formados, as escolhas dos recrutas (equipe dinâmica), o modo de permissão, o idioma (`Idioma: Português (Brasil).`) e, para uma equipe que você escolheu salvar, `Será
salva como "<name>" … ao Iniciar ou Cancelar (Ctrl+C não salva).` Depois pergunta:

| Escolha | O que faz |
| --- | --- |
| **Iniciar** | Inicia a equipe. |
| **Mudar o tipo (fixa ou dinâmica)**, **Mudar os membros** (**Mudar os membros iniciais** numa equipe dinâmica), **Mudar o recrutamento** (equipe dinâmica), **Mudar o idioma**, **Mudar o tier de custo**, **Mudar as opções avançadas**, **Mudar o nome ou onde salvar** | Pergunta de novo só essa parte e volta ao resumo. Só para equipes novas, exceto **Mudar o idioma** e **Mudar o tier de custo**, que as equipes salvas também oferecem. |
| **Cancelar** | Sai sem iniciar nada. |

Uma equipe nova é salva quando você sai do resumo, com **Iniciar** ou **Cancelar**. Ctrl+C não salva nada.

O resumo de uma equipe salva oferece **Iniciar**, **Mudar o idioma**, **Mudar o tier de custo**, **Worktrees do git** e
**Cancelar**. As mudanças ali valem para esta partida até você dizer o contrário: em **Iniciar** ou **Cancelar**, o rein pergunta
uma vez se deve salvá-las no arquivo da equipe.

| Resposta | Oferecida depois de | O que faz |
| --- | --- | --- |
| **Salvar e iniciar** | Iniciar | Escreve as mudanças no arquivo e depois inicia. |
| **Iniciar sem salvar** | Iniciar | Inicia com as mudanças; o arquivo fica como estava. |
| **Só salvar, sem iniciar** | Iniciar, Cancelar | Escreve as mudanças e não inicia nada. |
| **Descartar as mudanças** | Cancelar | Não inicia nada e não escreve nada. |

[Esc](usage.md#modo-interativo) volta ao passo anterior; no primeiro passo do `rein team` aberto pelo
`rein`, volta a **Começar**.

## Onde a líder roda

Iniciada de um terminal fora do tmux, a líder roda numa sessão tmux própria, `rein-<run>-lead-01`, e o seu terminal
fica conectado a ela. Parece um comando só: a líder na tela, e `/exit` de volta ao shell. Um terminal fechado ou uma
conexão SSH que caiu não a encerra.

- **Deixar rodando:** pressione `Ctrl+B` e depois `D` (o seu prefixo do tmux, se você o mudou), ou feche o terminal. O
  rein diz que a líder continua, e como voltar e como parar.
- **Voltar:** `rein team attach lead` a abre de qualquer terminal, com ou sem `CLAUDE_CONFIG_DIR`.
  `rein team resume` também reinicia os membros parados, e precisa que o terminal use a pasta do Claude Code da equipe
  (veja [A conta de uma equipe](accounts.md#a-conta-de-uma-equipe)): em outra, ele para e diz os dois caminhos.
- **Dois terminais** na mesma líder mostram a mesma tela, e os dois podem digitar.
- **Encerrar:** `/exit` na líder, ou `rein team stop <run>`, que encerra a equipe inteira. Rodado de uma sessão da
  equipe, o `stop` deixa a líder ativa, para que ela possa relatar, e diz como encerrá-la. Uma líder que falha deixa as
  últimas linhas no seu terminal.

A líder roda no próprio terminal, e não no tmux, nestes casos:

| Caso | Por quê |
| --- | --- |
| Você inicia a equipe num painel do tmux | Esse painel já sobrevive, e nada é aninhado |
| Sem terminal (um script), ou sem um tmux que funcione | Não há o que conectar. Só uma equipe dinâmica sem membro inicial começa sem tmux |
| Windows nativo | Não há tmux |
| A conta é de um provedor de nuvem (Bedrock e parecidos) | As credenciais são do seu terminal, e no tmux a líder pegaria as de quem abriu o servidor do tmux. O rein avisa |
| [`REIN_LEAD_TMUX=off`](usage.md#a-líder-no-seu-terminal) | Você pediu |

**Na sessão tmux da líder:**

- **Rolar e copiar.** A roda do mouse rola o histórico da sessão. Arrastar seleciona e copia pelo tmux; para a seleção
  do próprio terminal, segure `Shift` enquanto arrasta (`Option` em alguns Macs).
- **`Ctrl+B` duas vezes.** O Claude Code usa `Ctrl+B` para mandar um comando para o segundo plano: no tmux, pressione
  duas vezes.
- **Variáveis que você exportou.** A líder não as vê, só as que o rein repassa (veja
  [Como as sessões conversam e rodam](#como-as-sessões-conversam-e-rodam)), como acontece com os membros. Ponha o que
  ela precisa no `env` do `settings.json` da sua pasta do Claude Code. O que ela vê é o ambiente do servidor do tmux,
  então um comando como `aws` pode rodar com o login de quem abriu esse servidor.
- **A sua configuração do tmux** fica como está, e com um arquivo de configuração o rein não define nada do que está
  acima. Para o mesmo comportamento, acrescente `set -g mouse on`, `set -s extended-keys on` (faz `Shift+Enter` pular
  de linha) e `set -g history-limit 50000`. Só para as notificações, acrescente `set -g allow-passthrough on`: aí ele
  vale para todas as janelas, e você pode deixá-lo de fora. A barra de status continua a sua.
- **O aviso sobre `focus-events`.** O Claude Code pode dizer que o `focus-events` do tmux está desligado:
  `set -g focus-events on` no `~/.tmux.conf` o encerra. Se isso criar o arquivo, ponha nele também as linhas acima.

**Quem pode digitar nela.** Qualquer programa do seu usuário, o shell de um membro inclusive, pode ler a tela da líder
e digitar nela, e o que ele digita parece seu. É mais fraco que um terminal comum, e o tmux não muda isso. Os membros
recebem uma regra que recusa comandos do tmux que citam a sessão da líder: ela evita um engano, não um agente disposto
a contorná-la. Onde isso importa, use `REIN_LEAD_TMUX=off`.

**O que pode fechá-la.** As sessões de uma equipe têm regras que recusam os comandos do tmux que a fecham por engano:
`kill-server`, `kill-session` sem alvo ou com `-a` e, para um membro, um kill que cita uma sessão da equipe. Elas não
veem o mesmo comando dentro de um script ou de `bash -c`, depois de `tmux -f`, ou num painel pelo número; um tmux
próprio, nomeado com `tmux -L <nome>`, continua livre.

## Nomes, várias equipes e a trava

**Nomes.** Uma run é `<folder>-<team>-NN` e os membros são numerados por persona, então os nomes de sessão ficam
assim: `imgx-design-review-01-architect-01`, `imgx-design-review-01-reviewer-02` e
`imgx-design-review-01-lead-01`. O nome da equipe vem do menu, da equipe salva ou de `--name`
(sem um, o rein sorteia um nome de duas palavras, como `calm-otter`, e o mostra no início; ele evita os nomes das
suas equipes salvas e das runs desta pasta). Um número não é usado de novo enquanto resta no projeto algo de uma run
antiga com esse nome: para uma equipe com worktrees, um branch ou pasta de worktrees; para qualquer equipe, uma [cópia de segurança](team-lifecycle.md#uma-cópia-do-que-não-está-em-commit),
uma nota da equipe, um board arquivado ou a pasta da run em `.rein/runs/`. Assim uma equipe nova nunca toma por suas as notas, as cópias ou o board de uma antiga.

**Várias equipes num projeto** ganham, cada uma, o seu número de run e as suas sessões. Os comandos rodados dentro da
sessão de uma equipe (o `rein team add` da líder, por exemplo) agem sobre essa equipe, por meio de
`REIN_TEAM_RUN`. De outro terminal, `rein team status` mostra todas as equipes que rodam na pasta, e
`add`, `attach`, `remove`, `refresh`, `sweep` e `stop` perguntam qual (ou aceitam `--run <run>`). A líder, o devops, o reviewer e
o pm de cada equipe trabalham no mesmo checkout, e todos os membros também quando as [worktrees](worktrees.md#onde-os-membros-trabalham-git-worktrees) estão
desligadas: mantenha as equipes em partes separadas do código.

**O status como dados.** `rein team status --json` imprime as mesmas equipes em JSON, para scripts: o nome de cada equipe,
o nome da pasta do projeto, o estado, o número de membros, quando começou e o nível de cota, e para a líder e cada membro a
persona, o estado, o modelo, o effort, a branch, o uso de contexto e o custo estimado, como o [hub](hub.md) os escreveu por
último. As horas estão no horário local desta máquina, com a diferença para o UTC, e `stateMeanings` diz o que significa cada
estado encontrado. Ficam de fora os caminhos completos, os nomes de tmux e de sessão, os ids de processo, a conta, o gateway, as opções
de rede e o board. [Outro programa de IA](mcp.md) pode receber os mesmos dados.

**Uma mudança por vez em cada equipe.** `add`, `remove`, `resume` e `stop` pegam uma trava no registro da equipe
(`<run>.lock` ao lado dele, na pasta de estado), para que dois deles nunca sobrescrevam as mudanças um do outro. Um
comando espera até 5 segundos pela trava e depois falha com `Team <run> is busy: another rein team
command (pid N) holds <path>. Try again in a moment.` Uma trava deixada por um processo que morreu, ou cujo pid outro processo recebeu depois de um reinício, é assumida
sozinha. `rein team stop` ainda encerra as sessões quando a trava está ocupada, e avisa que o registro não foi marcado como parado. A trava vale só nesta máquina.

Diga à líder o que você quer. Ela divide o trabalho, manda tarefas aos membros, acompanha os relatos deles, manda
verificar o resultado e responde a você. Ela pode chamar um especialista com `rein team add <persona>`,
[trazer de volta](team-lifecycle.md#trazer-de-volta-um-membro-removido) um membro que removeu antes e dispensar um de que não
precisa mais com [`rein team remove`](team-lifecycle.md#remover-um-membro).
A líder só fala com você quando precisa de uma decisão ou aprovação, quando você pergunta como vai (uma tabela compacta, uma linha por tarefa ativa), quando um pedido termina (um resumo final) e quando algo trava ou é arriscado. As mensagens de rotina dos membros (verificado, integrado) ela resolve sem repassar. Quando repassa uma, usa um bloco curto e sempre igual (quem e tarefa, situação, o que mudou, evidência, próximo passo e o que ela precisa de você).

#### Uma sessão travada

O `rein team status`, a forma `--json` dele e o [hub](hub.md) mostram uma sessão como `stuck` quando o sistema parou o
processo dela (`kill -STOP`, ou um `Ctrl+Z` no shell que a abriu). Uma sessão assim não faz nada, nem recebe mensagens, e
os arquivos dela continuam dizendo o que ela fazia antes, muitas vezes `idle`. O `rein team status` acrescenta o comando
que a faz continuar: `kill -CONT <pid>`. Se você a
parou com `Ctrl+Z` no seu próprio shell, digite `fg` lá.

O rein não toma um membro travado por um ocioso. O `rein team sweep` mantém a worktree dele e diz que ele está travado,
com esse comando; o `rein team refresh` o deixa rodando, a menos que você passe `--force`; a parada da
[cota](#o-limite-de-cota) o fecha junto com os membros que ainda trabalham; e ele não recebe a linha que acorda os membros
quando a equipe continua. O `rein team stop` e o `rein team refresh --force` o encerram como a qualquer outro membro.

É só isso que o rein chama de travada. Uma sessão quieta por muito tempo, rodando um comando demorado ou esperando uma
resposta mantém o próprio estado. O rein lê o processo em `/proc`, então sabe disso no Linux e no WSL; no macOS e no
Windows nativo o status mostra o que a sessão disse por último.

`Ctrl+Z` dentro do painel de um membro não é uma parada dessas, e não deixa o membro suspenso. O painel diz
`Claude Code is suspended. Run fg to bring it back`, mas não há um shell onde digitar `fg`, então o próprio processo rein
do membro olha o terminal a cada 5 segundos e traz o Claude Code de volta, em cerca de 10 segundos. No seu próprio shell,
o `Ctrl+Z` funciona como sempre. Se o painel de um membro continuar assim (o rein lê o terminal com o `stty`, e para de
olhar onde não consegue), este comando o traz de volta de outro terminal (`<name>` é o que vem depois de `tmux attach -t`
na linha do membro no `rein team status`):

```bash
kill -CONT -"$(tmux display-message -p -t '=<name>:' '#{pane_pid}')"
```

## A líder só coordena

A líder planeja, delega, acompanha, conversa com você e decide. O trabalho vai para os membros:

| Trabalho | Quem faz |
| --- | --- |
| Código e docs | developer, tech-writer e as outras personas executoras |
| Verificação | o reviewer lê o diff; o tester roda os testes. A líder pode rodar checagens só de leitura (`git diff`, `git log`, um comando de teste) |
| Integração: commit, push, release | devops, com a aprovação da líder |
| O board de tarefas | o pm, em `.rein/runs/<run>/board.md` (o padrão num projeto git), ou em `~/.local/state/rein/teams/<run>/board.md` (`$XDG_STATE_HOME`) quando o projeto [guarda os arquivos fora do repositório](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto). Um projeto pode [compartilhar um board](project-files.md#um-board-por-equipe-ou-por-projeto) entre as suas equipes. Numa equipe pequena, a líder o mantém na própria conversa |
| Specs curtas | o pm, uma por item de trabalho, em `SP-NN-<slug>.md` na [pasta de specs](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto) do projeto, numeradas entre as suas equipes; apagar uma run as mantém. Quando o git [versiona as specs](project-files.md#specs-no-git), o pm faz o commit de cada uma |
| Relatórios de pesquisa | o pesquisador, na [pasta de pesquisa](project-files.md#relatórios-de-pesquisa) do projeto; a mensagem dele à líder leva a resposta curta e o caminho do arquivo |

O board e as specs curtas partem de dois templates, para que toda run tenha a mesma cara. Quando uma equipe inicia,
o rein escreve o `board.md` a partir do template do board: um cabeçalho com a data, o fluxo e as verificações de pronto, uma
tabela com uma linha por tarefa (ID, tarefa, spec, dono (agora), status, nota), e as decisões, as perguntas em aberto
e o backlog. Ele nunca escreve por cima de um board que já existe. Cada decisão é numerada uma só vez, ali, com quem
decidiu (você ou a líder) e a data. Os únicos status são `todo`, `doing`, `review`, `integrating`,
`done`, `blocked` e `dropped`; os critérios de aceite ficam na spec, e a Nota de uma tarefa termina com a
versão ou os commits depois que ela é integrada. Uma spec curta tem um cabeçalho pequeno (`id`, `title`, `size`,
`priority`, `depends`, `run`, `task`), uma linha que nomeia as decisões do board que ela usa, e as seções Problema,
Estado atual, Comportamento em EARS, Fora do escopo e Perguntas em aberto. Ela não tem status: ele vive só no
board. A spec completa, do [guia de EARS](../../guides/en/ears-specs.md), só é escrita quando você ou a líder
pedem.

**Seus próprios templates.** Ponha `board.md` ou `spec.md` em `.rein/templates/` do projeto para trocar os do rein,
em qualquer idioma. No board, o rein preenche `{{RUN}}` e `{{DATE}}`. Um arquivo por trás de um link simbólico, ou
fora de `.rein/`, não é usado: o rein diz qual e usa o próprio. Os templates do rein estão em
[`templates/`](../../templates/pt-BR), em inglês e em português; uma equipe recebe os do seu idioma.

Algumas coisas a líder escreve ela mesma: um plano, um handoff, um relatório, notas ou outro texto Markdown que não
vale uma delegação. É o prompt dela, não uma trava, que manda deixar o código do produto (fonte, testes, configuração
de build e de CI) para um membro, mesmo uma correção de uma linha, e não editar um arquivo em que um membro está
trabalhando. O que ela escreve no repositório, o devops coloca em commit.

O rein ainda recusa algumas coisas quando abre a líder, com configurações do Claude Code passadas em `--settings`
(`--print-cmd` as mostra como `<lead settings>`; veja **Veja os comandos antes** abaixo):

- **Os arquivos de contexto e de persona são recusados**, como a toda sessão que não é a da persona-creator
  (veja [quem os escreve](project-context.md#quem-escreve-estes-arquivos)).
- **O que o rein guarda para a equipe** também é recusado, como a um membro: as
  [notas da equipe](team-notes.md#quem-pode-escrever-e-apagar-o-quê), que a `write_note` escreve, e os arquivos dos
  limites de cota e de chamadas ao modelo.
- **Comandos de integração e destrutivos são negados:** `git commit`, `git push`, `git merge`,
  `git rebase`, `git reset`, `git restore`, `git checkout`, `git stash`, `npm publish`,
  `npm version`, `gh pr merge` e `gh release`.

Essas regras transformam um hábito ou um acidente numa recusa visível; elas não são um sandbox. Comandos como
`bash -c '…'`, `git -c user.name=x commit` ou um redirecionamento do shell ainda passam, e a persona
da líder manda não contornar a recusa. Um `lead.md` numa pasta `personas/en/` é um
[complemento](project-context.md#contexto-do-projeto) da líder, não uma substituição: a líder continua sendo a do rein e
recebe as mesmas regras.

No Windows nativo os hooks da líder rodam o `node` sem shell, então funcionam com e sem o Git Bash.

Em qualquer sistema, cada comando bloqueado acima, e `rein team quota` e `rein team calls` para um membro, é bloqueado
também na ferramenta PowerShell.

Fora de uma equipe, `rein --lead` é um guia do rein: ele explica o rein e oferece `rein team` para o trabalho de verdade,
sem mudar o projeto. O rein não põe regras ali, e a sessão mantém o modo de permissão que você
escolheu.

## Como as sessões conversam e rodam

**Como conversam.** As sessões usam a mensagem entre sessões do próprio Claude Code (as ferramentas `SendMessage` e `ListAgents`),
endereçando umas às outras pelo nome da sessão: `<run>-<member>` e `<run>-lead-01`. Uma mensagem acorda
uma sessão ociosa. O prompt de sistema da líder é gerado no início: ele lista os membros, os nomes
de sessão e os comandos de attach deles, mais um manual dos comandos do rein. Para ver o estado, o
contexto e o custo de cada sessão enquanto elas trabalham, use o [hub do rein](hub.md#acompanhando-a-equipe-o-hub-do-rein) acima do prompt da
líder. Uma sessão cujo turno terminou enquanto um comando dela ainda roda em segundo plano aparece como `idle`, ali e no
`rein team status`. Os membros recebem um preâmbulo com os colegas e as regras da equipe, e se apresentam
à líder quando começam.

**As ferramentas da equipe.** A líder e cada membro também recebem ferramentas do rein: a `team_status` e a `read_board`
mostram a equipe da própria sessão e o quadro dela, e a `write_note` escreve uma das [notas da equipe](team-notes.md). Não há
nada a configurar, e o Claude Code não pede permissão para elas.

Um membro também pode rodar em outro agente de programação: veja [Membros no opencode](opencode.md).

**Padrões das sessões.** A líder e cada membro começam com
[compactação em 400K](usage.md#janela-de-contexto-compactação-em-400k) (uma equipe pode escolher
outras [janelas](#janela-de-compactação-por-sessão)). Só a líder começa com
[Remote Control](usage.md#remote-control): acompanhe a equipe por ele, pelo claude.ai ou pelo app do Claude, e
chegue ao terminal de um membro com `rein team attach`. O rein passa `REIN_AUTOCOMPACT` e
`CLAUDE_CODE_AUTO_COMPACT_WINDOW` (com `REIN_LANG`, `REIN_CLAUDE_BIN`, `XDG_CONFIG_HOME`, `XDG_STATE_HOME` e
`PATH`) às sessões tmux dos membros e da líder, para que vejam as mesmas configurações do terminal de onde você inicia
a equipe. A sessão da líder recebe também a conexão do editor (`CLAUDE_CODE_SSE_PORT` e `ENABLE_IDE_INTEGRATION`) e,
num terminal que diz `COLORTERM=truecolor`, as cores completas dele. Uma variável que não está definida ali chega ao membro sem definição, não com o valor que o servidor tmux
guarda. A conta é a exceção: nenhum endereço, chave ou pasta do Claude Code viaja no comando do tmux. Cada membro lê a
pasta que a run gravou e tira toda variável de conta do próprio processo: veja [A conta de uma equipe](accounts.md#a-conta-de-uma-equipe).
O rein não passa nenhuma outra variável; qualquer outra coisa que um membro veja vem do próprio ambiente do servidor tmux.

**Autonomia.** Toda sessão roda em modo yolo por padrão e recebe a ordem de trabalhar com independência: os membros
terminam as tarefas sem pedir aprovação para passos intermediários, e a líder só para diante de um requisito
de fato ambíguo, de uma escolha com trade-offs reais, ou antes de uma ação irreversível fora
do repositório (push, deploy, publicação). A líder pergunta a você com a ferramenta AskUserQuestion do Claude Code
(duas a quatro opções, com a recomendação dela primeiro). Os membros nunca usam essa ferramenta, porque ninguém olha
os terminais deles e a pergunta os travaria: eles perguntam à líder com `SendMessage`, e ela
pergunta a você quando a resposta é sua. Isso dá a várias sessões liberdade total sobre o repositório ao mesmo tempo; use `--safe`
ou `--mode <mode>` para mudar isso em todas elas, e rode equipes só em repositórios em que você confia. Em um
modo que pergunta, a sessão para em cada pedido de permissão até você responder no terminal dela. Depois de dois
minutos a líder avisa: veja [Quando um membro espera uma resposta](hub.md#quando-um-membro-espera-uma-resposta).

## Iniciar uma equipe: opções e verificações

**Opções** para iniciar uma equipe: `--members a,b,c`, `--name <team>`, `--lang <tag>`/`--pt`,
`--tier <t>` ([tier de custo](usage.md#tiers-de-custo)), `--model <m>`, `--effort <e>`,
`--autocompact <w>` ([janela](#janela-de-compactação-por-sessão)), `--safe`/`--mode <m>`, `--no-worktrees`
([Onde os membros trabalham](worktrees.md#onde-os-membros-trabalham-git-worktrees)), `--save <name>` (num projeto git salva no `.rein/teams` do repositório, com os
outros arquivos do projeto; nos demais casos, ou quando o projeto guarda os arquivos fora do repositório, em `~/.config/rein/teams`.
`--project` e `--user` escolhem o lugar, e só funcionam com `--save`), e `--print-cmd` para ver os comandos sem iniciar nada.
`--dynamic` faz uma [equipe dinâmica](team-lifecycle.md#equipes-dinâmicas), com `--max`, `--allow` e
`--recruit-model`/`--recruit-effort`/`--recruit-autocompact`. `rein team
attach architect` e `rein team remove architect` funcionam quando só um membro ativo tem essa persona.
Com mais de cinco membros, o rein avisa sobre o custo em tokens; numa equipe dinâmica, avisa só acima de um limite de
oito (veja [Custo](team-lifecycle.md#equipes-dinâmicas)). `--save` se recusa a salvar uma equipe que não iniciaria.

**Mudando uma equipe salva.** `rein team edit <team>` escreve um tier de custo, uma configuração de worktrees ou um limite de membros novo no
arquivo da equipe e não inicia nada; o resto do arquivo fica. Ele pega o arquivo de onde `rein team <team>`
iniciaria, então o do projeto vem antes do seu; com `--project`, ele se recusa a cair no seu.
Ele se recusa a escrever uma equipe que não iniciaria. Para mudar uma equipe que já está em execução, use
`rein team set`.

```sh
rein team edit review --tier low
rein team edit review --no-worktrees       # --worktrees volta a ligá-las
rein team edit review --max 5              # o limite de membros de uma equipe dinâmica
```

**Mudando uma equipe em execução.** `rein team set` muda o tier de custo, as worktrees ou o limite de membros de uma equipe que já
existe. Passe pelo menos um dos três; `--run` escolhe a equipe como em `refresh`:

```sh
rein team set --tier low                  # toda sessão pega o modelo e o effort do tier novo
rein team set --no-worktrees              # os membros novos na equipe dividem a sua pasta
rein team set --worktrees                 # os membros novos na equipe ganham uma git worktree
rein team set --tier high --run shop-team-01
rein team set --max 12                    # o limite de membros de uma equipe dinâmica
```

- **Tier.** Toda sessão, inclusive a dos membros removidos, recebe o modelo e o effort que a persona dela tem no
  [tier](usage.md#tiers-de-custo) novo. Um valor que você escolheu (`--model`, `--effort`, o arquivo da equipe) fica. Uma sessão cuja
  persona não existe mais mantém os seus valores.
- **Reinícios.** Os membros cujos valores mudaram reiniciam como em `rein team refresh`, com as mesmas
  condições. Um que está ocupado pega os valores novos no próximo reinício: `rein team refresh <member>`, ou
  `rein team refresh --all --force` para reiniciá-lo agora. Um que não está rodando ou foi removido os pega quando inicia,
  e também aparece na lista; a líder, no próximo `rein team resume`. Os recrutas usam o tier novo daí em diante.
- **Worktrees.** A mudança vale para os membros novos na equipe. Os atuais ficam onde estão, com as suas
  worktrees e o trabalho não commitado, e um removido volta para onde trabalhava. `--worktrees` numa equipe
  que nunca as teve pega como base a branch em checkout na pasta da equipe, e é recusado onde
  [worktrees não podem ser usadas](worktrees.md#onde-os-membros-trabalham-git-worktrees).
- **Limite de membros.** `--max` muda o limite de uma [equipe dinâmica](team-lifecycle.md#equipes-dinâmicas) (as
  outras não têm limite, e o comando diz isso). Não reinicia ninguém e vale a partir do próximo `rein team add`;
  o `rein team status` mostra o número novo na hora. Um número abaixo dos membros ativos é aceito: ninguém é
  removido, e o `add` recusa até haver vaga. O limite é o seu controle sobre a líder, então **aumentá-lo exige o
  seu próprio terminal**: uma sessão do Claude Code, ou um comando sem terminal, pode manter ou diminuir, e
  recebe o comando para você rodar. O `rein team edit --max` segue a mesma regra, e recusa um limite menor que o
  número de membros iniciais da equipe. As instruções da líder mantêm o número antigo até o `rein team resume`:
  avise-a.
- **A líder** não é avisada: ela mantém as instruções com que começou até o `rein team resume`. A líder
  só roda `rein team set` quando você pede.

**Veja os comandos antes.** `--print-cmd` funciona ao iniciar uma equipe, com `rein team add` e com
`rein team resume`. Ele mostra exatamente o que o rein rodaria, a partir do mesmo plano que seguiria, e
não registra nada. O único arquivo que ele pode escrever é `.rein/.gitignore`, para que os
[caminhos que ele nomeia](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto) fiquem fora do git. Para cada membro, num repositório git: os comandos `git worktree add` e `git worktree lock` que
dão a ele um [worktree](worktrees.md#onde-os-membros-trabalham-git-worktrees); depois o comando `tmux new-session` com as variáveis que ele passa, rodado num
subshell que antes faz `cd` para a pasta em que a sessão começa (a worktree, ou a sua pasta sem uma), o
`tmux set-option` que mantém visível um painel encerrado, e uma linha `#   which runs:` com o comando
`claude` do membro; depois o comando da líder, com as configurações dela. As linhas que começam com `#` descrevem o que o rein registraria.
As variáveis `-e` são as que o rein repassa, vazias quando não definidas no seu shell: `XDG_STATE_HOME`, `XDG_CONFIG_HOME`,
`REIN_CLAUDE_BIN`, `REIN_LANG`, `REIN_AUTOCOMPACT`, `CLAUDE_CODE_AUTO_COMPACT_WINDOW` e `PATH`. Nenhuma variável de conta
está entre elas (veja "Padrões das sessões" acima e [A conta de uma equipe](accounts.md#a-conta-de-uma-equipe)), então um
endereço, uma chave de API ou um token nunca aparece ali. Onde o rein perguntaria sobre uma conta que o seu terminal
exporta, ou pararia, uma linha com `#` diz isso.
Por exemplo, num repositório git (caminhos encurtados, flags de `-e` e de `claude` abreviadas):

```text
$ rein team --members developer --name team --print-cmd
# record team run rein-team-01 in the team registry
# developer-01: its own git worktree on branch rein/rein-team-01/developer-01 from main
git -C ~/code/rein worktree add -b rein/rein-team-01/developer-01 ~/code/rein/.rein/worktrees/rein-team-01/developer-01 main
git -C ~/code/rein worktree lock --reason 'rein team rein-team-01' ~/code/rein/.rein/worktrees/rein-team-01/developer-01
# developer-01: tmux session rein-rein-team-01-developer-01
(cd ~/code/rein/.rein/worktrees/rein-team-01/developer-01 && tmux new-session -d -s rein-rein-team-01-developer-01 -x 200 -y 50 -e 'PATH=…' -- node …/dist/cli.js team member rein-team-01 developer-01)
tmux set-option -t =rein-rein-team-01-developer-01: remain-on-exit on
#   which runs: claude --dangerously-skip-permissions --append-system-prompt-file <developer persona + team preamble> --model sonnet --effort high --autocompact 400000 --name rein-team-01-developer-01 --mcp-config '{"mcpServers":{"rein-team-…":…}}' --settings '{…}' 'Introduce yourself to the lead (rein-team-01-lead-01) in one line with SendMessage, then wait for work.'
# make ~/.config/rein/projects/rein-3fa9c1e2
# make ~/.local/state/rein/teams/rein-team-01
# make ~/code/rein/.rein/runs/rein-team-01
# make ~/code/rein/.rein/specs
# write ~/code/rein/.rein/runs/rein-team-01/board.md, the task board, from …/templates/en/board.md
# lead: tmux session rein-rein-team-01-lead-01
(cd ~/code/rein && tmux new-session -d -s rein-rein-team-01-lead-01 -x 200 -y 50 -e 'PATH=…' … node …/dist/cli.js team lead-session rein-team-01 --first …)
#   which runs: claude --remote-control --dangerously-skip-permissions --append-system-prompt-file <lead persona + team> --model opus --effort medium --autocompact 400000 --name rein-team-01-lead-01 --mcp-config '{"mcpServers":{"rein-team-…":…}}' --settings <lead settings> --plugin-dir …/mods/rein-hub
# then, in this terminal:
tmux attach -t rein-rein-team-01-lead-01
```

Fora de um repositório git (ou com `--no-worktrees`), as linhas `git` não aparecem,
e o `cd` vai para a sua pasta. Coladas num shell, as linhas deixam você na pasta em que estava, e uma líder que
roda no terminal roda ali; um membro cuja pasta não existe não ganha sessão. No Windows nativo as linhas são para o
PowerShell: veja [os comandos impressos](usage.md#opções).

**Idioma.** Os prompts de uma equipe (as personas, o preâmbulo dos membros, o prompt de equipe da líder e a primeira mensagem
que cada membro recebe) são em inglês, que é o que um modelo lê melhor. `--lang` define o idioma em que os membros respondem e
o do que o rein imprime. Ele é escolhido do mesmo jeito que numa sessão avulsa (veja
[`--lang`](usage.md#uso)), então `--lang pt` dá a equipe inteira em português para você.

**Modelo e effort por sessão.** Sem `--model`/`--effort`, cada sessão roda com o que a persona dela tem
no [tier de custo](usage.md#tiers-de-custo) da equipe. Em `medium`, o padrão,
`rein team --members developer,reviewer` dá à líder e ao reviewer opus·medium e ao developer sonnet·high. `--model opus` põe toda sessão no opus e deixa o effort de cada persona
(o developer fica com opus·high). Em cada campo, o valor de um membro no arquivo da equipe vale mais que o da equipe,
que vale mais que o da persona ([precedência](usage.md#modelo-e-effort)). O rein resolve os valores quando cria
cada sessão e os registra na run. `rein team status` os mostra numa coluna `model·effort`
(`-` quando nada foi registrado), e o [hub](hub.md#acompanhando-a-equipe-o-hub-do-rein) e o `resume` os usam também,
então editar o frontmatter de uma persona não muda uma equipe em execução:

```text
Team imgx-review-01 in /home/me/imgx
  tier medium
  lead          imgx-review-01-lead-01         opus·medium  idle      rein team attach lead --run imgx-review-01
  developer-01  imgx-review-01-developer-01    sonnet·high  busy      tmux attach -t rein-imgx-review-01-developer-01
  reviewer-01   imgx-review-01-reviewer-01     opus·medium  idle      tmux attach -t rein-imgx-review-01-reviewer-01
```

`--save` salva só o que você digitou, não os padrões das personas.

## O limite de cota

Uma assinatura tem uma parte de uso para cada janela de tempo: as últimas 5 horas (`5h`) e os últimos 7 dias (`7d`).
Uma equipe pode gastá-la rápido. `--quota` dá à equipe um limite para cada janela, em porcentagem da parte:
`5h=80,7d=60` para um por janela, ou `80` para as duas. O rein mede o uso enquanto a equipe trabalha e diz onde
ela está, pede aos membros que salvem o trabalho quando a equipe chega perto do limite, e para a equipe antes de ela chegar nele.

```sh
rein team --members developer,reviewer --quota 5h=80,7d=60
rein team quota
rein team quota --limit 5h=70
```

- **Degraus.** Abaixo de cada limite ficam três degraus: um aviso 10 pontos abaixo, um ponto de salvamento 5 abaixo e uma parada
  2 abaixo (80 dá 70, 75 e 78). `--quota-margins 10,5,2` muda as distâncias; `--quota-margins 7d=15,8,3` muda uma janela.
  `--quota-resume auto|manual` diz o que vem depois de uma parada: `auto` (o padrão) retoma sozinha quando a janela renova, e `manual` espera o `--continue` (os dois abaixo).
- **Como mede.** Cada sessão mostra uma linha de status que guarda os números que o Claude Code entrega (a parte de
  cada janela e quando ela zera) num arquivo da pasta da run da equipe. Ela mostra `quota 5h 62/80 · 7d 31/60`,
  ou a sua própria linha de status, quando a pasta do Claude Code da equipe tem uma. A linha de status do projeto fica desligada enquanto o limite estiver ligado,
  e o rein avisa na partida. Uma equipe sem limite não tem linha de status nossa, nem arquivo, nem configuração.
  No Windows nativo a linha começa pelo `node` do seu `PATH`, para o Git Bash e o PowerShell lerem a linha do mesmo jeito.
  Uma equipe com limite não começa nem retoma quando o caminho do rein, da pasta de estado dele ou da pasta do Claude Code
  tem uma aspa ou um caractere de controle. Sem o Git Bash, a sua própria linha de status não aparece; o medidor continua medindo.
- **O nível da equipe** é o mais alto entre as janelas, pela leitura mais alta dos últimos dez minutos. O nível
  mostrado do ponto de salvamento para cima é guardado: ele não desce porque uma leitura atrasou ou faltou, nem quando a janela zera, só quando você
  segue (`--continue`) ou muda o limite ou as margens. Uma janela que sobe rápido conta dois minutos adiante.
  O nível de aviso desce pelos números.
  `rein team status` mostra a linha, e `rein team quota` mostra cada janela, seus degraus e os arquivos que ignorou.
- **Avisos.** Cada processo do rein da equipe (o da líder e o de cada membro) confere as leituras a cada 15 segundos.
  Quando o nível sobe (aviso, ponto de salvamento, parada), o painel tmux da líder mostra uma mensagem, uma vez por nível (só quando a líder roda dentro do tmux; senão, veja o `status` e o hub).
  Depois de 10 minutos sem leitura nova, ele avisa uma vez: o limite não está sendo medido. `rein team status` nomeia um
  processo que parou de conferir, e `rein team resume` diz o nível em que a equipe está quando não está dentro do limite.
- **O ponto de salvamento.** No nível de ponto de salvamento um hook (`PostToolBatch`, nas configurações de cada sessão) diz a cada membro, uma vez em cada trecho desse nível, que escreva o que
  fez, o que falta e onde parou em `<run>/quota/checkpoints/<membro>.md`, e que pare. Quando todo membro está ocioso com um
  ponto de salvamento mais novo que o nível (quem já estava ocioso conta), a equipe fica `checkpointed` (trabalho salvo): fica parada até você seguir.
  `rein team quota` mostra os primeiros 500 caracteres de cada ponto de salvamento; só você os lê, nenhum modelo os recebe.
- **A parada.** No nível de parada o mesmo hook encerra o turno de cada membro no próximo lote de chamadas ao modelo. Dois minutos depois, o
  processo da líder fecha as sessões dos membros que ainda trabalham. O hook lê um arquivo pequeno, `<run>/quota/state.json`, que todo processo do rein
  mantém; um arquivo apagado ou editado é escrito de novo e `rein team quota` avisa. Os membros têm negado editá-lo e rodar `rein team quota` (regras de permissão); o que vale é que uma sessão não afrouxa o limite, e um arquivo alterado é escrito de novo.
  Uma equipe com `disableAllHooks` nas suas configurações (as suas, as do projeto ou as gerenciadas) não começa nem retoma com limite: os hooks é que a param.
- **Seguir.** `rein team quota --continue` (de outro terminal: o atalho `!` do Claude Code não serve para ele) acorda os membros:
  o processo de cada um digita uma linha fixa na sua própria sessão ociosa. Do nível de parada, toda janela precisa estar abaixo da sua linha de ponto de salvamento,
  ou o comando diz qual não está (`--limit 7d=70 --continue` sobe o limite e segue junto). Dos níveis de ponto de salvamento a equipe continua `checkpointed`.
  Uma mudança do limite ou das margens que baixa o nível segue do mesmo jeito, e o `--off` também. A líder não é acordada: você está lá.
- **Retomada sozinha.** Por padrão (`--resume auto`) a equipe segue quando as janelas que a pararam são renovadas, sem ninguém por perto. O processo da
  líder faz isso (o de um membro, se o da líder não está conferindo: um minuto em silêncio, ou aberta antes de a equipe ter limite) quando tudo vale: toda janela no nível de ponto de salvamento ou acima foi renovada;
  a espera da parada até a última renovação é de no máximo `--max-wait-hours` (6; exatamente 6 retoma); houve menos de `--max-resumes` (2) retomadas automáticas;
  a última foi há mais de 30 minutos; há um processo do rein de pé. O aviso da parada diz "retoma às 14:10" ou "continua parada: a espera pela renovação é maior que
  --max-wait-hours". A primeira leitura depois da renovação não vale como zero: uma equipe ainda alta para de novo, e isso conta como retomada. Uma equipe que você parou com
  `rein team stop` não volta assim: na renovação o nível dela baixa, para uma líder que você deixou aberta, e nenhum membro é iniciado nem acordado. `rein team resume`
  a traz de volta. Se uma condição falha,
  nada libera a equipe: o nível fica, o hook segue barrando, e o aviso no painel, `rein team status` e `rein team quota` dizem qual (retomada manual, retomadas
  acabaram, menos de 30 minutos, espera longa), ou que a janela zerou e nenhum processo do rein retomou a equipe. Só `--continue` (ou `--off`) a libera; uma pessoa num terminal que rode `--continue`, novo limite ou `--resume` zera a conta das retomadas automáticas
  (de dentro de uma sessão do Claude Code ou sem terminal a mudança é gravada mas a conta é mantida, então nenhuma sessão renova as retomadas).
  `--resume manual` e `--off` também param a espera. Os membros com a sessão fechada (o freio duro, uma reinicialização) são iniciados pelo processo da líder, como o
  `rein team resume` faz, também quando foi o processo de um membro que retomou a equipe; se isso fizesse uma pergunta (a conta, a rede, uma pasta a confiar), ele não inicia ninguém e diz para rodar `rein team resume`.
  Sem uma líder conferindo, o aviso da retomada diz o nome dos membros que continuam fechados e pede `rein team resume`.
  Se a caixa de entrada de um membro não está vazia ou o modo do editor é vim, a linha que o acorda não é digitada (o texto de uma pessoa nunca se mistura com ela):
  o membro fica ocioso e a equipe não fica parada, mas nada fica em silêncio: `rein team status` e `rein team quota` dizem "membro não acordado: <membro>: a caixa de entrada dele não está vazia" (ou modo vim, janela fechada, ou linha digitada mas não enviada) com a hora, e
  o painel da líder avisa uma vez por membro e por acordar, com o que rodar: `rein team attach <membro>` e digitar lá, ou `rein team quota --continue` para tentar de novo.
- **No menu.** O menu de nova equipe tem o limite nas opções avançadas (`5h=80,7d=60`; vazio para nenhum). O menu de uma equipe a retomar mostra
  "Seguir depois da parada por cota" enquanto a equipe está retida, que é `rein team quota --continue`.
  O hub mostra `team 5h 44/80% · 7d 37/60%` na linha de cima, no nível de parada quando a janela zera e, depois disso, por que a equipe continua presa.
- **Mudar.** `rein team quota [<run>]` aceita `--limit`, `--margins`, `--resume`, `--max-resumes`,
  `--max-wait-hours`, `--off` e `--continue`. Uma sessão do Claude Code, ou um comando sem terminal para responder, pode apertar o limite mas
  não afrouxá-lo (limite maior, janela sem limite, margens menores, mais retomadas, `--off`, `--continue`): rode esses você mesmo, num terminal.
  Um limite dado a uma equipe que não tinha vale quando as sessões reiniciam: `rein team refresh --all`, e `rein team resume` para a líder.
- **Contas.** As partes vêm com uma conta de assinatura (claude.ai). Uma conta com chave de API não dá nenhuma, e
  a equipe mostra `ainda sem leitura`.
- **Um arquivo de equipe** pode ter o mesmo num objeto `quota`: `"quota": { "limits": { "5h": 80, "7d": 60 }, "margins": [10, 5, 2] }`.
  A partida mostra os limites em vigor antes de abrir uma sessão.

## O limite de chamadas ao modelo em um turno

Um modelo pode entrar em laço dentro de um único prompt: a mesma chamada, a mesma falha, por centenas de chamadas, e nenhum turno termina.
Cada sessão de uma equipe conta as chamadas ao modelo (as rodadas do agente) do turno em que está (turno é o que um prompt começa), e o rein age em dois números.
Um lote de ferramentas em paralelo é uma chamada só, e as chamadas de subagentes não contam:

- **Aviso, em 100 chamadas.** A sessão é avisada uma vez, naquele turno, para conferir se não está em laço.
- **Parada, em 200 chamadas.** Um **membro** é mandado, com as palavras fixas do rein, parar e escrever à líder (`SendMessage`) o que tentou, o que falhou e por que
  acha que está preso, e não repetir a mesma abordagem. No resto do turno só mensagens passam; qualquer outra chamada encerra o turno.
  A líder recebe a mensagem como qualquer outra e decide: outra abordagem, outro membro ou uma pergunta a você.
  O rein também avisa uma vez no painel da líder, caso o membro não consiga escrever. A **líder** (que não tem ninguém acima) encerra o turno na hora,
  com as palavras "pare e diga ao usuário o que tentou e por que está presa"; mande uma mensagem para ela seguir.
- **Um turno novo conta do zero.** Ninguém precisa liberar um membro nem a líder.
- **Três paradas seguidas** do mesmo membro, sem um turno no meio que ficou abaixo da parada, o põem em pausa: no turno seguinte o primeiro lote de chamadas que não seja só de mensagens encerra o turno, então ele só pode escrever
  à líder. O painel, o `rein team status` e o hub avisam você, para ver o que ele está fazendo. O turno depois desse é livre.
- **Ver.** `rein team status` e `rein team calls` mostram os números e quem passou da parada; a linha de cima do hub os nomeia
  (`model calls dev-01 over the stop · dev-02 paused`).
- **Mudar.** `rein team calls [<run>] --max-model-calls warn=100,stop=200` (um número sozinho muda só ele), `off` para desligar,
  ou `--max-model-calls` ao iniciar a equipe; um arquivo de equipe guarda `"modelCalls": { "warn": 100, "stop": 200 }` ou `{ "off": true }`. Uma sessão do Claude Code, ou um comando
  sem terminal para responder, pode apertar o limite mas não afrouxá-lo (um número maior, `off`): rode esses você mesmo num terminal.
  O limite vale nas sessões que já estão abertas, a partir do próximo lote de chamadas.
- **À parte da cota.** Os dois limites são independentes: um nunca libera o outro. Um membro parado pela cota não é
  liberado por um turno novo, e um membro acima da parada de chamadas não é parado pela cota.
- **O limite do hook.** Os contadores são arquivos do rein. As configurações de um membro o proíbem de editá-los e de rodar `rein team calls`,
  mas uma regra de negação não é um muro: ela detém um agente confuso, não um decidido a contorná-la.

## Como o trabalho flui

A líder segura os portões, e o ciclo interno roda entre os membros, então a líder recebe resultados, não
repasses. O texto da equipe para isso é `blocks/<lang>/team-workflow.md`; ele entra no prompt da líder e
no preâmbulo de cada membro.

![Diagrama: a líder manda uma tarefa ao developer, o reviewer confere o commit e o devops faz o merge](../images/how-a-team-works.pt-BR.svg)

- **O briefing.** Além do objetivo, do contexto, das restrições e das verificações de pronto, o briefing da líder nomeia a
  **Tarefa** (o ID do board; toda mensagem sobre ela começa com ele), **Verificar com** (o reviewer, o tester ou o
  security, ou "líder" em trabalho trivial) e **Integrar com** (uma sessão de devops, ou "ninguém").
- **O ciclo.**
  1. O autor manda "pronto em `<id>`" aos seus verificadores e à líder.
  2. Um verificador manda os achados, cada um marcado como bloqueante ou não, ao autor. O autor corrige os bloqueantes
     e manda "pronto" com um id novo, ou contesta.
  3. Quando nenhum achado bloqueante está aberto, cada verificador manda à líder "verificado em `<id>`" com a evidência.
  4. A líder manda ao devops "integre `<tarefa>` em `<id>`, aprovado", com a sua aprovação para um push ou uma
     publicação quando for preciso. Isto é o aval: o devops não pergunta de novo.
  5. O devops faz o merge e relata o commit, as checagens que rodou e o que foi enviado. A tarefa termina aqui.
- **O id** é o hash do commit na branch do autor com worktrees, e uma impressão digital do diff com a
  lista dos arquivos mudados sem elas, para que todos conferam a mesma coisa.
- **Escalonamento.** Uma contestação, ou uma terceira rodada numa tarefa, vai à líder. A líder cutuca um membro que
  ficou quieto (`rein team status` mostra quem está ocioso) e avisa todos quando um membro é removido ou uma tarefa é
  cancelada.
- **O board.** Quando há um pm, cada briefing, "pronto", "achados enviados", "verificado" e "integrado"
  manda também uma linha a ele, que atualiza o board a partir delas.

## Janela de compactação por sessão

Cada sessão de uma equipe tem a sua própria janela de auto-compactação. Vale a primeira destas que estiver definida:

1. a da própria sessão: `autocompact` num membro (ou em `lead`) do arquivo da equipe, as opções
   avançadas do menu, ou `rein team add <persona> --autocompact <window>`;
2. para um recruta, a dos recrutas: `rein team --dynamic --recruit-autocompact <window>`, as opções
   avançadas do menu, ou `dynamic.autocompact` no arquivo da equipe;
3. a da equipe, para todos: `rein team --autocompact <window>`, o menu, ou `autocompact` no arquivo da equipe;
4. `REIN_AUTOCOMPACT`;
5. `400000`.

Uma janela é um número de tokens a partir de 100k (`200000`, `500k`, `1M`), `auto`, ou `off`, que não passa `--autocompact` e
deixa com o Claude Code. Qualquer outra coisa é recusada, com os formatos aceitos, antes de qualquer coisa iniciar. O rein
registra a janela de cada sessão na run quando cria a sessão, então `resume` e `refresh` a mantêm mesmo
que `REIN_AUTOCOMPACT` tenha mudado desde então. Para mudar a de um membro, remova-o e traga-o de volta com
`rein team add <member> --autocompact <window>`; mudar a da líder significa iniciar uma equipe nova.

## Onde as equipes ficam guardadas

**O seu repositório fica limpo.** As definições de equipe são salvas fora dele por padrão, e as equipes em execução são
acompanhadas na sua pasta de estado:

| O quê | Onde |
| --- | --- |
| Equipe salva, num projeto git (o padrão nele) | `.rein/teams/<name>.json` no projeto |
| Equipe salva, nos demais casos, ou com `--user` | `~/.config/rein/teams/<name>.json` |
| Equipe em execução | `~/.local/state/rein/teams/<run>.json` (`$XDG_STATE_HOME`) |
| O board de tarefas de uma equipe | `.rein/runs/<run>/` (o padrão num projeto git), ou `~/.local/state/rein/teams/<run>/` quando o projeto [guarda os arquivos fora do repositório](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto) |
| As specs curtas de um projeto | `.rein/specs/` ([no git, se você escolher](project-files.md#specs-no-git)), ou `~/.config/rein/projects/<key>/specs/` quando ele guarda os arquivos fora |
| Os [relatórios de pesquisa](project-files.md#relatórios-de-pesquisa) de um projeto | `.rein/research/`, ou `~/.config/rein/projects/<key>/research/` quando ele guarda os arquivos fora |
| As [notas da equipe](team-notes.md) de um projeto | `.rein/memory/`, ou `~/.config/rein/projects/<key>/memory/` quando ele guarda os arquivos fora |
| As worktrees dos membros | `.rein/worktrees/<run>/` no projeto, `~/rein/<project>/worktrees/<run>/` quando [ela não pode ser usada](worktrees.md#o-lugar-padrão), ou [o lugar que você escolher](worktrees.md#escolhendo-onde-as-worktrees-ficam) |
| A janela de compactação e o [contexto](project-context.md#contexto-do-projeto) de cada sessão, para o `status` e o hub | `~/.local/state/rein/teams/<run>/sessions/<session>.json` |

Esses registros ficam depois que uma equipe para, para que o `resume` possa trazê-la de volta. Para apagar os antigos, veja
[Apagar runs antigas](team-lifecycle.md#apagar-runs-antigas).

**Registros de outras versões do rein.** O registro de uma equipe leva um `schemaVersion`, e o rein só lê como equipe
a versão que ele escreve, 7. Uma run com versão menor é de um rein mais antigo: `status` e `list` a citam, o [`rein
team prune`](team-lifecycle.md#apagar-runs-antigas) a apaga, e todos os outros comandos a recusam com `run <run> is
from an older rein (record version N): close any tmux session it left by hand (tmux ls), then rein team prune <run>`.
O `prune` deixa as worktrees, os branches e a pasta em `.rein/runs/` de uma run assim, e diz o que há lá. Termine ou pare as equipes em
execução antes de atualizar. Um registro escrito por um rein mais novo é somente leitura: `status` e `list` o
mostram, `stop` para as sessões dele sem mudar o registro e diz `rein: run <run> was written by a newer rein;
stopped its sessions without updating the record`, e os comandos que o mudam (`add`, `remove`, `resume`) falham com
`run <run> was written by a newer rein; upgrade rein`.

**Hosts de sessão.** O registro de cada membro nomeia onde a sessão dele roda, como `host: {kind, id}`. Hoje o único
host é o tmux. Se um registro nomeia um host que este rein não tem (de um rein mais novo), `status` mostra esse membro como `unknown
(<id>: session host <kind> is not available in this rein)`; `stop` avisa e para os outros membros, e `remove`
avisa e ainda tira o membro da equipe;
`attach` e trazer o membro de volta com `add` se recusam; e `resume` deixa o membro como está e
reabre a líder.

## O arquivo da equipe

Um arquivo de equipe é assim; o `model` ou o `effort` de um membro vale mais que o da equipe, e ambos valem mais que o da
persona. A líder é sempre a persona `lead`: o objeto opcional `lead` guarda só o seu `model`,
`effort` e `autocompact`. `autocompact` ([janela](#janela-de-compactação-por-sessão)) também vale para a
equipe, para um membro e para `dynamic`. `tier` ([tier de custo](usage.md#tiers-de-custo)) é o da equipe: `low`, `medium` ou `high`;
um `model` ou `effort` definido em qualquer lugar do arquivo vale mais que ele.

```json
{
  "lead": { "model": "opus" },
  "members": [
    { "name": "architect-01", "persona": "architect" },
    { "name": "reviewer-01", "persona": "reviewer", "model": "sonnet", "effort": "high" }
  ],
  "lang": "en",
  "model": "opus",
  "autocompact": "500k"
}
```

Uma [equipe dinâmica](team-lifecycle.md#equipes-dinâmicas) acrescenta um objeto `dynamic`, e os seus `members` podem ficar vazios. Todo campo de
`dynamic` é opcional (`{}` quer dizer os padrões: até 8 membros ativos, qualquer persona, recrutas com o
modelo e o effort da equipe, ou senão os da persona deles):

```json
{
  "lead": { "model": "opus" },
  "members": [],
  "dynamic": { "max": 4, "allow": ["developer", "reviewer", "tester"], "model": "sonnet", "effort": "medium" }
}
```

Um arquivo de equipe com uma chave `coordinator`, ou com uma `persona` em `lead`, é inválido: `A team cannot choose
its leader: the lead always leads. Keep only lead: { model, effort, autocompact }.` (`rein team list` o mostra como
`invalid`).

## Requisitos e limites

- tmux. No Windows, as equipes rodam no WSL. Uma equipe dinâmica sem tmux ainda abre a líder, depois de avisar
  que ela não consegue recrutar membros.
- Um tmux feito para o Windows nativo estraga letras com acento e de outros alfabetos. A pasta do projeto e as
  worktrees dos membros podem ter essas letras. Um membro não abre quando a sua pasta de usuário do Windows, as
  pastas do rein ou do Node, ou um arquivo de perfil de um membro as têm no caminho: o rein diz qual é o
  caminho e não inicia nada.
- No PowerShell, escreva uma lista entre aspas: `rein team --members 'developer,reviewer' --quota '5h=80,7d=60'`.
  Sem elas o PowerShell entrega ao rein `developer reviewer`, com espaço, que o rein lê como a mesma lista.
- O Claude Code já precisa confiar na pasta, porque os membros em segundo plano não conseguem responder ao pedido de confiança.
  Num repositório git, o que conta é a raiz do repositório (as worktrees e as subpastas a seguem; uma
  pasta-mãe confiável não basta); fora do git, a pasta ou uma pasta-mãe. Se ela não é confiável, rode
  `claude` nessa raiz uma vez e aceite o pedido.
- Encerrar a líder não para os membros (o trabalho deles pode estar pela metade); o rein mostra o
  comando `rein team stop`. Para reabrir a líder depois, use [`rein team resume`](team-lifecycle.md#retomar-uma-equipe).
  Deixar uma líder que roda no tmux não encerra nada: veja [Onde a líder roda](#onde-a-líder-roda).
- Com as [worktrees](worktrees.md#onde-os-membros-trabalham-git-worktrees) desligadas (`--no-worktrees`, ou fora do git), os membros dividem uma
  só árvore de trabalho, então a líder mantém dois membros longe dos mesmos arquivos.
- `rein team add` se recusa a adicionar um membro cujo nome de sessão tmux (`rein-<run>-<member>`) já está ocupado por
  outra sessão tmux: `A tmux session named <name> already exists, so <member> was not added. Close it
  (tmux kill-session -t =<name>) and run the command again.`
- As equipes dependem da mensagem entre sessões do Claude Code, entre sessões interativas locais.
