# Acompanhando a equipe: o hub do rein

[← rein](README.md) · [English](../en/hub.md)

A sessão da líder mostra o **hub do rein** acima do prompt: uma tabela com uma linha por sessão
(a líder e todo membro que ainda está na equipe). Ela não tem moldura e fica no lugar enquanto a conversa
rola acima. Digite `/team` na líder para trocar a tabela por um resumo de uma linha, e de novo para trazê-la de volta.
Um comando seu com o nome de um dos do hub (`/team`, `/hub`, `/pause`, `/leave`, `/restart`, `/curate`) continua sendo seu: o do rein passa a
ter `rein-` antes do nome, como `/rein-team`, e o hub diz isso quando a sessão começa.

![A tela da líder enquanto o developer-01 trabalha: a tabela do hub acima do prompt, com o estado, o contexto, o modelo e o custo de cada sessão](../images/team-working.pt-BR.svg)

A linha de cima da tabela mostra a equipe e a run, os membros ativos (do limite, numa equipe dinâmica), quantas
sessões estão ativas, quantos membros foram removidos (`N removidos`; um membro removido não tem linha, mas
o que ele gastou continua no total), o custo total estimado da equipe e os limites de uso da sua conta: as janelas de 5 horas e
de 7 dias, a porcentagem usada e, entre parênteses, o tempo até cada uma renovar. Os limites vêm do Claude
Code e pertencem à sua conta, então cobrem todas as suas sessões, não só esta equipe. Quando a linha
não cabe na largura do terminal, ela continua abaixo: os limites de uso passam primeiro para uma segunda linha.

