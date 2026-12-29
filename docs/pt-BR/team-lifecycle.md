# Ciclo de vida da equipe

[← rein](README.md) · [English](../en/team-lifecycle.md)

**Nesta página**

- [Equipes dinâmicas](#equipes-dinâmicas)
- [Remover um membro](#remover-um-membro)
- [Trazer de volta um membro removido](#trazer-de-volta-um-membro-removido)
- [Pausar uma equipe](#pausar-uma-equipe)
- [Retomar uma equipe](#retomar-uma-equipe)
- [Nomear uma run pela equipe](#nomear-uma-run-pela-equipe)
- [Apagar runs antigas](#apagar-runs-antigas)

Como uma equipe muda depois que começa: recrutar, remover, trazer de volta, pausar, retomar e apagar. Para iniciar uma, veja [Equipes](teams.md#equipes).

## Equipes dinâmicas

Numa equipe dinâmica, a líder decide quem entra: ela recruta membros com `rein team add` quando uma
fase do trabalho precisa deles, mantém os ociosos e só os remove com `rein team remove` quando
precisa da vaga ou quando um membro claramente não tem mais papel.
Use quando você não sabe de antemão quais especialistas o trabalho exige; quando sabe, uma equipe fixa
com `--members` é mais simples e mais previsível.

```sh
rein team --dynamic                                  # só a líder; até 8 membros, qualquer persona
rein team --dynamic --members developer              # um membro inicial, mais os recrutas
rein team --dynamic --max 3 --allow developer,reviewer,tester --recruit-model sonnet --recruit-effort medium
rein team feature --dynamic                          # torna dinâmica uma equipe salva, nesta run
```

| Opção | Significado |
| --- | --- |
| `--members a,b,c` | Membros iniciais (opcional). Contam para o `--max`. |
| `--max <n>` | Máximo de membros ativos ao mesmo tempo, incluindo os iniciais (padrão 8). Começar com mais é um erro. |
| `--allow a,b,c` | Personas que a líder pode recrutar (padrão: qualquer uma). |
| `--recruit-model <m>`, `--recruit-effort <e>` | Modelo e effort dos recrutas (padrão: o `--model`/`--effort` da equipe, senão o de cada persona). |
| `--recruit-autocompact <window>` | [Janela de compactação](teams.md#janela-de-compactação-por-sessão) dos recrutas (padrão: o `--autocompact` da equipe). |

`--max`, `--allow` e as opções `--recruit-*` só funcionam com `--dynamic`. No
[menu](teams.md#o-menu-da-equipe), **Montar uma equipe nova** → **Dinâmica: a líder recruta conforme precisar** pede os membros iniciais (opcionais), o limite (2 a 12, padrão 8),
as personas permitidas (qualquer uma, ou uma lista), o idioma e o [tier de custo](usage.md#tiers-de-custo). O
modelo, o effort e a [janela de compactação](teams.md#janela-de-compactação-por-sessão) dos recrutas ficam em **Opções avançadas**; por padrão
são os de todos, senão os de cada persona no tier (e a janela padrão).

**Os limites são aplicados pelo `rein team add`, não só pelo prompt.** Numa equipe dinâmica, o `add`
recusa uma persona fora do `--allow` (`A persona "<p>" não é permitida na equipe <run>.`) e um membro além do
`--max` (`A equipe <run> já tem <max> membros ativos (o limite). Antes, remova um com rein team remove
<member>. O usuário também pode aumentar o limite, num terminal fora do Claude Code: rein team set --max <n>
--run <run>`). A líder roda o `add` no Bash dela, então vê a recusa ali. [Trazer de volta](#trazer-de-volta-um-membro-removido) um membro removido também conta para o `--max`.

Todo membro que não foi removido conta para o `--max`, inclusive um que está parado (`parado` ou
`saiu` no `rein team status`). Para liberar a vaga dele, remova-o com `rein team remove <member>`; para iniciá-lo
de novo, use [`rein team resume`](#retomar-uma-equipe).

**Mudando o limite de uma equipe em execução.** `rein team set --max <n>` faz isso sem parar ninguém; veja
[como mudar uma equipe em execução](teams.md#mudar-uma-equipe). Só você pode aumentá-lo, no seu próprio terminal.

Os limites controlam custo; não são uma barreira de segurança. No modo yolo, a líder pode rodar a maioria
dos comandos (as [regras de bloqueio da líder](teams.md#a-líder-só-coordena) cobrem só comandos de integração e de git destrutivos, comandos do tmux que fecham sessões e arquivos que o rein protege), então ela poderia contorná-los, por exemplo editando o registro da equipe ou iniciando outra
equipe. A política dela proíbe isso, mas só o prompt a impede. Se você precisa de um limite rígido, rode a equipe
com `--safe` ou `--mode <mode>` e revise os comandos dela.

**O ciclo de vida da líder.** Uma equipe dinâmica começa só com a líder, a menos que você dê membros
iniciais. A líder dimensiona o pedido primeiro e recruta só o que precisa:

| Pedido | Equipe |
| --- | --- |
| Trivial: uma correção de uma linha, uma pergunta sobre o código | um developer, conferido pelas checagens só de leitura da líder; devops só para o commit |
| Pequeno: 1 a 3 tarefas | + devops para integrar; a líder mantém o board na conversa dela |
| Maior: mais de 3 tarefas, ou várias fases | + pm desde o início (escopo, `board.md`); + reviewer e tester |

Cada recruta custa um prompt de sistema e um primeiro turno, então um pm e um devops ociosos durante uma
correção de uma linha seriam puro desperdício. Se o `--allow` deixa o devops de fora, a líder diz a você quem integra. O
prompt de sistema dela também acrescenta os limites da equipe e um ciclo de engenharia, passando só pelas fases
que o pedido exige: uma correção pequena e clara vai direto para a construção e a revisão, enquanto uma funcionalidade nova ou uma
mudança arriscada passa por todas.

1. Entender: requisitos e critérios de aceite combinados com você (pm, que também escreve as specs em EARS;
   researcher quando a resposta pede uma investigação com fontes).
2. Projetar, para componentes, interfaces ou dados novos, ou uma escolha difícil de desfazer (architect, com um ADR).
3. Segurança, quando a mudança toca autenticação, entrada do usuário, segredos, dados pessoais ou
   dependências (security, no design e no diff final).
4. Construir (developer; vários em paralelo só em arquivos separados).
5. Testar (tester; debugger para falhas que ninguém explica).
6. Portão de revisão: um reviewer em todo diff não trivial; nada é entregue com um achado bloqueante
   aberto.
7. Documentar, quando muda o que os usuários veem (tech-writer).
8. Entregar: o devops integra a mudança verificada (commit, push, CI, release ou deploy) com a aprovação
   da líder; a líder pode rodar checagens só de leitura para confirmar.

Ela recruta para uma fase quando a fase começa, e segue estas regras de composição:

- Dê trabalho a um membro ocioso antes de recrutar.
- Traga de volta um membro removido antes de recrutar um novo (`--new` quando o contexto antigo dele
  atrapalharia).
- Passe buscas e leituras a um membro, não a um subagente.
- Passe a cada recruta o briefing completo, já que um recruta não tem o histórico dela.
- Mantenha os membros ociosos. Remova um só quando a líder precisar da vaga perto do limite ou quando o membro claramente não tiver
  mais papel, e então aquele cujo contexto tem menos chance de ser útil de novo.
- Proponha a primeira equipe a você e peça a sua aprovação antes de recrutá-la. Se você comentar, ela
  revisa a proposta e pergunta de novo, até você aprová-la sem mudanças.
- Depois disso, anuncie a você cada recrutamento, retorno e remoção em uma linha (quem, por quê, quantos membros
  estão ativos do limite), sem pedir aprovação.
- Nunca contorne um limite.

As personas que uma fase cita são sugestões; a líder vê quais você tem. Se o `add` recusa
(limite ou `--allow`), ela remove um membro como acima ou passa a tarefa a um membro ocioso; nunca faz
o trabalho ela mesma. A lista de membros dela é só o ponto de partida:
o `rein team status` é a fonte da verdade, e numa equipe dinâmica ele diz quantos membros há e
quantos a líder ainda pode adicionar (num pipe, `dynamic · N/max active members`).

**Custo.** Um membro ocioso não gasta tokens: ele espera uma mensagem e não faz nada até que uma chegue
(num teste, a transcrição de um membro ocioso ficou inalterada por cerca de cinco minutos). O que gasta tokens é
quantos membros trabalham ao mesmo tempo. Cada sessão aberta também usa memória, cerca de 250 MB por processo do Claude
Code, então o limite padrão de 8 significa até nove sessões, uns 2 GB. Acima de um limite de oito,
o rein avisa, no início e quando `set --max` ou `edit --max` o aumenta: `Um limite dinâmico de <max> permite <max + 1> sessões do Claude ao mesmo
tempo. Membros ociosos não gastam tokens, mas cada um que trabalha gasta, e cada sessão usa memória (uns 250 MB).` Numa máquina com
pouca memória, passe um `--max` menor, ou diminua o de uma equipe em execução com `rein team set --max`. O rein nunca remove um membro por conta própria; para liberar memória, peça à
líder que remova os membros ociosos, ou rode você mesmo o `rein team remove`.

## Remover um membro

`rein team remove <member>` para um membro de uma equipe em execução, fixa ou dinâmica, e mantém o resto
rodando:

```sh
rein team remove reviewer-01           # pelo nome do membro
rein team remove reviewer              # pela persona, quando só um membro ativo a tem
rein team remove tester-01 --run imgx-review-01
```

O membro continua no registro da equipe como removido:

- O `rein team status` o mostra como `removido <quando>` (por exemplo `removido há 2 h`), sem comando
  de attach; o `attach` o recusa.
- O `rein team resume` não o traz de volta. O `rein team list`, o prompt de equipe de uma líder retomada
  e o preâmbulo dos membros iniciados depois o omitem.
- A worktree dele, quando tinha uma, vai junto se a branch dele já foi integrada e nada ficou sem commit. Se não,
  o rein mantém a worktree e a branch e lista o trabalho que há nelas; integre-o, ou descarte-o com
  `rein team remove <member> --discard` ([varredura](worktrees.md#onde-os-membros-trabalham-git-worktrees)).
- O nome dele nunca é dado a um novo membro: depois de remover `reviewer-01`, um novo reviewer
  (`rein team add reviewer --new`) é o `reviewer-02`, uma conversa nova. Para ter o `reviewer-01` de volta
  em vez disso, veja [abaixo](#trazer-de-volta-um-membro-removido).
- Se uma remoção foi interrompida e a sessão do membro continua rodando, rode `rein team remove <member>`
  de novo, com o nome completo: ele para a sessão.

Os comandos de uma equipe funcionam de qualquer terminal, mesmo de um que está em outro servidor tmux. Uma sessão que o
rein não encontra e que continua aberta nunca conta como encerrada: o `rein team stop` então diz `A equipe <run> NÃO foi encerrada`,
dá o nome de quem continua e deixa a equipe como em execução. É o caso de uma equipe iniciada com o rein 0.65.0 ou anterior em outro servidor tmux: digite o comando lá.

Para encerrar a equipe inteira, líder incluída, use `rein team stop` (uma líder fora das sessões tmux do rein fica aberta até você digitar `/exit`; o `rein team remove lead` avisa:
`A líder não é um membro; pare a equipe inteira com rein team stop <run>.`). A sessão de um membro removido
acaba, então os colegas dele não podem mais lhe enviar mensagens; a líder avisa a eles quando remove um.

## Trazer de volta um membro removido

O `rein team add` traz de volta um membro removido por padrão, retomando a conversa dele, para que ele mantenha
o que aprendeu. Um membro no [opencode](opencode.md) só volta pelo nome (`rein team add reviewer-01`), depois das
checagens do sistema e do provedor dele: uma persona inicia um membro novo no Claude Code.

```sh
rein team add reviewer                 # o reviewer removido, quando só um reviewer foi removido
rein team add reviewer-01              # esse membro, pelo nome
rein team add reviewer --new           # um novo membro no lugar (reviewer-02)
rein team add tester --autocompact 1M  # o tester removido, agora com a janela dele
rein team add reviewer --print-cmd     # mostra os comandos, sem fazer nada
```

Como o `add` lê o argumento:

| Você passa | O que acontece |
| --- | --- |
| O nome de um membro removido (`reviewer-01`) | Traz esse membro de volta. |
| O nome de um membro ativo | Erro: `reviewer-01 já está na equipe <run> (<state>).` |
| Uma persona sem membro removido | Inicia um novo membro, como antes. |
| Uma persona com um membro removido | Traz esse membro de volta. |
| Uma persona com dois ou mais membros removidos | Erro que os lista, por exemplo `reviewer-01 (removido há 3 h), reviewer-02 (removido há 10 min)`, e sugere `rein team add <name>` ou `--new`. O rein não escolhe. |
| Uma persona com `--new` ou `--name <n>` | Inicia um novo membro. Com o nome de um membro no lugar, `--new` e `--name` são erros. |
| Nem um membro nem uma persona | Erro: `Unknown persona or member "<x>". Personas: …` |

A saída diz o que aconteceu:

```text
✓ reviewer-01 is back in team imgx-review-01.

  It continues its conversation. It was removed 2 h ago.
  It will tell the lead that it is back.
  It works in ~/imgx.

  To open its session:
    rein team attach reviewer-01
```

Numa equipe em português, a primeira linha sai como `reviewer-01 voltou à equipe imgx-review-01.`

A primeira mensagem nova do membro é um aviso único: ele foi trazido de volta (com a hora da remoção em
UTC), a equipe pode ter mudado, os colegas atuais dele estão no prompt de sistema, e ele não deve
retomar sozinho o trabalho anterior. Ele se apresenta à líder e espera uma tarefa. Um
membro que nunca salvou uma conversa começa uma nova e se apresenta como um novo
membro. Um `rein team resume` posterior não repete o aviso.

Numa equipe dinâmica, um membro trazido de volta conta de novo para o `--max` (o `add` o recusa no limite),
mas não é conferido contra o `--allow`. Ele mantém o modelo, o effort e a janela de compactação que tinha. Se a persona dele não
existe mais, o `add` o recusa.

## Pausar uma equipe

Antes de desligar o computador, ou para continuar em outro lugar, digite `/pause` na sessão da líder, ou peça uma pausa
em palavras. Nada é enviado nem publicado, e os membros ficam abertos e parados.

1. A líder pede a todos os membros de uma vez que terminem ou desfaçam o passo atual, encerrem os processos que
   iniciaram e escrevam sua [nota](team-notes.md). Um membro com worktree faz commit no próprio branch (`WIP:` quando o
   trabalho não está pronto); um sem worktree não faz commit.
2. A líder confere cada worktree com `git status` e `git log`.
3. Um membro guarda uma [cópia do que não está em commit](#uma-cópia-do-que-não-está-em-commit) de cada pasta
   compartilhada, e da worktree de um membro que não confirmou.
4. A líder escreve a nota `handoff`: o objetivo, o que você decidiu, o que está feito, o próximo passo de cada membro,
   as cópias e o que espera por você. Um subagente novo, que só lê, a lê uma vez, para achar o que não está claro.
5. A líder diz se você pode desligar o computador, o que não está em commit nem em cópia, e como voltar: `continua` na
   mesma sessão, ou `rein team resume <run>` depois de desligar.

No `continua`, a líder confere os branches com o handoff e manda a cada membro o próximo passo. Ela só apaga o handoff
quando todos confirmam. Um membro que não responde à pausa é informado a você, e você escolhe esperar ou desligar.

### Uma cópia do que não está em commit

```sh
rein team copy [--run <run>]                              # na pasta a copiar
rein team copy --delete [<date-time> | --all] [--run <run>]
```

O comando faz um commit do que está na pasta e o guarda em `refs/rein/paused/<run>/<data-hora>`. Os arquivos, a branch
e o que está no stage ficam como estão, também no meio de um merge ou de um rebase. Um submódulo com mudanças ganha a
própria cópia, no próprio repositório. Uma cópia posterior nunca substitui uma anterior, e o rein nunca as envia; o
`git push --mirror` as levaria junto.

Ele lista o que não está em nenhuma cópia:

- arquivos cujo nome parece de segredo (`.env*`, `*.pem`, `*.key`, `id_*`), novos ou alterados. Isso vai só pelo nome,
  então uma cópia ainda pode conter um segredo;
- repositórios dentro da pasta que não são submódulos, e um submódulo em que o git não consegue trabalhar;
- o que está no stage, quando difere do último commit e também do arquivo, e um modo de arquivo no stage que o arquivo
  não tem. A cópia guarda o arquivo;
- o que não dá para ler. Arquivos ignorados não são copiados, e não são listados um a um.

Na worktree de um membro, o comando copia a worktree inteira, a partir de qualquer pasta dele, e não roda git ali
quando o rein não consegue dizer que a worktree está como ele a criou.

Para trazer um arquivo de volta: `git restore --source=<a referência> -- <arquivo>`. O `--delete` remove a cópia e
mostra a linha que a traz de volta até o git remover o que nada aponta. Com cópias de mais de uma pausa, informe a data
e hora de uma, ou passe `--all`. Uma sessão de equipe apaga só as cópias da própria equipe.

O [`rein team prune`](#apagar-runs-antigas) deixa as cópias no repositório, e o `rein team copy` não aceita mais
uma run que ele removeu. Aí use o git: `git for-each-ref refs/rein/paused/<run>` lista as cópias, o `git restore`
acima traz um arquivo de volta e `git update-ref -d <a referência>` apaga uma.

### Um handoff para outra máquina

O `/pause --share` também prepara um arquivo, `docs/handoff/<run>.md`, num branch próprio, `rein/<run>/handoff`, que
nunca é integrado. O commit é feito numa worktree temporária, então a sua pasta continua na mesma branch e com o que
você pôs no stage. Um `--share` posterior usa uma branch nova, `rein/<run>/handoff-2`, depois `-3`, e o handoff anterior
fica. Um membro procura no arquivo, e no que cada branch a enviar acrescenta, chaves e dados pessoais. Depois a líder
mostra o arquivo inteiro na resposta e pergunta numa pergunta curta, com o repositório e cada branch com seu commit.
**Nada é enviado sem esse sim**, e digitar `--share` não é esse sim.

Na outra máquina: `git fetch`, inicie uma equipe e diga à líder `continue a partir da branch rein/<run>/handoff`, ou o
branch numerado que a líder informou.
Conversas, notas, board, configurações e o que não estava em commit ficam na primeira máquina.

## Retomar uma equipe

Se a máquina reinicia, ou fecha o terminal de uma líder que não [roda no tmux](teams.md#onde-a-líder-roda), traga a
equipe de volta a partir da pasta do projeto:

```sh
rein team resume                  # a equipe desta pasta que tem algo parado
rein team resume imgx-review-01   # uma run específica (também: --run imgx-review-01)
rein team resume --print-cmd      # mostra o que faria, sem fazer
rein team resume --context        # uma sessão guiada atualiza o contexto do projeto antes
rein team resume --tier low       # volta em outro tier de custo (também --worktrees, --no-worktrees)
rein team resume --with-my-setup  # numa equipe de antes do isolamento, fica com a sua configuração
```

**Atualizar o rein.** Pare a equipe antes (`rein team stop <run>`), atualize e então `rein team resume <run>`. Uma
sessão deixada aberta continua com o que recebeu ao iniciar e passa a rodar os arquivos novos: as edições dela podem ser
recusadas, e uma ferramenta da equipe pode pedir um argumento que ela não oferece. Se você atualizou com a equipe
aberta, pare e retome logo em seguida. Uma equipe de antes do isolamento volta então
[isolada](isolation.md#equipes-de-antes-do-isolamento), com as suas conversas.
Para uma equipe do rein 0.53 ou mais antigo, veja [Migrar uma equipe antiga](migrate-team.md) antes de atualizar.

Digitando só `rein team`, o "Retomar uma equipe" do menu mostra o tier de custo da equipe, com "Retomar", "Retomar e atualizar o contexto antes" e "Mudar o tier de custo"; Esc volta à lista.

O que volta:

| Sessão | O que o `resume` faz |
| --- | --- |
| Líder | Uma que ainda roda no tmux é aberta neste terminal como está. Senão, ela inicia de novo na pasta da equipe, retomando a conversa dela, [no tmux ou neste terminal](teams.md#onde-a-líder-roda). O prompt de equipe dela é gerado de novo a partir dos membros atuais (inclusive os adicionados com `rein team add`), com uma nota dizendo quando ela foi retomada (UTC) e quais membros foram reiniciados, para que ela confira o trabalho deles. O `REIN_TEAM_RUN` é definido de novo. |
| Membro do Claude Code parado | Inicia de novo no tmux, retomando a conversa dele, sem primeira mensagem: ele espera a líder. Um membro cujo painel saiu é reiniciado do mesmo jeito. |
| Membro no [opencode](opencode.md) parado | Inicia de novo com a conversa dele, depois das [checagens](opencode.md#trabalhando-com-ele). O que não passa numa checagem continua parado, com o motivo, e os outros iniciam. |
| Membro ainda ativo (ou iniciando) | Fica como está, para que dois processos nunca dividam uma sessão. |
| Sessão que nunca salvou uma conversa | Inicia como uma sessão nova com o mesmo nome; um membro se apresenta à líder, como no início. |

`--tier` e `--worktrees` fazem a mudança que o [`rein team set`](teams.md#mudar-uma-equipe) faz, antes de qualquer coisa começar: a líder
e os membros que ele inicia pegam o modelo e o effort novos, e um membro que ficou ativo com um valor que mudou é
reiniciado como o `set` faz (um ocupado é citado, para reiniciar depois). Um tier inválido é recusado e nada é gravado.
O `resume` faz as perguntas primeiro (os arquivos do projeto, a conta) e grava o tier e as worktrees só depois do
último "sim": um "não", ou o `--print-cmd`, deixa o registro da equipe como estava. Sem terminal, a opção vale
e nada mais é perguntado.

Um "não" também não inicia ninguém: as perguntas sobre os arquivos do projeto vêm antes de qualquer membro iniciar,
inclusive a da líder. A exceção é uma worktree que o `resume` acabou de refazer ou de voltar à base, cujos arquivos só
podem ser lidos nessa hora. Um "não" ali fecha os membros que este `resume` tinha iniciado, e diz quais. Os membros que
já rodavam antes continuam abertos.

Uma equipe que começou antes de o projeto guardar os arquivos no `.rein/` recebe também a pergunta de mover o board e as specs para lá: veja [Onde o rein guarda os arquivos do projeto](project-files.md#escolhendo-o-modo).

Com worktrees, o `resume` faz primeiro a varredura das worktrees da equipe, e um membro que ele inicia ganha a worktree de volta
quando ela não existe mais (o `rein team stop` remove as já integradas), na branch do próprio membro.

Um membro cuja pasta não pode ser aberta (uma subpasta que a branch dele apagou, por exemplo) não é iniciado:
o `resume` diz qual é e segue com os outros e com a líder. O `rein team refresh` deixa rodando um membro
assim.

O rein encontra cada conversa pelo nome exato da sessão, entre as transcrições salvas na pasta da
equipe desde que a equipe começou e que não estão abertas agora. Uma sessão conta como aberta só enquanto o processo do
Claude Code roda: depois de uma queda ou de uma reinicialização, o arquivo de sessão que o Claude Code deixa para trás não
conta, mesmo que o PID dele agora pertença a outro processo (conferido no Linux por meio de `/proc`; nos outros sistemas
só o PID é conferido). Isso vale também para o `status`, o `list` e o menu.

O modelo, o effort, a janela de compactação, o modo de permissão e o idioma vêm da run, então `--model`, `--effort`,
`--autocompact`, `--mode` e `--lang` são recusados. O `--tier` muda o tier de custo. O `/model` muda um modelo dentro de uma sessão até ela acabar; o resume passa de novo o
modelo registrado, quando a run tem um. Cada sessão mantém o modelo e o
effort registrados quando foi criada, mesmo que o frontmatter da persona dela tenha mudado desde então. Equipes iniciadas
antes de existirem os padrões das personas (rein 0.13 e anteriores) não registraram nenhum, então as sessões delas continuam rodando
sem eles; um membro adicionado depois com `rein team add` recebe o padrão da persona dele.

Qual equipe, sem `<run>`:

1. A equipe da sessão em que você roda o comando (`$REIN_TEAM_RUN`), por exemplo o Bash de um membro, a menos que essa equipe
   tenha sido parada: então ele diz que você a parou, com o comando que a traz de volta.
2. Senão, a equipe desta pasta (ou de uma pasta acima ou abaixo dela) que não está parada e tem
   a líder fechada ou um membro parado. Havendo várias, o rein pergunta qual, ou, fora de um terminal
   interativo, lista-as para o `--run`. Não havendo nenhuma, ele diz `Nada para retomar aqui.` ou, com
   equipes paradas, que você as parou e como trazer uma de volta.

Uma equipe parada com `rein team stop` só é retomada quando você a nomeia com `<run>` ou `--run`, e
retomá-la a marca como em execução de novo. O `rein team stop` termina com esse comando, e o `rein team list` mostra até
cinco equipes paradas da pasta, em **Equipes desta pasta que foram paradas**, com o comando que traz uma de volta.
Fora isso, uma equipe parada não aceita nenhuma sessão nova: o `rein team add` e o `rein team refresh` dizem que a equipe está parada e dão o comando `rein team resume <run>`, e um `resume` interrompido por um `stop` não inicia mais nenhum membro. Um `rein team add` que falha deixa o registro da equipe como estava.

Num terminal interativo, o `resume` abre a líder que roda no tmux, ou inicia a líder que está fechada.
Do contrário, ele traz de volta os membros parados, diz de cada um se
continua a conversa, começa uma nova ou já estava rodando, e deixa a líder em paz:

- Se a líder está aberta em outro terminal, o `resume` avisa.
- Uma líder que roda no tmux nunca é iniciada duas vezes. Fora de um terminal, o `resume` imprime `rein team attach` (com `lead --run <run>` onde o comando curto não significaria esta equipe).
- Fora de um terminal (por exemplo, no Bash de um membro), ele diz que a líder não está aberta e imprime
  `rein team resume <run>`.

Os dois casos terminam com o código 0. Rodar o `resume` de novo quando tudo está ativo não muda nada.

O rein mostra onde dá para retomar: o `rein team status` dá o `rein team resume <run>` quando algo está parado,
o `rein team list` marca as equipes em execução cuja líder está fechada e lista as equipes sem nada
ativo (depois de uma reinicialização, por exemplo) em **Equipes desta pasta que caíram e podem ser retomadas**, e o [menu de equipe](teams.md#o-menu-da-equipe) (`rein team`, ou
**Equipe** no `rein`) oferece **Retomar uma equipe**, depois de **Voltar para a equipe X** quando há uma rodando. O tmux e uma pasta confiável são necessários só quando um membro
precisa iniciar.

## Nomear uma run pela equipe

Uma run se chama `<pasta>-<equipe>-NN` (o `rein team list` mostra), mas você pode
digitar o nome da equipe onde um `<run>` ou `--run` é aceito: `resume`, `status`, `stop`, `set`,
`refresh`, `add`, `remove`, `attach`, `sweep` e `prune`. O rein procura, nesta ordem:

1. Uma run com exatamente esse nome.
2. A equipe com esse nome, entre as runs desta pasta (ou de uma acima ou abaixo dela): `rein team resume web-shop-ui`.
3. A equipe com o número, entre as mesmas runs: `rein team stop web-shop-ui-01`.

Se o nome serve para mais de uma run (`-01` e `-02`), ou só para runs de outras pastas, o rein não escolhe nenhuma: ele
lista as runs, cada uma com o comando que a nomeia por inteiro. Um nome curto nunca pega a run de outra
pasta. Sem nome nenhum, as regras acima continuam: a equipe da sessão em que você roda o comando, senão a que
roda nesta pasta.

Se nada serve, o rein diz `Nenhuma run de equipe "<nome>". Veja rein team list.`, depois `Você quis dizer ...?` quando o nome de uma run
contém o que você digitou e, quando uma equipe salva tem esse nome, que ela é uma equipe salva, não está rodando,
e como iniciá-la: `rein team <nome>`.

## Apagar runs antigas

Cada run mantém o registro dela na pasta de estado depois que para. O `rein team prune` apaga os registros das
runs de que você não precisa mais:

```sh
rein team prune                                # escolhe entre as runs desta pasta
rein team prune --all                          # escolhe entre as runs de todas as pastas
rein team prune imgx-review-01 rein-team-02    # apaga estas runs, de qualquer pasta
rein team prune --dry-run                      # lista o que apagaria, sem apagar nada
rein team prune imgx-review-01 --yes           # fora de um terminal (um script), o --yes é obrigatório
rein team prune imgx-review-01 --discard       # descarta também as worktrees com trabalho não integrado
```

Sem o nome de uma run, o rein lista as runs desta pasta (as de todas as pastas com `--all`), da menos recentemente
ativa para a mais recente, e você marca com Espaço as que quer apagar:

```text
◆  Teams to delete (space selects, enter confirms)
│  ◻ proj-team-01 · stopped · 9 d ago (1 member)
│  ◻ proj-team-02 · running · 1 d ago (rein team stop proj-team-02 first)
```

Em português, o título é `Equipes a apagar (espaço marca, enter confirma)` e as linhas saem como
`proj-team-01 · parada · há 9 d (1 membro)`.

Cada linha mostra a run, o estado dela (`parada`, `retomável` ou `rodando`) e o tempo desde que ela
foi iniciada, retomada ou parada pela última vez; com `--all`, a pasta vem depois da run
(`other-team-01 · ~/other · parada · há 20 d`). Depois o rein lista as equipes escolhidas e pergunta
`Apagar esta equipe?` (`Apagar estas 2 equipes?`), dizendo que nenhuma versão do rein as retoma depois, o que
fica (specs, notas da equipe, conversas, cópias de segurança e quadros de tarefas arquivados) e que uma equipe com
trabalho sem merge ou sem commit não é apagada. Uma equipe feita por um rein antigo, que o rein 0.56.0 ainda consegue retomar,
aparece marcada assim. Depois de apagar, o rein diz que as notas da equipe e as cópias de segurança ficam, e dá os dois
comandos git que as mostram e trazem um arquivo de volta.
O `--yes` pula essa pergunta. Escolher exige um terminal interativo; fora dele, nomeie as runs e adicione
`--yes`.

| Opção | O que faz |
| --- | --- |
| `<run>...` | Apaga estas runs, de qualquer pasta. Dê o nome da run (`<folder>-<team>-NN`, como o `rein team list` o mostra) ou o [nome da equipe](#nomear-uma-run-pela-equipe); um caminho ou `..` é recusado. Num terminal, pergunta antes, a menos que você passe `--yes`; fora de um, falha com `sem terminal: acrescente --yes para apagar sem perguntar`. |
| `--all` | Lista as runs de todas as pastas em vez de só as desta. |
| `--dry-run` | Imprime uma linha por run e não apaga nada, num terminal ou não: `Apagaria proj-team-01 · parada · há 9 d` (o estado é `parada` ou `retomável`), com a pasta depois da run (`· ~/proj ·`) com `--all` ou com runs nomeadas. Uma run em execução aparece como `proj-team-02 está rodando: pulada`, e uma cujas worktrees têm trabalho não integrado como `proj-team-03 tem trabalho em worktrees: pulada (developer-01); rein team prune --discard o descarta`. Nomear uma run em execução é um erro. |
| `--yes` | Apaga sem a confirmação. |
| `--discard` | Apaga o board sem arquivá-lo, e remove as worktrees da run e as branches delas mesmo quando têm trabalho não integrado. Sem ele, uma run com esse trabalho é mantida e o rein nomeia os membros (`rein: <run> mantida: as worktrees dela têm trabalho (<members>); integre o trabalho, ou rode rein team prune --discard <run>`). Uma run com uma worktree num [disco que não está montado](worktrees.md#um-disco-que-não-está-montado) também é mantida, e o `--discard` deixa os arquivos naquele disco. Uma run cujo registro foi escrito por um rein mais novo é mantida, também com `--discard`. |

O que ele apaga e o que mantém:

- **Apagado:** os arquivos do rein para a run na pasta de estado: `<run>.json`, a pasta `<run>/` (arquivos de
  sessão e o `board.md` do pm) e `<run>.lock`; para uma run cujo board está em `.rein/runs/<run>/`, essa pasta também. A run deixa de aparecer no `list`, no `status`, no menu e no hub, e não pode ser
  retomada.
- **Arquivado:** o `board.md` da run, copiado para `.rein/boards/<run>.md`, ou para a sua pasta privada do
  projeto no modo `external`. O rein imprime `Board de <run> arquivado em <path>.` Ele nunca escreve por cima de um board já arquivado: se o arquivo já existe, escreve `<run>.2.md`. Um board que ninguém mudou
  não é mantido, e o `--discard` não mantém nenhum. Quando o board não pode ser arquivado, a run é mantida e o rein diz
  por quê.
- **Mantido:** as specs e os boards arquivados do projeto, e tudo do Claude Code: as conversas (você ainda pode abrir uma com `claude
  --resume`), o `~/.claude.json` e os títulos de sessão. As definições de equipe salvas também não são tocadas.
- **Worktrees.** Antes de apagar o registro, o `prune` faz a [varredura](worktrees.md#onde-os-membros-trabalham-git-worktrees) das
  worktrees da run: as já integradas vão com as branches delas, e uma run que ainda tem trabalho é mantida (o `--discard` a descarta).
- **Uma pasta de projeto que não é encontrada mantém as suas runs**, já que o disco dela pode estar só ausente:
  `rein: <run> mantida: a pasta do projeto, <path>, não foi encontrada, …`. Quando o projeto realmente não existe mais,
  `rein team prune --discard <run>` apaga a run, com o trabalho não integrado. Uma worktree de membro que ainda está lá
  mantém a run, porque nenhum repositório confirma que ela é do rein: apague essa pasta à mão (o rein a cita, ou o membro dela quando a pasta não é uma que o rein escolhe) e rode
  o comando de novo. Quando só a pasta em que a equipe rodava sumiu e o repositório continua lá, o `prune` funciona
  como sempre.
- **Runs em execução são recusadas.** Uma run está em execução enquanto o processo do Claude Code de um membro está vivo, a
  líder dela está aberta, ou o host de um membro (veja **Hosts de sessão** em [Onde as equipes ficam guardadas](teams.md#onde-as-equipes-ficam-guardadas)) é desconhecido para este rein, mesmo que a run
  tenha sido marcada como parada. Ela fica desabilitada na lista, e nomeá-la falha com `<run> está rodando: antes, rode rein team stop <run>`. Rode antes `rein team stop <run>`; o `prune` nunca para uma sessão viva.
- **Sessões tmux mortas são fechadas.** Uma run que caiu pode deixar sessões tmux cujo programa
  terminou. Elas não bloqueiam o `prune`: a lista acrescenta `· 1 sessão encerrada`, a pergunta diz
  `O rein também fecha 1 sessão tmux cujo programa saiu.`, e o rein as fecha junto com os arquivos
  (`Equipe proj-team-01 apagada, fechando rein-proj-team-01-developer-01.`). O `--dry-run` as nomeia
  (`… · 1 sessão encerrada, fechando rein-proj-team-01-developer-01`).
- **Uma run ocupada é mantida.** Se outro rein segura a trava da run naquele momento, o rein avisa
  `rein: <run> está ocupada (outro rein está com a trava); tente de novo` e segue com as outras.
