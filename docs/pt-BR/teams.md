# Equipes

[← rein](README.md) · [English](../en/teams.md)

**Nesta página**

- [O menu da equipe](#o-menu-da-equipe)
- [Onde a líder roda](#onde-a-líder-roda)
- [Nomes, várias equipes e a trava](#nomes-várias-equipes-e-a-trava)
- [A líder só coordena](#a-líder-só-coordena)
- [Como as sessões conversam e rodam](#como-as-sessões-conversam-e-rodam)
- [Iniciar uma equipe: opções e verificações](#iniciar-uma-equipe-opções-e-verificações)
- [Mudar uma equipe](#mudar-uma-equipe)
- [Limites de cota e de chamadas ao modelo](#limites-de-cota-e-de-chamadas-ao-modelo)
- [Como o trabalho flui](#como-o-trabalho-flui)
- [Janela de compactação por sessão](#janela-de-compactação-por-sessão)
- [Onde as equipes ficam guardadas](#onde-as-equipes-ficam-guardadas)
- [O arquivo da equipe](#o-arquivo-da-equipe)
- [Requisitos e limites](#requisitos-e-limites)

`rein team` inicia várias sessões do Claude Code que trabalham juntas. Você fala com a **líder**, que abre no
seu terminal (em geral dentro do tmux: veja [Onde a líder roda](#onde-a-líder-roda)) e planeja, delega e decide, mas não
muda o projeto; cada **membro** roda em uma
sessão tmux própria, em segundo plano, com a sua persona, e faz o trabalho.

```sh
rein team                                  # menu: escolha uma equipe salva ou monte uma (também: rein → Equipe)
rein team --members architect,reviewer     # equipe ad hoc, sem menu
rein team --dynamic                        # a líder recruta membros conforme o trabalho pede
rein team feature                          # inicia a equipe salva "feature"
rein team add debugger                     # mais um membro em segundo plano
rein team attach reviewer                  # abre um membro aqui (para sair: Ctrl+B e depois D)
rein team attach                           # volta para a líder
rein team status                           # membros, nomes de sessão, modelo·effort, ocioso/ocupado, comandos de attach
rein team remove debugger                  # para um membro e o tira da equipe (--discard descarta também o trabalho não integrado)
rein team add debugger                     # ...e depois o traz de volta com a conversa dele
rein team add reviewer --program opencode --model <provider/model>   # um membro no opencode
rein team quota                            # mostra ou muda o limite de cota
rein team calls                            # mostra ou muda o limite de chamadas ao modelo
rein team refresh developer                # reinicia um membro para ele pegar o contexto novo do projeto
rein team edit review --tier low           # muda o tier de custo, as worktrees ou o limite de membros de uma equipe salva
rein team set --tier low                   # o mesmo, para uma equipe em execução
rein team sweep                            # depois de um merge: volta a worktree de cada membro à base
rein team copy                             # guarda o que não está em commit nesta pasta (uma pausa)
rein team stop                             # encerra a equipe: os membros, depois a líder; remove as worktrees já integradas
rein team resume                           # traz uma equipe de volta depois que o terminal fechou ou o computador reiniciou
rein team list                             # equipes salvas, em execução e retomáveis
rein team prune                            # escolha runs antigas desta pasta para apagar (só arquivos do rein; as conversas do Claude Code ficam)
```

Ao iniciar, o rein diz quem está na equipe, onde os membros trabalham e o que digitar depois, e então abre a líder. O
`rein team status` dá o comando que abre a sessão de um dos membros, nunca para um sem sessão. Ele termina em `--run <execução>` quando o
comando curto não chegaria a esta equipe: de outra pasta, ou com outra equipe rodando aqui.

```text
✓ Team imgx-review-01 started, with 2 members in the background.

    architect-01
    developer-01

  Each member that writes code works in its own folder (git worktree) under
  ~/imgx/.rein/worktrees/imgx-review-01, made from main.
  The team acts without asking you first (yolo mode).

  To check on the team, from another terminal:
    rein team status

  To have every new member work in the team's folder:
    rein team set --no-worktrees --run imgx-review-01

  To stop the team:
    rein team stop imgx-review-01

  Opening the lead…
```

![rein team status, com a líder, o developer-01 e o reviewer-01](../images/team-status.pt-BR.svg)

A partir daí a líder trabalha para você: aqui ela relata uma mudança que o reviewer verificou, com o
[hub do rein](hub.md) acima do prompt.

![A líder relata uma mudança verificada e pergunta se deve adicionar um membro devops para o merge](../images/team-done.pt-BR.svg)

## O menu da equipe

`rein team` (ou **Equipe** no primeiro passo do `rein`) começa perguntando o que fazer. Ele lista
só as escolhas que existem:

- **Voltar para a equipe X**: quando uma equipe desta pasta está rodando, é a primeira e já vem selecionada, com quantos
  membros tem. Com várias, **Voltar para uma equipe rodando (2)** pergunta qual. O rein conecta o seu terminal a uma
  líder no tmux, [retoma](team-lifecycle.md#retomar-uma-equipe) uma equipe cuja líder fechou e avisa quando a líder está
  aberta em outro terminal. A primeira tela do `rein` também a oferece primeiro.
- **Retomar uma equipe**: uma das equipes desta pasta que pode ser [retomada](team-lifecycle.md#retomar-uma-equipe). As que
  você parou vêm por último, marcadas com `parada`. Depois você escolhe
  **Retomar**, **Retomar e atualizar o contexto antes** ou **Mudar o tier de custo**. Uma equipe parada pelo limite de
  cota também oferece seguir.
- **Iniciar uma equipe salva**: cada uma tem o rótulo `· sua` (salva em `~/.config/rein/teams`) ou `· do projeto`
  (em `.rein/teams`), por exemplo `arch-council · sua`; a que está em destaque mostra também a pasta e os
  membros, ou por que não pode iniciar. Quando nenhuma equipe salva pode iniciar, a escolha diz `nenhuma delas pode
  iniciar`.
- **Montar uma equipe nova**: **Membros fixos** (você escolhe os membros agora) ou **Dinâmica** (a líder
  recruta conforme precisar; veja [Equipes dinâmicas](team-lifecycle.md#equipes-dinâmicas)).

Uma equipe nova pergunta os membros (a líder sempre está lá) e
[em que idioma o Claude responde](usage.md#idioma-das-respostas). Num repositório git, pergunta depois onde os
membros que escrevem código trabalham: **Cada um numa pasta própria (git worktree)**, a resposta já marcada, que ocupa
mais disco, ou **Todos nesta pasta**, onde dividem os arquivos e a branch
([worktrees](worktrees.md#onde-os-membros-trabalham-git-worktrees)). Então vem o
[tier de custo](usage.md#tiers-de-custo) (`medium`, a menos que você mude), sob uma tabela do modelo·effort que cada tier dá a
cada sessão. Em seguida vêm as **Opções avançadas**, fechadas por padrão (**Pular**). **Abrir** lista o que você pode ajustar,
até **Pronto**: o [modo de permissão](usage.md#modos-de-permissão) das sessões do Claude Code; modelo, effort e [janela de compactação](#janela-de-compactação-por-sessão) de todos, da
líder, de cada membro (por exemplo, opus para a líder, sonnet ou haiku para os membros) e, numa equipe dinâmica, dos
recrutas; e o [limite de cota](limits.md#o-limite-de-cota). O que você ajusta ali vale mais que o tier. Num projeto que já usa o
[opencode](opencode.md#iniciar-uma-equipe-com-um), cada membro também tem a pergunta do programa.
Uma equipe dinâmica faz perguntas próprias antes disso, depois que os membros são escolhidos: quantos membros ativos de uma
vez no máximo (2 a 12, padrão 8), se a líder pode recrutar qualquer persona ou só as que você escolher, e quais. Depois pergunta o **nome da equipe**. Um nome aleatório de duas palavras, como `calm-otter`, vem primeiro e já
marcado, e **Sortear outro nome** traz outro. A lista também tem nomes feitos das personas, a opção de digitar
o seu e, numa equipe fixa, ideias do Claude (uma chamada rápida ao haiku com a pasta, a branch e as personas; sem
ferramentas, não salva como sessão). Por
fim pergunta onde salvar a equipe.

Antes de a equipe abrir, o rein pode pedir que você aceite preferências e fatos que as sessões escreveram
([quais fatos carregam](team-notes.md#quais-fatos-carregam)), e pode se oferecer para preparar o contexto do projeto
([a oferta](project-context.md#a-oferta-quando-uma-equipe-começa)).

Antes de iniciar, o rein mostra um resumo: uma tabela com a persona, o modelo·effort (`*` marca o valor da
persona no tier da equipe) e a janela de compactação (`400k`; `do claude` quando o rein não passa nenhuma) de cada sessão, o
tier (`Tier de custo: medium.`), onde os membros trabalham e, com worktrees, a pasta em que são criadas (ou por que
não há), como os nomes de sessão são formados, se a equipe é [isolada](isolation.md), as escolhas dos recrutas (equipe dinâmica), o modo de permissão, em que idioma o Claude responde (`O Claude responde em: o idioma em que você escrever.`) e, para uma equipe que você escolheu salvar, `Será
salva como "<name>" … ao Iniciar ou Cancelar (Ctrl+C não salva).` Depois pergunta:

| Escolha | O que faz |
| --- | --- |
| **Iniciar** | Inicia a equipe. |
| **Mudar o tipo (fixa ou dinâmica)**, **Mudar os membros** (**Mudar os membros iniciais** numa equipe dinâmica), **Mudar o recrutamento** (equipe dinâmica), **Mudar o idioma das respostas do Claude**, **Mudar o tier de custo**, **Mudar onde os membros trabalham** (num repositório git), **Mudar as opções avançadas**, **Mudar os perfis** (num projeto com perfis), **Mudar o nome ou onde salvar** | Pergunta de novo só essa parte e volta ao resumo. Só para equipes novas, exceto **Mudar o idioma das respostas do Claude**, **Mudar o tier de custo**, **Mudar onde os membros trabalham** e **Mudar os perfis**, que as equipes salvas também oferecem. |
| **Cancelar** | Sai sem iniciar nada. |

Uma equipe nova é salva quando você sai do resumo, com **Iniciar** ou **Cancelar**. Ctrl+C não salva nada.

O resumo de uma equipe salva diz onde os membros trabalham e oferece **Iniciar**, **Mudar o idioma das respostas do Claude**, **Mudar o tier de
custo**, **Mudar onde os membros trabalham** (num repositório git), **Mudar os
perfis** (num projeto com perfis) e **Cancelar**. As mudanças ali valem para esta partida até você dizer o contrário: em **Iniciar** ou **Cancelar**, o rein pergunta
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

- **Deixar rodando:** digite [`/leave`](hub.md#sair-da-líder-e-voltar) na líder, pressione `Ctrl+B` e depois `D` (o seu
  prefixo do tmux, se você o mudou), ou feche o terminal. O rein diz que a líder continua, e como voltar e como parar.
- **Voltar:** `rein team attach`, na pasta da equipe, a abre de qualquer terminal, com ou sem `CLAUDE_CONFIG_DIR`. Com
  várias equipes rodando ali, ele pergunta qual, e de outra pasta diga a equipe: `rein team attach --run <run>`. Quando a
  líder fechou, ele imprime `rein team resume <run>` e não inicia nada. Num pipe ou no shell de um agente, ele diz como
  abrir a líder e não conecta nada. O **Voltar para a equipe X** do menu faz o mesmo.
  `rein team resume` também reinicia os membros parados, e precisa que o terminal use a pasta do Claude Code da equipe
  (veja [A conta de uma equipe](accounts.md#a-conta-de-uma-equipe)): em outra, ele para e diz os dois caminhos.
- **Dois terminais** na mesma líder mostram a mesma tela, e os dois podem digitar.
- **Encerrar:** `/exit` na líder, ou `rein team stop <run>`, que encerra a equipe inteira. Rodado de uma sessão da
  equipe, o `stop` deixa a líder ativa, para que ela possa relatar, e diz como encerrá-la. O `stop` não fecha uma líder
  que roda fora das sessões tmux do rein, no seu terminal ou num painel do seu tmux: ele avisa que ela continua aberta, e
  você a encerra com `/exit`. O `stop` funciona de qualquer terminal e, quando uma sessão continua onde o rein não a
  encontra, ele [avisa que a equipe não foi encerrada](team-lifecycle.md#remover-um-membro), diz quem continua e termina
  com 1. Uma líder que falha deixa as últimas linhas no seu terminal.

A líder roda no próprio terminal, e não no tmux, nestes casos:

| Caso | Por quê |
| --- | --- |
| Você inicia a equipe num painel do tmux | Esse painel já sobrevive, e nada é aninhado |
| Sem terminal (um script), ou sem um tmux que funcione | Não há o que conectar. Só uma equipe dinâmica sem membro inicial começa sem tmux |
| Windows nativo | O rein não abre uma sessão de tmux própria ali. Para a líder sobreviver a uma janela fechada, inicie a equipe num painel do tmux (MSYS2) |
| A conta é de um provedor de nuvem (Bedrock e parecidos) | As credenciais são do seu terminal, e no tmux a líder pegaria as de quem abriu o servidor do tmux. O rein avisa |
| [`REIN_LEAD_TMUX=off`](usage.md#a-líder-no-seu-terminal) | Você pediu |

**Na sessão tmux da líder:**

As sessões dos membros têm a mesma rolagem pelo mouse e o mesmo histórico, e a linha de status delas diz como sair
deixando-as rodando.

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
antiga com esse nome: para uma equipe com worktrees, uma branch ou pasta de worktrees; para qualquer equipe, uma [cópia de segurança](team-lifecycle.md#uma-cópia-do-que-não-está-em-commit),
uma nota da equipe, um board arquivado ou a pasta da run em `.rein/runs/`. Assim uma equipe nova nunca toma por suas as notas, as cópias ou o board de uma antiga.

**Várias equipes num projeto** ganham, cada uma, o seu número de run e as suas sessões. Os comandos rodados dentro da
sessão de uma equipe (o `rein team add` da líder, por exemplo) agem sobre essa equipe, por meio de
`REIN_TEAM_RUN`. De outro terminal, `rein team status` mostra todas as equipes que rodam na pasta, e
os comandos que agem sobre uma equipe perguntam qual num terminal (ou aceitam `--run <run>`). A líder, o devops, o reviewer e
o pm de cada equipe trabalham no mesmo checkout, e todos os membros também quando as [worktrees](worktrees.md#onde-os-membros-trabalham-git-worktrees) estão
desligadas: mantenha as equipes em partes separadas do código.

**O status como dados.** `rein team status --json` imprime as mesmas equipes em JSON, para scripts: o nome de cada equipe,
o nome da pasta do projeto, o estado, o número de membros, quando começou e o nível de cota, e para a líder e cada membro a
persona, o estado, o modelo, o effort, a branch, o uso de contexto e o custo estimado, como o [hub](hub.md) os escreveu por
último. As horas estão no horário local desta máquina, com a diferença para o UTC, e `stateMeanings` diz o que significa cada
estado encontrado. Ficam de fora os caminhos completos, os nomes de tmux e de sessão, os ids de processo, a conta, o gateway, as opções
de rede e o board. [Outro programa de IA](mcp.md) pode receber os mesmos dados.

**Uma mudança por vez em cada equipe.** Os comandos que mudam uma equipe (`add`, `remove`, `resume`, `stop`, `set`,
`refresh`, `sweep`) pegam uma trava no registro da equipe
(`<run>.lock` ao lado dele, na pasta de estado), para que dois deles nunca sobrescrevam as mudanças um do outro. Um
comando espera até 5 segundos pela trava e depois falha com `A equipe <run> está ocupada: outro comando rein team (pid N) está com <path>. Tente de novo
daqui a pouco.` Uma trava deixada por um processo que morreu, ou cujo pid outro processo recebeu depois de um reinício, é assumida
sozinha. `rein team stop` ainda encerra as sessões quando a trava está ocupada, e avisa que o registro não foi marcado como parado. A trava vale só nesta máquina.

#### Uma sessão travada

O `rein team status`, a forma `--json` dele e o [hub](hub.md) mostram uma sessão como `travado` (`stuck` em inglês) quando o sistema parou o
processo dela (`kill -STOP`, ou um `Ctrl+Z` no shell que a abriu). Uma sessão assim não faz nada, nem recebe mensagens, e
os arquivos dela continuam dizendo o que ela fazia antes, muitas vezes `ocioso`. O `rein team status` acrescenta o comando
que a faz continuar: `kill -CONT <pid>`. Se você a
parou com `Ctrl+Z` no seu próprio shell, digite `fg` lá.

O rein não toma um membro travado por um ocioso. O `rein team sweep` mantém a worktree dele e diz que ele está travado,
com esse comando; o `rein team refresh` o deixa rodando, a menos que você passe `--force`; a parada da
[cota](limits.md#o-limite-de-cota) o fecha junto com os membros que ainda trabalham; e ele não recebe a linha que acorda os membros
quando a equipe continua. O `rein team stop` e o `rein team refresh --force` o encerram como a qualquer outro membro.

É só isso que o rein chama de travada. Uma sessão quieta por muito tempo, rodando um comando demorado ou esperando uma
resposta mantém o próprio estado. O rein lê o processo em `/proc`, então sabe disso no Linux e no WSL; no macOS e no
Windows nativo o status mostra o que a sessão disse por último.

`Ctrl+Z` dentro do painel de um membro não é uma parada dessas, e não deixa o membro suspenso. O painel diz
`Claude Code is suspended. Run fg to bring it back`, mas não há um shell onde digitar `fg`, então o próprio processo rein
do membro olha o terminal a cada 5 segundos e traz o Claude Code de volta, em cerca de 10 segundos. No seu próprio shell,
o `Ctrl+Z` funciona como sempre. Se o painel de um membro continuar assim (o rein lê o terminal com o `stty`, e para de
olhar onde não consegue), este comando o traz de volta de outro terminal (`<name>` é a sessão tmux do membro,
`rein-<equipe>-<membro>`: o `tmux ls` lista todas):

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
[`templates/`](../../templates/pt-BR), em inglês e em português. Uma equipe recebe os do seu idioma,
exceto o `spec.md`: a que escreve as specs em inglês recebe o em inglês.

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
líder. Uma sessão cujo turno terminou enquanto um comando dela ainda roda em segundo plano aparece como `ocioso`, ali e no
`rein team status`. Os membros recebem um preâmbulo com os colegas e as regras da equipe, e se apresentam
à líder quando começam.

**As ferramentas da equipe.** A líder e cada membro também recebem ferramentas do rein: a `team_status` e a `read_board`
mostram a equipe da própria sessão e o quadro dela, e a `write_note` escreve uma das [notas da equipe](team-notes.md). Não há
nada a configurar, e o Claude Code não pede permissão para elas.

Um membro também pode rodar em outro agente de programação, o opencode. Ele fala pelo rein em vez do `SendMessage`, não
lê nem escreve notas da equipe: veja [Membros no opencode](opencode.md).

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
ou `--mode <mode>` para mudar isso em todas, menos nos [membros no opencode](usage.md#modos-de-permissão), e rode equipes só em repositórios em que você confia. Em um
modo que pergunta, a sessão para em cada pedido de permissão até você responder no terminal dela. Depois de dois
minutos a líder avisa: veja [Quando um membro espera uma resposta](hub.md#quando-um-membro-espera-uma-resposta).
Em `auto` um membro não para: ele é recusado e avisa a líder.
`--mode auto` mantém uma checagem e, nos nossos dois testes, não parou para perguntar: veja
[Modos de permissão](usage.md#modos-de-permissão).

## Iniciar uma equipe: opções e verificações

**Opções** para iniciar uma equipe: `--members a,b,c`, `--name <team>`, `--lang <tag>`/`--pt`,
`--tier <t>` ([tier de custo](usage.md#tiers-de-custo)), `--model <m>`, `--effort <e>`,
`--autocompact <w>` ([janela](#janela-de-compactação-por-sessão)), `--safe`/`--mode <m>`, `--no-worktrees`
([Onde os membros trabalham](worktrees.md#onde-os-membros-trabalham-git-worktrees)), `--save <name>` (num projeto git salva no `.rein/teams` do repositório, com os
outros arquivos do projeto; nos demais casos, ou quando o projeto guarda os arquivos fora do repositório, em `~/.config/rein/teams`.
`--project` e `--user` escolhem o lugar, e só funcionam com `--save`), e `--print-cmd` para ver os comandos sem iniciar nada.
`--with-my-setup` inicia a equipe com a sua própria configuração. Sem ela, toda sessão é [isolada](isolation.md).
`--dynamic` faz uma [equipe dinâmica](team-lifecycle.md#equipes-dinâmicas), com `--max`, `--allow` e
`--recruit-model`/`--recruit-effort`/`--recruit-autocompact`. `--profile <name>`, `--profiles
<persona|member>=<name>,...` e `--no-env` escolhem os [perfis de gateway](profiles.md#perfis-numa-equipe); `--quota`,
`--quota-margins`, `--quota-resume` e `--max-model-calls` definem os [limites](limits.md). `rein team
attach architect` e `rein team remove architect` funcionam quando só um membro ativo tem essa persona.
Com mais de cinco membros, o rein avisa sobre o custo em tokens; numa equipe dinâmica, avisa só acima de um limite de
oito (veja [Custo](team-lifecycle.md#equipes-dinâmicas)). `--save` se recusa a salvar uma equipe que não iniciaria.

## Mudar uma equipe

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
  e também aparece na lista. A líder o pega quando inicia de novo (veja abaixo). Os recrutas usam o tier novo daí em diante.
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
  número de membros iniciais da equipe. As instruções da líder mantêm o número antigo até ela iniciar de novo:
  avise-a.
- **A líder** não é avisada: ela mantém o modelo e as instruções até iniciar de novo. Digite `/exit` na líder e rode
  `rein team resume <run>`: enquanto a líder roda, o `resume` só a abre. A líder só roda `rein team set` quando você
  pede.

**Veja os comandos antes.** `--print-cmd` funciona ao iniciar uma equipe, com `rein team add` e com
`rein team resume`. Ele mostra exatamente o que o rein rodaria, a partir do mesmo plano que seguiria, e
não registra nada. O único arquivo que ele pode escrever é `.rein/.gitignore`, para que os
[caminhos que ele nomeia](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto) fiquem fora do git. Para cada membro, num repositório git: os comandos `git worktree add` e `git worktree lock` que
dão a ele um [worktree](worktrees.md#onde-os-membros-trabalham-git-worktrees); depois o comando `tmux new-session` com as variáveis que ele passa, rodado num
subshell que antes faz `cd` para a pasta em que a sessão começa (a worktree, ou a sua pasta sem uma), o
`tmux set-option` que mantém visível um painel encerrado, e uma linha `#   which runs:` com o comando
`claude` do membro; depois o comando da líder, com as configurações dela. As linhas que começam com `#` descrevem o que o rein registraria.
As variáveis `-e` são as que o rein repassa (veja [Padrões das sessões](#como-as-sessões-conversam-e-rodam)), vazias
quando não definidas no seu shell. Nenhuma variável de conta está entre elas (veja [A conta de uma equipe](accounts.md#a-conta-de-uma-equipe)), então um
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
que cada membro recebe) são em inglês, que é o que um modelo lê melhor. Sem uma escolha, a líder e os membros respondem
no idioma em que você escreve. `--lang`, ou `lang` no arquivo da equipe, define o idioma em que respondem e
o do que o rein imprime, como numa sessão avulsa (veja [Idioma das respostas](usage.md#idioma-das-respostas)),
então `--lang pt` dá a equipe inteira em português para você. A exceção: a equipe escreve em inglês as specs, os relatórios
de pesquisa e as notas novas, e o [`rein read --pt` os traduz para você](read.md#ler-em-português). Com a tradução
desligada no projeto, ela os escreve no mesmo idioma do resto. Uma equipe que já está aberta pega a mudança quando as
sessões recomeçam.

**Modelo e effort por sessão.** Sem `--model`/`--effort`, cada sessão roda com o que a persona dela tem
no [tier de custo](usage.md#tiers-de-custo) da equipe. Em `medium`, o padrão,
`rein team --members developer,reviewer` dá à líder e ao reviewer opus·medium e ao developer sonnet·high. `--model opus` põe toda sessão no opus e deixa o effort de cada persona
(o developer fica com opus·high). Em cada campo, o valor de um membro no arquivo da equipe vale mais que o da equipe,
que vale mais que o da persona ([precedência](usage.md#modelo-e-effort)). O rein resolve os valores quando cria
cada sessão e os registra na run. `rein team status` os mostra numa coluna `model·effort`
(`-` quando nada foi registrado), e o [hub](hub.md#acompanhando-a-equipe-o-hub-do-rein) e o `resume` os usam também,
então editar o frontmatter de uma persona não muda uma equipe em execução:

```text
Team imgx-review-01 in ~/imgx

    lead          idle  opus·medium
    developer-01  busy  sonnet·high
    reviewer-01   idle  opus·medium

  2 members. Cost tier: medium.
  Each member that writes code works in its own folder (git worktree) under
  ~/imgx/.rein/worktrees/imgx-review-01, made from main.
  Model calls in one turn: warning at 100, stop at 200.

  To open a member's session:
    rein team attach developer-01

  To have every new member work in the team's folder:
    rein team set --no-worktrees --run imgx-review-01
```

Numa equipe em português, o texto e os estados aparecem em português. Num pipe ou num script, cada linha tem também o nome da sessão e o comando que a abre, os caminhos vêm inteiros e os
estados ficam em inglês. Para um script, use `--json`.

`--save` salva só o que você digitou, não os padrões das personas.

## Limites de cota e de chamadas ao modelo

`--quota 5h=80,7d=60` limita quanto da cota da sua conta uma equipe usa: avisa, faz os membros salvarem o trabalho e os
para antes do limite. Toda sessão também tem um limite de chamadas ao modelo em um turno, para que um loop acabe. Os dois
estão em [Limites](limits.md).

## Como o trabalho flui

Diga à líder o que você quer. Ela divide o trabalho, manda tarefas aos membros, acompanha os relatos deles, manda
verificar o resultado e responde a você. Ela pode chamar um especialista com `rein team add <persona>`,
[trazer de volta](team-lifecycle.md#trazer-de-volta-um-membro-removido) um membro que removeu antes e dispensar um de que não
precisa mais com [`rein team remove`](team-lifecycle.md#remover-um-membro).
Conforme os membros relatam, a líder conta a você o que mudou em uma tarefa (pronta, verificada,
integrada, travada) em um bloco curto e sempre igual: quem e tarefa, situação, o que mudou, evidência, próximo passo
e o que ela precisa de você. Cada mensagem de um membro é uma vez de fala na sua conversa, então, para uma que não muda
nada para você, como uma simples confirmação de recebimento, a líder escreve uma linha curta dizendo quem e o quê. Para
receber menos, diga à líder ou peça silêncio no [contexto do projeto](project-context.md). Aí uma mensagem de membro
recebe só essa linha, e a líder fala mais quando precisa de uma decisão ou aprovação, quando você pergunta como vai (uma
tabela compacta, uma linha por tarefa ativa), quando um pedido termina (um resumo final) e quando algo trava ou é
arriscado.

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
- **Sem devops**, nada é juntado. Com worktrees, a líder diz a você a branch, `rein/<run>/<member>`, e pode
  adicionar um membro devops (`rein team add devops`). Para trazer o trabalho você mesmo, rode
  `git merge rein/<run>/<member>` no seu checkout, na branch base. Sem worktrees, a mudança já está na sua pasta,
  sem commit.
- **O id** é o hash do commit na branch do autor com worktrees, e uma impressão digital do diff com a
  lista dos arquivos mudados sem elas, para que todos conferam a mesma coisa.
- **Escalonamento.** Uma contestação, ou uma terceira rodada numa tarefa, vai à líder. A líder cutuca um membro que
  ficou quieto (`rein team status` mostra quem está ocioso) e avisa todos quando um membro é removido ou uma tarefa é
  cancelada.
- **O board.** Quando há um pm, cada briefing, "pronto", "verificado" e "integrado"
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
team prune`](team-lifecycle.md#apagar-runs-antigas) a apaga, e todos os outros comandos a recusam.

Com versão de 2 a 6, a equipe não está perdida. O rein 0.56.0 ainda a retoma (`npm install -g
@jnerytech/rein@0.56.0` e depois `rein team resume <run>`), e [Migrar uma equipe antiga](migrate-team.md) leva o
trabalho dela para a versão atual. A recusa diz as duas coisas, e o `prune` cita uma run assim antes de apagá-la:
depois disso, nada a retoma. Uma run de versão 0 ou 1 não pode ser retomada: feche à mão a sessão tmux que ela tiver
deixado (`tmux ls`) e depois rode o `prune`.

O `prune` deixa as worktrees, os branches e a pasta em `.rein/runs/` de uma run assim, e diz o que há lá. Termine ou pare as equipes em
execução antes de atualizar. Um registro escrito por um rein mais novo é somente leitura: `status` e `list` o
mostram, `stop` para as sessões dele sem mudar o registro e diz `rein: a equipe <run> foi gravada por um rein mais
novo; as sessões dela foram paradas sem atualizar o registro`, e os comandos que o mudam (`add`, `remove`, `resume`) falham com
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

Um arquivo de equipe com uma chave `coordinator`, ou com uma `persona` em `lead`, é inválido: `Uma equipe não escolhe a líder: ela é sempre a persona lead. Deixe só lead: { model, effort, autocompact }.` (`rein team list` o mostra como
`invalid`).

Um membro pode rodar no opencode, com `"program": "opencode"`: veja [Iniciar uma equipe com um](opencode.md#iniciar-uma-equipe-com-um).

Um arquivo de equipe não consegue desligar o [isolamento](isolation.md). O campo `"repoOnly"` não faz nada: toda equipe
começa isolada. Com `false`, o rein avisa e cita `rein team --with-my-setup`.

## Requisitos e limites

- tmux. No Windows, as equipes rodam no WSL, ou nativamente com um tmux no `PATH`, como o do MSYS2. Uma equipe dinâmica sem tmux ainda abre a líder, depois de avisar
  que ela não consegue recrutar membros.
- Um tmux feito para o Windows nativo estraga letras com acento e de outros alfabetos. A pasta do projeto e as
  worktrees dos membros podem ter essas letras. Um membro não abre quando a sua pasta de usuário do Windows, as
  pastas do rein ou do Node, ou um arquivo de perfil de um membro as têm no caminho: o rein diz qual é o
  caminho e não inicia nada.
- No PowerShell, escreva uma lista entre aspas: `rein team --members 'developer,reviewer' --quota '5h=80,7d=60'`.
  Sem elas o PowerShell entrega ao rein `developer reviewer`, com espaço, que o rein lê como a mesma lista.
- **Membros em segundo plano não conseguem responder às primeiras perguntas do Claude Code:** se você confia na pasta
  e, no modo yolo, se aceita que ele pule as checagens de permissão. Antes de uma equipe nova, o rein diz quais respostas
  faltam, o login entre elas, e oferece abrir o Claude Code para você. As perguntas do Claude Code começam em **No,
  exit**. Leia o aviso, e só aceite se concordar. Depois digite `/exit`, e o rein continua. Essa sessão não carrega nada
  do projeto e não tem ferramentas, e o rein não responde nenhuma das perguntas. Se você disser não a uma, a equipe não
  começa, e o rein diz por quê. Se um arquivo do projeto for impedir o início de qualquer jeito, o rein diz isso antes e
  não abre nada. Num script, e dentro de uma sessão, o rein não abre nada e diz o que rodar.
- **Confiança.** Num repositório git, o que conta é a raiz do repositório: as worktrees e as subpastas a seguem, e uma
  pasta-mãe confiável não basta. Fora do git, conta a pasta ou uma pasta-mãe. Para aceitar por conta própria, rode
  `claude` nessa raiz uma vez.
- **O aviso do modo yolo.** Um aceite vale para as sessões seguintes com a mesma pasta do Claude Code. Uma equipe nova em
  outro modo, como com `--safe`, não precisa dele. Enquanto o rein consegue ver que ninguém aceitou, ele não inicia
  nenhum membro e diz o que rodar. Nem sempre ele consegue ver: no Windows nativo, nunca, nem onde uma política de
  empresa ou um arquivo de configurações que ele não consegue ler pode ter a resposta. Aí ele avisa e inicia a equipe:
  `o rein não consegue saber se o aviso do Claude Code sobre pular as checagens de permissão foi aceito.` Se os membros
  ficarem em `starting`, aceite o aviso no `rein --developer`, depois rode `rein team stop` e
  `rein team resume <team>`.
- Encerrar a líder não para os membros (o trabalho deles pode estar pela metade); o rein mostra o
  comando `rein team stop`. Para reabrir a líder depois, use [`rein team resume`](team-lifecycle.md#retomar-uma-equipe).
  Deixar uma líder que roda no tmux não encerra nada: veja [Onde a líder roda](#onde-a-líder-roda).
- Com as [worktrees](worktrees.md#onde-os-membros-trabalham-git-worktrees) desligadas (`--no-worktrees`, ou fora do git), os membros dividem uma
  só árvore de trabalho, então a líder mantém dois membros longe dos mesmos arquivos.
- `rein team add` se recusa a adicionar um membro cujo nome de sessão tmux (`rein-<run>-<member>`) já está ocupado por
  outra sessão tmux: `Já existe uma sessão tmux chamada <name>, então <member> não foi adicionado. Feche-a (tmux kill-session -t =<name>) e rode o comando de novo.`
- As equipes dependem da mensagem entre sessões do Claude Code, entre sessões interativas locais.