Uma equipe com limite de cota (veja [o limite de cota](limits.md#o-limite-de-cota)) tem mais um grupo nessa linha: `equipe 5h 44/80% · 7d 37/60%`,
a parte de cada janela usada pela equipe e o seu limite, em amarelo ou vermelho quando a equipe está no nível de aviso, de ponto de salvamento ou de parada. Uma equipe no nível de parada acrescenta
`nível de parada · renova em 1h05m`. Uma equipe que continua retida depois dessa renovação diz isso, com a condição que falhou: `janela renovada, não retomada: retomada manual`,
ou `janela renovada, ainda não retomada` enquanto nenhuma foi registrada. Um [limite em dólares](limits.md#um-limite-em-dólares) acrescenta o que a
equipe gastou e o valor, `$4.10/$20` (`$4.10+/$20` quando o rein sabe que falta parte do gasto); uma parada por dólares não tem hora a esperar. O hub só mostra o que o rein registrou; ele não decide nada.

Depois vêm as colunas. A linha da líder vem primeiro; as outras seguem pelo estado (ocupado, iniciando, esperando, erro e
travado, ocioso, saiu, parado), então quem está trabalhando fica no alto.

| Coluna | O que mostra |
| --- | --- |
| `membro` | `líder` ou o nome do membro. Um `!` depois dele significa que o [contexto dele está desatualizado](project-context.md#contexto-do-projeto): os arquivos de contexto mudaram desde que ele iniciou. A última linha da tabela avisa. |
| `persona` | A persona do membro. |
| `branch` | A branch git do membro, quando ele trabalha na própria worktree. A coluna só aparece quando algum membro tem uma; uma branch longa perde o começo, não o fim. |
| `programa` | Onde a sessão roda como programa, `claude` ou outro, como o [opencode](opencode.md). A coluna só aparece numa equipe com um membro em outro programa. |
| `conta` | Onde a sessão roda: o [perfil de gateway](profiles.md#perfis-numa-equipe), como `nome (host)`, ou, sem perfil, `claude.ai`, `gateway <host>`, `Anthropic API key`, `Anthropic token` ou `cloud provider`. A coluna só aparece quando alguma sessão usa algo diferente do seu login do claude.ai, pelo que o registro sabe (equipes iniciadas antes de isso ser gravado não mostram nada). Uma sessão sem equipe mostra a conta ao lado do modelo, a não ser que seja o seu login do claude.ai. |
| `estado` | `ocupado`, `ocioso`, `iniciando`, `travado`, `saiu` ou `parado`; para ocupado e ocioso, há quanto tempo. `travado` é um [processo parado](teams.md#uma-sessão-travada). Um membro em outro programa também pode ficar em `erro`, ou esperando, com o motivo: `pergunta` (espera a resposta de uma pessoa), `limitado` (limite de taxa) ou `provedor`. Num pipe e no `--json`, o `rein team status` usa as palavras em inglês. |
| `ctx` | Contexto usado, como uma barra e uma porcentagem do ponto em que a sessão auto-compacta quando a coluna `compacta` mostra um valor (limitado à janela do modelo), senão da janela do modelo; para em 100%. |
| `tokens` | Contexto usado e a janela de contexto do modelo, em tokens (por exemplo `270.8k/1.0M`). |
| `compacta` | `@367k · ~Nk livre` (limite e tokens restantes antes da auto-compactação), `não`, ou `auto` (nada registrado). A linha da própria líder mostra o limite real do Claude Code, sem `~`. A de um membro leva um `~`: o Claude Code compacta abaixo da janela em que a sessão foi configurada (a líder configurada em 400k compacta em 367k); por isso o hub tira essa diferença da líder e a subtrai da janela do membro. Sem medida da líder (configurada em `auto`, ou com a auto-compactação desligada), mostra a janela como foi registrada. O `ctx` usa o mesmo valor. |
| `compactou` | Quantas vezes a sessão auto-compactou até agora (`2×`), contado a partir da transcrição dela; o `/compact` não conta. Em branco para nenhuma, e a coluna só aparece quando alguma sessão já compactou. |
| `modelo`, `effort` | O modelo e o effort da sessão. |
| `custo` | Custo estimado da sessão, a partir das contagens de tokens dela e dos preços de tabela embutidos no hub. É uma estimativa, não a sua fatura; o `*` marca um modelo para o qual o hub não tem preço. Uma sessão com [perfil](profiles.md#use-um-gateway-que-fala-a-api-da-openai) `openai` mostra `—`: o hub não conhece os preços do gateway, então esse dinheiro não entra em nenhum total. O total da linha de cima mostra `—` quando só sessões assim têm custo, e a soma seguida de `+` quando alguma ficou de fora. Uma sessão avulsa com esse perfil também mostra `—`. |
| `turnos`, `ferr.`, `saída` | Turnos, chamadas de ferramenta e tokens de saída até agora. Um turno é um turno concluído da conversa principal da sessão (o que você envia e a resposta, com as ferramentas); os turnos dos subagentes não contam. A compactação mantém a contagem; o `/clear` começa uma nova conversa, e a contagem junto. |
| `idade` | Há quanto tempo a sessão está rodando. |
| `última` | A última ferramenta que ela usou, e há quanto tempo (por exemplo `Bash há 47s`). |

As colunas com várias partes (`estado`, `tokens`, `compacta` e `última`) alinham cada parte com as linhas
de cima e de baixo. Quando o terminal está estreito, o nome da ferramenta em `última` é encurtado primeiro (`Send… há 2m`),
e o tempo dela nunca é cortado. Se isso não basta, as colunas saem nesta ordem: `idade`, `saída`, `ferr.`,
`última`, `effort`, `persona`, `branch`, `programa`, `conta`, `tokens`, `modelo`, `compactou`, `compacta`. `membro`, `estado`, `ctx`, `custo` e `turnos`
ficam sempre.

Sob a tabela, os **totais por modelo** mostram o que a equipe inteira usou: uma linha por modelo, com
`entrada`, `saída`, `cache grav.` (tokens escritos no cache) e `cache lido` (tokens lidos dele) separados, já que
as leituras de cache costumam ser a maior parte dos tokens, e o `custo` estimado (`—` para um modelo que só sessões `openai` usaram); uma linha `soma` os soma quando
há dois modelos (ela pode diferir um pouco do `total` da linha de cima, que usa o custo da líder como o Claude Code o informa). Eles contam todas as sessões da run, a líder e os membros removidos incluídos,
e os subagentes, cada resposta uma vez, sob o modelo que a produziu. Quando falta espaço para a tabela, os
totais vão depois das linhas em branco e da régua e antes de qualquer membro, e a última linha diz `totais ocultos`.
O hub encontra a transcrição de uma sessão por meio de `~/.claude/sessions/`, que o Claude Code pode limpar quando uma
sessão termina: um membro que saiu antes de o hub ser carregado, ou recarregado, pode faltar nos totais.

Um membro ocupado se destaca: o nome e o estado dele em laranja e negrito, e nada na linha dele em cinza. Um nome
amarelo por contexto desatualizado continua amarelo.

A cor só sinaliza algo: o nome e o estado de um membro ocupado; a marca de estado (amarela para um membro ocioso há mais de 5 minutos); o nome de um membro e o `!` dele
em amarelo quando o contexto dele está desatualizado; o `ctx` em
amarelo a partir de 50% e vermelho acima de 80%; a `compacta` em amarelo com menos de 10% restante; e um
limite de uso em amarelo a partir de 80% e vermelho a partir de 95%.

O resumo de uma linha mostra a equipe, os membros ativos e ocupados, os travados e os que saíram, o custo estimado,
as porcentagens de uso e o `/team`. Ele fica no lugar da tabela, nunca junto dela.

O hub começa na tabela num terminal de 80 colunas e 30 linhas ou mais, e na linha de resumo num terminal mais
estreito ou mais baixo; até você digitar `/team`, redimensionar o terminal alterna entre as duas. O `/team` abre
a tabela em qualquer tamanho. A tabela ocupa no máximo metade das linhas do terminal, então a conversa e o
prompt continuam na tela.

O `[-]` no canto superior direito é do próprio Claude Code. Um clique nele, ou `ctrl+x ctrl+a`, esconde o hub
inteiro, tabela ou linha, numa equipe ou numa sessão avulsa, e aí o `/team` e o `/hub` não mostram nada.
`ctrl+x ctrl+a` de novo, ou um clique na linha `plugin panel hidden` que fica no lugar, traz o hub de volta.

Os tempos da tabela aumentam a cada segundo; os dados são lidos de novo a cada 5 segundos. O hub só lê: ele
não muda nada na equipe. O hub fala o idioma da equipe e, numa sessão avulsa, o
da sessão: português ou inglês.

O hub é um mod do Claude Code distribuído dentro do pacote do rein (`mods/rein-hub`). O rein o carrega na líder,
com `--plugin-dir`, quando inicia ou retoma uma equipe, e numa sessão avulsa (abaixo);
os membros não o carregam. Defina `REIN_HUB=off` para iniciar uma ou outra sem ele; a equipe e a sessão funcionam do mesmo jeito.

## Sair da líder e voltar

Na sessão da líder, uma linha esmaecida abaixo do hub diz como, com a tabela aberta ou fechada, conforme onde a líder roda:

| A líder roda em | A linha |
| --- | --- |
| Uma sessão de tmux do rein | `/leave: sair, a equipe continua trabalhando · voltar: rein team attach` |
| Um painel do seu próprio tmux | `/leave: sair, a equipe continua trabalhando · voltar: tmux attach` |
| Um terminal comum | `Fechar este terminal encerra a líder · voltar: rein team resume` |

A tabela cede as linhas dela para manter esta. O hub de uma líder aberta por um rein mais antigo não tem essa linha.

O `/leave` manda o terminal que o digitou de volta para onde ele veio, também enquanto a líder responde. Ele não encerra
nada: a líder e os membros continuam trabalhando, e outro terminal na mesma líder fica. Numa sessão de tmux do rein, um
terminal que veio de outra sessão do tmux volta para ela, e qualquer outro é desconectado; num painel do seu próprio
tmux, você sai daquela sessão do tmux inteira, e as suas outras janelas continuam abertas. Ele responde como voltar e
com as teclas do tmux que desconectam. Num terminal comum ele não muda nada e diz como encerrar a líder e retomá-la.

Se você tem um comando seu chamado `/leave`, no projeto ou na sua pasta pessoal, o seu fica e o do rein é
`/rein-leave`: a linha o nomeia, e o hub diz isso quando a sessão começa. Com os dois nomes ocupados, a linha nomeia as
teclas do tmux.

## `/restart`

A líder lê o contexto do projeto, e a configuração da equipe, quando começa. Na sessão da líder, o `/restart` a abre de
novo com o que mudou, quando o turno da líder termina. O seu terminal sai da líder e pergunta o que está esperando:

- **Uma configuração que uma sessão rascunhou** com `/rein:setup` ou `rein setup save`, como o `rein team resume` mostra.
- **Preferências e fatos da memória do projeto**, uma tela para cada, como o
  [`rein memory`](team-notes.md#o-que-uma-revisão-deixa-para-você) mostra. Os fatos que vieram com o git não entram aí.
- **Arquivos de contexto e personas do projeto alterados fora de uma revisão**, cada um com a diferença. Um sim os carrega.
  Sem ele, nada reinicia.

Depois o rein fecha a líder, reinicia os membros ociosos cujo contexto mudou (e nomeia um ocupado, com o comando para
depois) e abre a líder na mesma conversa. Quando nada espera, ele pergunta se abre a líder de novo ou segue como está, e
o Enter abre de novo. O
`rein team attach` pergunta o mesmo antes de tomar o terminal, quando algo espera; da memória, só as preferências que
você não adiou nos últimos 14 dias. Um membro lê o que você guardou quando começar de novo. Outro terminal ligado à mesma líder diz
que ela foi aberta de novo, e como voltar.

Onde a líder roda num terminal comum, o `/restart` encerra a sessão e o `rein` que roda ali a abre de novo. Lá, um `/exit`
sozinho também mostra uma configuração que espera, antes de encerrar. Onde um arquivo alterado ficou sem um sim, o rein
pergunta ali se abre a líder mesmo assim, já que ela carrega esse arquivo: o Enter a deixa fechada, e a tela dá o comando
para abrir depois.

Sem nenhum rein esperando neste terminal, o `/restart` não encerra nada e diz isso. É o caso depois de um `tmux attach`
seu, ou quando você rodou o rein de dentro do tmux: saia com `/leave` e rode `rein team attach`. Se você tem um comando
seu chamado `/restart`, o seu fica e o do rein é `/rein-restart`. Uma líder aberta por um rein mais antigo não tem
`/restart`.

## A memória e o `/curate`

Enquanto o rein [cuida da memória do projeto](team-notes.md#os-fatos-e-a-revisão), uma linha abaixo dos membros, ou
abaixo da linha de uma sessão avulsa, diz em que ponto ele está, com o tempo e o que as chamadas já terminadas custaram
no preço de tabela:

- `memória   curando, 3 de 6 · 1m20s`
- `memória   revisando · 1m35s · $0.34`
- `memória   1 espera o seu sim · /restart · 2 adicionados · 1 descartado · $0.40`; numa sessão avulsa ela diz `rein memory`
- `memória   2 adicionados · 1 descartado · $0.40`, toda esmaecida, quando nada espera

O que espera por você vem primeiro e é a única parte colorida, então um terminal estreito corta os números e não isso.
Na tabela da equipe uma linha em branco separa essa linha dos membros, quando há linhas sobrando.

A última fica por dez minutos, e conta as preferências e os fatos que esperam por você, também os de execuções
anteriores. É o rein que escreve esses números num arquivo privado; nenhum modelo os escreve.

O `/curate`, na líder ou numa sessão avulsa com persona, inicia uma execução como o `rein memory curate` faria. Ele não
gasta um turno da sessão, e diz na hora quando nada espera, quando uma execução já está em curso, quando a equipe está
perto do limite de cota, ou quando as sessões já o iniciaram três vezes hoje. Só o que você digita o inicia. Ele usa a
conta da sessão, também uma cobrada por uso. Uma líder ou uma sessão aberta por um rein mais antigo não tem nenhum dos dois.

## Quando um membro espera uma resposta

Um membro pode parar em algo que só você responde: um pedido de permissão (em `auto`
[ele é recusado](usage.md#modos-de-permissão)), um diálogo do Claude Code ou uma pergunta do
[opencode](opencode.md). Depois de dois minutos esperando, o hub da líder acrescenta uma linha amarela, abaixo da linha
de cima da tabela ou acima do resumo de uma linha, e a mantém até a espera acabar:

```text
devops-01 espera uma resposta há 2m · rein team attach devops-01
```

Ela nomeia dois membros e conta os outros (`+2 outros`). A líder também recebe uma mensagem por espera, quando está
ociosa, no idioma da equipe, para avisar você; ela não responde no seu lugar. Com o
[Remote Control](usage.md#remote-control) você vê isso longe do terminal. Abra o membro com o comando da linha e
responda lá.

O rein não sabe dizer qual é a pergunta. Um membro que espera um provedor de modelo ou um limite de taxa não conta. Com
a líder fechada, ninguém é avisado, e nenhuma mensagem é enviada enquanto a [cota](limits.md#o-limite-de-cota) mantém a
equipe parada. Os dois minutos são fixos, e a linha some junto com o hub (`REIN_HUB=off`).

## Quando uma sessão roda em outro modelo

O Claude Code pode passar uma sessão para outro modelo por conta própria, por exemplo depois de uma mensagem sinalizada, e
a mantém nele até alguém digitar `/model` nessa sessão. A linha dela ganha `≠` ao lado do modelo, a linha abaixo da tabela
diz o nome, a líder é avisada uma vez, para avisar você, e o `rein team status` diz isso com o caminho de volta. Numa sessão
em que você mesmo digitou `/model`, aparece só o `≠`. O rein nunca troca o modelo. A comparação é com o modelo com que o rein
abriu a sessão: um apelido como `opus` vale pela família, então dentro da família só aparece a troca que o Claude Code
registrou. Num gateway, que dá nomes próprios aos modelos, também só aparecem as trocas registradas.

## `/pause`

Na sessão da líder, o `/pause` para a equipe num ponto de onde dá para continuar depois, e o `/pause --share` também
prepara um handoff para outra máquina. O hub só responde uma linha e entrega os passos à líder; [quem faz o trabalho
são a líder e os membros](team-lifecycle.md#pausar-uma-equipe). Digitado enquanto a líder trabalha, ele roda quando o
turno termina. Qualquer outro argumento mostra o uso e nada mais acontece: o que você digita depois dele nunca chega à
líder. Se os passos não entrarem, um aviso curto diz que a pausa não começou. Se você tem um comando seu chamado
`/pause`, no projeto ou na sua pasta pessoal, o seu continua valendo e o do rein é `/rein-pause`, com o `--share`
igual. O hub diz isso quando a sessão começa.

Numa sessão avulsa com uma persona, dentro de um projeto, o `/pause` entrega à sessão poucos passos: terminar ou
desfazer o passo atual, encerrar os processos que ela iniciou, não fazer commit e escrever
[a nota dela](team-notes.md#uma-sessão-sem-equipe). No modo `default`, o Claude Code pergunta antes de a nota ser
escrita. Os seus arquivos ficam como estão, e a resposta dela traz o comando que abre esta conversa de novo,
`rein --<persona> --resume <id>`: o `--last` pode abrir outra, por exemplo quando a sessão tem um `--name` seu. O
`/pause --share` é coisa de equipe: peça à sessão, em palavras, uma branch para continuar em outro lugar. O `rein --lead`
sozinho não escreve nota, então ali o `/pause` só diz como voltar. Uma sessão sem persona, como o `rein --plain`, ouve
que não há equipe.

## Uma sessão avulsa

Uma sessão sem equipe, iniciada com `rein` (o menu, uma persona ou `rein --last`), mostra um hub menor:
uma sessão, sem tabela. Não no modo `-p`, onde não há onde desenhar. Sessões novas e retomadas o recebem igual.

Por padrão o hub é uma linha acima do prompt, em qualquer largura, e nunca quebra:

```text
rein · opus-5-6 · medium │ ctx 83k/230k 36% · 147k livre │ $1.23 est. · 14 turnos │ 5h 44% (2h10m) · 7d 37% (3d) │ /hub
```

Ela mostra o modelo e o effort, o contexto usado contra o ponto em que a sessão auto-compacta (a porcentagem e os
tokens que faltam; contra a janela do modelo quando a auto-compactação está desligada), o custo estimado, o número
de prompts enviados e os limites de 5 horas e de 7 dias da sua conta, com o tempo até cada um renovar entre parênteses (amarelo a partir
de 80%, vermelho a partir de 95%). Com chave de API ou gateway a conta não informa limites, e a linha não mostra nenhum.

Quando a linha não cabe, ela tira peças da menos para a mais importante: o modelo e o effort, os turnos, o `/hub`,
o nome `rein`, o custo, os limites. O contexto fica. Se o Claude Code não consegue ler os números há um minuto
ou mais, uma idade discreta (`· 2m`) termina a linha.

O `/hub` troca a linha pelos detalhes, no mesmo lugar e sem moldura: uma linha por item, uma barra para o
contexto e os limites com quando renovam. O `/hub` de novo volta para a linha (o `/team` é o da líder). O effort é o que o rein
usou ao iniciar a sessão; mudá-lo com `/effort` não aparece.
