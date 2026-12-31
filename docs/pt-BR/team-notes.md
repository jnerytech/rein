# Notas da equipe

[← rein](README.md) · [English](../en/team-notes.md)

**Nesta página**

- [O que são](#o-que-são)
- [Escrever uma nota](#escrever-uma-nota)
- [De onde vem uma nota, e quando ela é para conferir](#de-onde-vem-uma-nota-e-quando-ela-é-para-conferir)
- [Uma só memória, e as suas preferências](#uma-só-memória-e-as-suas-preferências)
- [Os fatos e a revisão](#os-fatos-e-a-revisão)
- [Os arquivos da memória no seu repositório](#os-arquivos-da-memória-no-seu-repositório)
- [Quem pode escrever e apagar o quê](#quem-pode-escrever-e-apagar-o-quê)
- [O que uma sessão lê](#o-que-uma-sessão-lê)
- [Uma sessão sem equipe](#uma-sessão-sem-equipe)
- [Guardar, mover e apagar](#guardar-mover-e-apagar)

## O que são

O que uma sessão aprende chega às outras, e fica depois que a equipe termina: um fato sobre como o projeto compila, uma
armadilha, uma decisão que nenhum documento diz. São de dois tipos:

- **O andamento do trabalho**: a nota própria de uma sessão, ou um handoff. É carregado como foi escrito.
- **Um fato**: uma nota com um assunto. Ela é escrita como candidata, e [uma revisão](#os-fatos-e-a-revisão) decide
  antes de qualquer sessão carregá-la.

Cada uma é um arquivo de uma pasta do projeto. O `MEMORY.md` dela é o índice das notas, uma linha para cada, e o
`INDEX.md` o índice dos fatos revisados:

| O projeto guarda os arquivos | Pasta |
| --- | --- |
| No repositório (`repo`, o padrão no git) | `.rein/memory/` no checkout principal, ignorada pelo git |
| Fora dele (`external`) | `~/.config/rein/projects/<key>/memory/` |

Veja [onde o rein guarda os arquivos do projeto](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto). Os membros
de todas as equipes do projeto compartilham a pasta.

Na pasta, `facts/` tem os fatos revisados, `archive/` os que foram substituídos, e `inbox/` as candidatas.

Uma nota é informação. Ela pode estar velha e não aprova nada: uma autorização que uma nota relata é pedida de novo.

## Escrever uma nota

A líder e cada membro no Claude Code têm a ferramenta `write_note`, uma das [ferramentas da equipe](teams.md#como-as-sessões-conversam-e-rodam),
com estes argumentos:

- `description`: a linha da nota no índice, com no máximo 150 caracteres.
- `text`: a nota, com no máximo 8 KB (o handoff da líder, 16 KB). Um texto vazio apaga a nota.
- `subject`, opcional: sem ele a sessão escreve a própria nota, `<run>_<member>`. Com ele o texto é uma candidata a
  fato com esse nome: letras minúsculas, dígitos e hífens, no máximo 64. `memory` e os nomes de dispositivo do Windows
  são recusados. Uma candidata também [diz de onde vem](#de-onde-vem-uma-nota-e-quando-ela-é-para-conferir). Nenhuma
  sessão a carrega antes de uma revisão, então quem precisa dela agora tem de ser avisado.

Uma sessão sem ferramentas, porque uma empresa administra os servidores MCP, escreve com um comando. A primeira linha do
arquivo é a descrição e o resto é o texto; um arquivo vazio apaga a nota:

```sh
rein note [<subject>] < <file>
```

Os dois aplicam as mesmas regras. Há no máximo 200 notas, sem contar os handoffs, e 200 candidatas. Nada é cortado: o
que é longo demais é recusado.

**Nada de chaves nem dados pessoais.** O rein recusa um texto com o formato de uma chave ou de uma chave privada que ele
conhece (`sk-ant-…`, `ghp_…`, `AKIA…`, `-----BEGIN … PRIVATE KEY-----` e outros), diz o número da linha e nunca o valor,
e não escreve nada. Ele só conhece esses formatos, então a regra continua sendo sua e das sessões.

Um membro em outro programa que não o Claude Code ainda não lê nem escreve notas: ele diz à líder o que diria.

## De onde vem uma nota, e quando ela é para conferir

A nota de um assunto dura mais que a sessão que a escreveu, por isso ela diz quanto se pode confiar nela. A `write_note`
e o `rein note` recebem, com um `subject`:

| Argumento | O que é |
| --- | --- |
| `source` | Obrigatório. De onde quem escreve sabe aquilo, uma linha com no máximo 100 caracteres. O rein carimba o autor e a data; a origem é só o que o autor afirma. |
| `type` | `decision`, `learning` (o padrão), `reference` ou `preference` (uma regra sua, em uma linha, que só a líder ou uma sessão sem equipe propõe). |
| `paths` | No máximo 10 arquivos ou pastas a partir da raiz do repositório, separados por vírgulas. São nomes, nunca padrões. |
| `check_file` e `check_text` | Um arquivo com commit, e um texto simples de uma linha que está nele, com no máximo 200 caracteres. |

No `rein note`, são linhas logo depois da descrição:

```text
The build needs Node 26.15 or later
source: the engines field of package.json
type: reference
paths: package.json
check_file: package.json
check_text: "node": ">=26.15"

An older Node fails at the first import.
```

Sem nenhum modelo, o rein marca uma nota como **to check** (para conferir) quando:

- o texto da conferência não está no arquivo como o último commit o tem;
- um commit feito depois que a nota foi escrita mudou um dos `paths` dela;
- ela tem mais de 90 dias (um aprendizado) ou 180 dias (uma referência). Uma decisão não tem limite de idade;
- o git não conseguiu responder: `rein could not check it` (o rein não conseguiu conferir).

O rein lê o arquivo como o git o tem no commit, nunca do disco: nem um link, nem uma mudança sem commit, nem um arquivo
cujo nome diz que ele pode guardar um segredo. Ele não busca nada num servidor: num clone parcial, a conferência de um
arquivo que não está ali não é feita. Uma conferência que passa prova que o texto está lá, não que a nota é
verdadeira. Para tirar a marca, olhe de novo e escreva a nota outra vez.

Um fato guarda a origem e o autor da sua candidata, e o que uma sessão carrega acrescenta a marca, perguntada de novo a
cada início. Uma nota de um assunto escrita antes de existirem as revisões vira candidata no próximo início, e aparece
como `source: written before reviews`. O `rein memory status` lista os fatos para conferir e por quê. Também cita os
fatos cuja conferência ou cujos caminhos ele não consegue ler, como quando a conferência aponta um arquivo que pode
guardar um segredo ou um caminho está escrito de outro jeito, e diz o que fazer com cada um.

## Uma só memória, e as suas preferências

Uma sessão com persona, e toda sessão de uma equipe, começa com a memória do próprio Claude Code desligada
(`autoMemoryEnabled: false` no `--settings` que o rein passa). O `rein --plain`, o `claude` aberto sem o rein, as suas
configurações globais e os seus colegas não mudam.

**O que o Claude Code guardou não é migrado.** Num projeto em que ele tem notas, o rein diz uma vez, numa linha, que
elas não são mais lidas nas sessões dele, e onde estão. O rein nunca muda nem apaga esses arquivos. Uma regra ou uma
permissão escrita ali deixa de valer nas sessões do rein: para mantê-la, ponha-a em instruções suas.

```bash
rein context edit all --project   # this project, for every session and member
```

O `~/.claude/CLAUDE.md` vale para todos os projetos. Uma permissão, como "publique o trabalho verificado sem perguntar",
só cabe num desses dois: a memória do rein não aprova nada.

**As suas preferências** têm um lugar próprio, `~/.config/rein/projects/<key>/preferences/`, nunca no git. A líder ou
uma sessão sem equipe propõe uma, uma regra de uma linha com no máximo 150 caracteres; diga a sua regra a ela. **Nenhuma sessão a carrega antes
de você dizer sim ao texto exato**, numa pergunta que o rein faz num terminal: no próximo início de uma sessão, ou
quando você roda:

```bash
rein memory
```

Uma sessão não pode dar esse sim, nem uma execução com `-p`: até você responder, uma linha diz quantas esperam.

Cada uma aparece sozinha, o texto exato primeiro e depois o nome, quem a propôs e a fonte. Escolha com as setas:
**Guardar**, **Descartar** ou **Decidir depois**, onde a escolha começa, então só Enter não guarda nada. Esc ou Ctrl+D
deixa essa e as demais esperando, e Ctrl+C também, e cancela o início. Um início pergunta de novo sobre as que esperam
depois de 14 dias, e `rein memory` pergunta na hora, como o [`/restart`](hub.md#restart) numa líder. As aceitas, 3.000 caracteres ao todo, vêm primeiro no prompt de toda
sessão do Claude Code com persona deste projeto a partir daí. Um membro no opencode não as recebe. O próximo início diz uma vez
quais foram guardadas, com o comando que desfaz cada uma: `rein memory undo <nome>`, digitado no seu terminal.

As ferramentas de arquivo de uma sessão são negadas nessa pasta. Um comando que ela roda num shell ainda consegue
escrever lá, como nos arquivos das suas instruções: a regra mantém a ordem, não é um muro.

## Os fatos e a revisão

### A revisão

Uma revisão lê as candidatas e diz o que cada uma é: não vale a pena guardar, um fato novo, um já conhecido, uma correção
de um fato, a substituição dele, ou algo para você julgar. Quem escreve os arquivos é o rein. Para o rein cuidar da memória agora, [o curador](#o-curador) primeiro e depois a revisão:

```bash
rein memory curate
```

É uma única chamada ao modelo Sonnet, sem ferramentas, sem configurações, sem hooks, sem skills e sem servidor MCP, com
a conta e o [perfil](profiles.md) da sessão ou do terminal que pede (`--profile <name>` ou `--no-env` escolhem outro). Um perfil que não nomeia um modelo Sonnet não tem revisão: nomeie um, ou passe `--no-env`.
Ela tem 5 minutos. O que é enviado:

- no máximo 15 candidatas;
- os fatos aceitos, os mais próximos inteiros e os outros em uma linha, menos os que têm algo pessoal;
- para cada conferência, algumas linhas em volta do texto dela no arquivo como o último commit o tem, quando não têm
  chave nem nada pessoal.

Uma candidata com o que parece uma chave, ou com um valor do próprio `.env` do projeto (lido nesta máquina, nunca
impresso), nunca é enviada; o mesmo vale para um fato aceito e para as linhas de uma conferência. Uma com algo pessoal
que o rein reconhece (uma pasta de usuário, o nome da sua conta num caminho, um e-mail, o nome da máquina, um endereço
ou host privado) fica de fora e espera por você no `rein memory`. O mesmo vale para o que ela escreve. Um valor que
**não** está no `.env` não é adivinhado: um segredo que você digita direto numa nota, sem forma de chave conhecida,
ainda pode ser enviado — e uma revisão automática envia o que pode, para a conta ou o perfil acima, sem perguntar a
você a cada vez.

### O curador

Antes da revisão, outra chamada olha no código o que está parado: as candidatas que uma revisão deixou, cada uma com o
motivo, e os fatos a conferir. Ela reescreve com uma fonte e uma conferência que vale, ou propõe descartar. Ela não decide
nada: a revisão vem logo depois e julga o que ela escreveu.

- **O que ele pode fazer:** buscar e ler os arquivos como o último commit os tem, e escrever propostas. Ele não tem
  nenhuma ferramenta do próprio Claude Code, nenhuma de rede, nem configurações, hooks, skills ou servidor MCP seus. Um
  arquivo que pode conter um segredo, um link e uma linha que parece uma chave não são mostrados a ele.
- **O que é enviado:** no máximo 15 dessas candidatas e fatos, sem as linhas com algo pessoal, uma linha de cada outro
  fato, e o código que ele olha. Vai para a mesma conta e o mesmo perfil da revisão.
- **Uma vez:** um texto que ele já recebeu não vai para ele de novo. O que ele deixa é seu.
- **Quando ele não consegue olhar:** o rein inicia o servidor do próprio curador antes de chamar o Claude, para que um
  servidor que não sobe não custe nada. As notas esperam uma próxima execução, a revisão segue, e o `rein memory status`
  diz o motivo; a linha do hub aponta para lá.
- **Limites:** 40 olhadas no código, 15 propostas, 10 minutos e US$ 1,00 no preço de tabela. No próprio projeto do rein,
  uma execução com 13 itens, com a revisão, levou 80 segundos e uns US$ 0,40; num plano do Claude, conta no seu uso.
- **A sua versão:** escreva `~/.config/rein/personas/en/memory-curator.md`, um arquivo de persona com o cabeçalho. Ele
  fica no lugar do texto do rein, com as mesmas ferramentas. Um no repositório, ou na pasta privada do projeto, não é
  usado, e o rein avisa: quem escreve ali dirigiria um modelo que lê a sua memória. As suas instruções para toda persona
  (`all.md`) não são somadas a ele.

### O que você digita numa sessão

O curador também lê o que você digitou nas sessões que o rein abriu neste projeto, com uma persona ou como lead ou
membro, para que uma correção ou uma preferência dita de passagem não se perca. Ele só começa depois que o rein avisa:
uma linha ao abrir uma sessão no seu terminal, ou no seu `rein memory curate --on` ali. O que você disse antes dessa
linha nunca é lido, nem um `claude` puro, um `claude -p` ou outro projeto.

- **O que é lido:** as suas mensagens, cada uma com o fim da resposta anterior e o começo da seguinte (1.500 e 600
  caracteres). Não entram a saída das ferramentas, as mensagens entre sessões, os prompts que o rein escreve nem o que
  você cola numa mensagem longa. Uma colagem curta não se distingue do que você digita, e é lida como sua.
- **Só com a conta que a viu:** um login do claude.ai ou um [perfil de gateway](profiles.md). Com chave de API, token,
  `apiKeyHelper` ou provedor de nuvem, o rein não distingue a conta e não lê nada.
- **O que sai antes do envio:** a mensagem inteira onde há uma chave; cada linha com algo pessoal que o rein reconhece,
  ou com um valor do seu `.env`. Um nome de pessoa escrito por extenso não é reconhecido.
- **Quanto:** 60.000 caracteres por execução, das mais novas para as mais antigas.
- **O que sai daí** sempre espera por você, fato ou preferência, mesmo quando o código confirma. A tela mostra as suas
  palavras e a data delas. Onde o git versiona a memória, um sim a um fato o coloca onde outros veem, e a tela diz isso.
- **O que o rein guarda:** a conta e a pasta de cada sessão, e as palavras que citou, por 90 dias, na pasta privada
  dele. Nunca a conversa.

Para manter o curador sem as suas conversas, ou desligá-lo, escolha **Curador da memória** nas **Configurações do
projeto**, no menu do `rein`. Isso, ou o `rein memory curate --off` no seu terminal, apaga o que o rein guardou delas.
Um `--off` dentro de uma sessão só para o curador. O `rein memory status` diz se as conversas são lidas e o que ficou de
fora.

### Quando ela roda sozinha

Uma revisão começa em segundo plano quando há 10 candidatas, ou uma com mais de 14 dias; as que uma revisão deixou para
você não contam mais. Ela também começa quando algo espera pelo curador, ou quando o que você digitou desde a última
execução passa de 3.000 caracteres. O rein olha quando uma sessão
com persona ou uma equipe começa ou é retomada, e quando uma sessão de equipe escreve uma candidata. Ela roda no máximo
uma vez por dia num projeto, contando uma tentativa que falhou, nunca duas ao mesmo tempo, e não roda com `-p` ou
`--print-cmd`, em CI, nem para uma equipe cujo [limite de cota](limits.md#o-limite-de-cota) já avisa ou foi atingido. O primeiro início de um projeto no seu terminal diz uma vez que o rein faz isso, e como desligar. Nada espera por ela, e o próximo início
diz o que ela fez, quanto custou no preço de tabela e como desfazer.

**Ela só começa sozinha num plano do Claude com preço fixo** (Pro, Max ou Team). Com uma chave de API, um gateway, um
provedor de nuvem, um login do Claude Console ou do Claude Enterprise, ou um que o rein não distingue, ela pode ser cobrada
por uso. Aí um início diz, no máximo a cada 14 dias, quantas notas esperam, e você roda `rein memory curate`. O
`rein memory curate --on`, digitado no seu terminal, deixa ela começar sozinha ali também. Uma execução custa no máximo
US$ 1,00 no preço de tabela para o curador, e uns centavos a mais para a revisão.

Sozinha, ela só acrescenta um fato, descarta uma candidata ou marca uma como já conhecida. Ela substitui um fato só
quando a conferência dele não acha mais o texto, a do novo acha, e não foi você que guardou o antigo. Qualquer outra
mudança num fato espera por você, e tirar um fato também. Uma execução que você inicia segue as mesmas regras: só não
precisa de gatilho nem de dia. De dentro de uma sessão ela pode ser iniciada no máximo três vezes por dia; ali o [`/curate`](hub.md#a-memória-e-o-curate) a
inicia, e uma linha do hub diz em que ponto ela está. O `rein memory status` soma o que as execuções custaram, por mês.

Uma execução que não muda nada diz o que leu: notas, fatos e, onde as conversas são lidas, mensagens suas. Diz também
quantos fatos o projeto tem e onde, ou onde o primeiro vai aparecer.

**Ninguém confere o que ela acrescenta a partir do código:** uma candidata falsa pode virar um fato sem nenhuma pessoa no meio. O revisor não
tem ferramentas, um fato não aprova nada, e cada revisão pode ser desfeita. Para desligar ou religar:

```bash
rein memory curate --off                 # this project
rein memory curate --off --all-projects
rein memory curate --on
```

### O que uma revisão deixa para você

Uma revisão deixa uma candidata para você quando não consegue ou não pode decidir: algo pessoal, uma mudança ou
substituição de um fato que o rein não pode fazer sozinho, um membro em outro programa, um motivo dela. O `rein memory` no
seu terminal, ou o [`/restart`](hub.md#restart) numa líder, mostra cada uma, depois das preferências, e pergunta:

| Resposta | O que acontece |
| --- | --- |
| **Guardar** | O rein grava exatamente o arquivo que mostrou; as próximas sessões o leem. Ele não dá permissão. |
| **Descartar** | Nenhuma sessão o carrega. A candidata fica 90 dias em `inbox/done/`, dentro da pasta da memória. |
| **Decidir depois** | Ela espera. A escolha começa aqui, então só Enter não guarda nada. |

Toda linha que vem de um arquivo ou do modelo começa com `> `, ou `>! ` quando tem algo pessoal; nenhuma linha do
próprio rein começa assim. Um texto alto demais para o terminal é impresso acima da pergunta. O que se guarda é o texto
sem os caracteres que não aparecem, e o rein diz quantos tirou. Uma candidata com o que parece uma chave não mostra
nada do arquivo: **Apagar** remove o arquivo na hora. Uma candidata longa demais para ser um fato só pode ser
descartada ou deixada.

Esc e Ctrl+D deixam o resto para depois, e Ctrl+C também, e encerra o comando; o que você já tinha respondido é
gravado. Tudo o que uma execução guarda é uma única entrada do `rein memory undo`. O que você guardou ou descartou não
volta a esta lista, nem depois de desfazer. Se um arquivo mudou enquanto a pergunta dele estava aberta, ou uma revisão
está rodando, aquela resposta não é aplicada e o rein avisa.

O curador também pode dizer que um fato que você carrega hoje não vale mais. Depois dessas candidatas, o `rein memory`
mostra cada um com o motivo e pergunta se ele fica. **Guardar** o deixa como está, e nenhuma revisão o muda sozinha dali em
diante. **Tirar** move o arquivo dele para `archive/`, e o `rein memory undo` o traz de volta. Até você responder, ele
continua carregando.

Um início nunca pergunta sobre essas. Ele diz quantas esperam, junto da mensagem de uma revisão e depois no máximo a
cada 14 dias, e uma vez depois que você guardou alguma, com o comando que desfaz. Um **Guardar** num fato que já carrega
não muda arquivo nenhum, então não há o que desfazer: esse início cita o fato, e apagar o arquivo dele o tira. O rein
não dá a nenhuma sessão, opção ou ferramenta um jeito de responder, e recusa dentro de uma sessão que ele reconhece. Uma sessão com um shell ainda
poderia abrir um terminal e responder, ou escrever os arquivos ela mesma: isso mantém a ordem, não é um muro.

### Quais fatos carregam

**Um fato só carrega nesta máquina depois que o rein o escreveu aqui ou que você disse sim a ele.** Um que veio com o
git, foi escrito à mão ou mudou desde então espera. No início de uma sessão com persona ou de uma equipe (no terminal da
líder, antes de os membros abrirem), e com `rein memory`, o rein lista os que esperam, cada um com a origem e o resumo,
e pergunta uma vez. Escolha com as setas:

| Resposta | O que acontece |
| --- | --- |
| **Carregar** | Eles carregam. |
| **Carregar, e daqui em diante só me avisar do que mudou** | Eles carregam, e daí em diante um fato novo ou mudado deste projeto também; uma linha no início diz o nome. |
| **Não carregar** | Nenhum início pergunta de novo sobre aquele texto; o `rein memory` pergunta. |
| **Decidir depois** | Eles esperam: um início pergunta de novo depois de 14 dias. A escolha começa aqui; Esc e Ctrl+D a tomam, e Ctrl+C também cancela o início. |

Com o "só me avisar" ligado, o que você recusou ou deixou esperando continua sem carregar. Para voltar a ser
perguntado, rode `rein memory` no seu terminal e escolha **Sim, pergunte** na pergunta dele; o que já carregou continua
aceito. Um sim vale para o arquivo inteiro do fato como estava quando a pergunta o mostrou. Um fato com o que parece
uma chave nunca carrega. Para deixar de carregar um que você aceitou, apague o arquivo dele.

De dentro de uma sessão o rein não recebe sim para um fato que espera; o [`rein memory curate`](#os-fatos-e-a-revisão)
rodado ali ainda acrescenta fatos, como faz sozinho. Com `-p`, ou sem terminal para perguntar, só carrega o que o "só me
avisar" cobre. Para o que espera, uma linha diz quantos fatos são.

### Comandos

| Comando | O que faz |
| --- | --- |
| `rein memory` | Pergunta sobre as preferências, o que uma revisão deixou para você e os fatos que esperam. Sem preferência esperando, diz quantos fatos o projeto tem e onde, e quantas preferências esta máquina guarda |
| `rein memory status` | Lista os fatos para conferir, as candidatas, o que não carrega e o que as revisões fizeram |
| `rein memory curate` | Cuida da memória agora: o curador, depois a revisão |
| `rein memory curate --off` ou `--on` | Se isso também roda sozinho; `--all-projects` para todos os projetos. Só você liga, fora de qualquer sessão. O seu `--off` apaga o que foi guardado das suas conversas |
| `rein memory undo [<review>]` | Desfaz uma revisão, a última quando nenhuma é citada. Com o nome de uma preferência que você guardou, desfaz o seu sim: ela espera de novo, e a que ela substituiu carrega |

O rein guarda o que cada uma das 10 últimas revisões mudou, fora do repositório. O undo devolve só os arquivos que
continuam como a revisão os deixou; as candidatas que ela tratou não voltam para a inbox.

### Os fatos e o git

Onde o projeto [deixa o git ver o `.rein/`](project-files.md#compartilhando-o-rein-pelo-git), o git vê `facts/`,
`archive/`, `INDEX.md`, `.gitattributes` e `.gitignore` da pasta de memória; as notas e as candidatas ficam na sua
máquina. O rein escreve esses arquivos e nunca faz commit nem push deles. Leia antes do commit, e revise o
`.rein/memory/` nos pull requests: quem pode fazer push ali pode pôr texto na frente de toda sessão que o aceitar. O
`INDEX.md` lista os fatos para quem não tem o rein, aceitos aqui ou não. Com os arquivos do rein fora do repositório, o
git não vê nada disso.

## Os arquivos da memória no seu repositório

Na primeira vez que uma sessão com persona, ou uma equipe, começa ou é retomada num repositório git em que a `.rein/`
fica escondida do git, o rein escreve ali alguns arquivos da memória dele. Onde o git os veria, ele não escreve nenhum
até você rodar `rein memory install`. Ele não pergunta nada, mesmo onde ninguém pode responder, e avisa, com o
comando que desfaz. Faz isso uma vez para cada projeto numa máquina. O rein só escreve arquivos: nunca os põe no stage,
nem faz commit ou push.

O script e a entrada dele servem para o `claude` aberto sem o rein: as sessões do próprio rein carregam os fatos
sozinhas. As duas skills acrescentam os comandos `/remember` e `/memory-curate`, também nas sessões do rein. Onde o rein
não gravou nenhuma skill, como onde o git a veria, esses comandos não existem até você rodar `rein memory install`.

Sem texto depois dele, o `/remember` mostra no máximo três coisas da conversa que vale a pena guardar e pergunta quais
registrar; uma cópia que um rein antigo instalou passa a fazer isso depois que você roda `rein memory install`.

| | `.rein/` escondida do git (o padrão) | `.rein/` vista pelo git |
| --- | --- | --- |
| Duas skills, `remember` e `memory-curate` | `.claude/skills/` | `.claude/skills/` |
| Um pequeno script que carrega os fatos no início | pasta privada do rein | `.claude/hooks/rein-memory.mjs` |
| A entrada `SessionStart` dele | `.claude/settings.local.json` | `.claude/settings.json` |
| O que o `git status` mostra | Nada: o rein põe os arquivos dele em `.git/info/exclude` | Os arquivos, para você fazer o commit |

Ou seja, nada do rein entra na `.claude/` para os outros a menos que você tenha mostrado a `.rein/` com
[`rein project store --no-gitignore`](project-files.md#compartilhando-o-rein-pelo-git) e depois rodado
`rein memory install`. Rode-o também depois de mudar essa escolha, para levar os arquivos ao lugar certo.

Com o rein instalado, o script pede ao rein os fatos que você aceitou nesta máquina. Sem o rein, ele imprime o índice
dos fatos que está no commit, como informação. Numa sessão que o rein abriu ele não imprime nada. Ele precisa do Node:
numa máquina sem Node, não faz nada e não diz nada.

O script encontra o rein instalado com npm, asdf, mise, Volta ou pnpm. Quando há um `rein` no seu `PATH` e o pacote dele
não é encontrado, uma linha na sessão avisa que os fatos não foram carregados.

**Uma versão nova do script:** na pasta privada do rein, o início de uma sessão com persona ou de uma equipe troca um
script mais antigo que o rein escreveu, e deixa como está um que alguém mudou. Depois de
`rein memory uninstall --all-projects`, não troca nenhum. Um script que o git vê nunca é trocado sozinho: `rein memory` e
`rein memory status` avisam quando ele é antigo, e `rein memory install` grava o novo para você fazer o commit.

**Uma versão nova das skills:** quem grava é o `rein memory install`. Sozinho, o rein só escreve por cima de uma cópia
antiga no primeiro início numa máquina, e só onde o git não acompanha o arquivo. Um início no seu terminal diz, uma vez
por versão do rein, que há cópias antigas no repositório, e o `rein memory` e o `rein memory status` dizem quais. Uma
skill que alguém editou é dita como editada e fica como está.

Um início nunca muda um arquivo que o git acompanha, como uma skill que alguém pôs num commit. O `rein memory install`
o grava e diz à parte quais são, para você fazer o commit: eles aparecem no `git status` mesmo com a `.rein/` escondida.

**Numa subpasta** do projeto, um `claude` aberto sem o rein não carrega o índice: ali o Claude Code não lê as
configurações da raiz do projeto. Abra-o na raiz do projeto.

**O script é conferido a cada início.** Quando `.claude/hooks/rein-memory.mjs` não é uma versão que o rein escreveu,
como depois de um pull que o mudou, o rein diz o nome dele antes de abrir uma sessão com persona ou uma equipe, e
pergunta no seu terminal se deve continuar. `s` continua, e o rein não pergunta de novo sobre aquele texto nesta máquina;
qualquer outra resposta não inicia nada. Onde ninguém pode responder, uma linha avisa e a sessão abre. Uma versão nova
do próprio rein não pergunta nada. Quem pode fazer push no repositório pode mudar o script, como qualquer hook de um
projeto, então revise `.claude/` e `.rein/memory/` nos pull requests, com `CODEOWNERS`, por exemplo.

**O que é seu fica.** O rein só escreve um arquivo que não existe, ou que é uma versão que o próprio rein escreveu. Um
arquivo seu com o mesmo nome, um link, um `settings.local.json` rastreado pelo git ou um arquivo de configurações que
não é um JSON válido fica como está, e uma linha diz qual é. Num arquivo de configurações o rein acrescenta a entrada
dele e mantém as suas configurações e os seus hooks. Se a instalação falhar, uma linha avisa e o início continua.

**Nada é instalado** por `rein --plain`, `-p`, `--print-cmd`, uma sessão guiada que escreve contexto ou personas, uma
execução em CI, uma pasta sem git, um projeto que
[guarda os arquivos do rein fora do repositório](project-files.md#escolhendo-o-modo), ou onde a `.claude/` é a sua
própria: a sua pasta pessoal sob git, ou a sua pasta do Claude Code.

```sh
rein memory uninstall                  # tira os arquivos deste projeto, e os mantém fora
rein memory install                    # escreve os arquivos de novo
rein memory uninstall --all-projects   # não instala sozinho em nenhum repositório; os que já têm os arquivos os mantêm
rein memory install --all-projects     # volta a instalar sozinho
```

Os fatos continuam no disco depois do `uninstall`. Quando o git rastreia algum, ele mostra o comando `git rm --cached`
e não o executa. O rein não traz de volta o que sumiu: arquivos apagados à mão, pelo `git clean` ou num branch que não
os tem continuam apagados, e num clone novo o rein não instala nada se alguém removeu o script dele num commit.

## Quem pode escrever e apagar o quê

| Nota | Escreve | Apaga |
| --- | --- | --- |
| A própria de uma sessão (`<run>_<member>`) | Essa sessão | Essa sessão, e a líder da run dela |
| Um handoff (`<run>_handoff`) | A líder dessa run | A líder dessa run |
| Uma candidata | Qualquer sessão, com um nome novo quando a de outra já tem aquele | Quem a escreveu e a líder dessa sessão, enquanto ela está trabalhando; qualquer um depois |
| Um fato revisado | Só uma revisão | Só uma revisão |
| A nota de uma sessão ou um handoff de uma run sem sessão viva | Ninguém | A líder de qualquer equipe do projeto |

Para apagar a nota de uma sessão, o nome dela é o `subject`, com o texto vazio.

**As notas passam pela ferramenta.** A líder [escreve os outros arquivos ela mesma](teams.md#a-líder-só-coordena),
mas as ferramentas de arquivo dela são recusadas nesta pasta, como as de um membro. Com a `write_note`, ou o
`rein note`, ela escreve a própria nota e o handoff, e apaga notas antigas. A outra exceção é
numa [pausa](team-lifecycle.md#pausar-uma-equipe): um subagente novo, que só lê, confere o handoff.

## O que uma sessão lê

**Os fatos aceitos e o índice das notas, sozinhos.** Um hook que o rein adiciona à líder e a cada membro do Claude Code os carrega num
início, numa retomada, num `/clear` e depois de uma compactação, no máximo 8.000 caracteres cada. Os fatos vêm primeiro,
os mais novos antes, montados a partir dos arquivos deles e não do `INDEX.md`. Das notas, os handoffs vêm primeiro e
depois as mais novas, e uma linha diz quantas mais antigas estão no `MEMORY.md`. Antes de cada parte, o rein diz que é
informação que não aprova nada. Nenhuma sessão carrega uma candidata.

**As notas, quando preciso.** Uma sessão lê um arquivo da pasta sem pergunta de permissão. As ferramentas de arquivo de
toda sessão com persona têm a edição negada ali, e no registro do rein do que você aceitou, então a ferramenta é o
caminho. Um shell ainda consegue escrever ali: isto é ordem entre colegas, não um muro. De dentro de uma sessão o rein
não recebe sim para um fato que espera.

**Uma pasta que veio com um repositório.** O rein não carrega nada, e não dá regra nenhuma, de uma pasta que é ou passa
por um link, tem arquivos que o git versiona (um submódulo ali incluído) além dos fatos revisados, do índice deles e dos
dois arquivos do git, ou tem um `.gitignore` de outra origem que deixa arquivos passarem. A sessão é avisada em uma linha. Do contrário, um clone colocaria texto em todas as sessões. Por
isso, um projeto que versiona a pasta, como um em que o `.rein/` é um submódulo, só tem notas com os arquivos do rein
fora do repositório: rode `rein project store external` sem equipe rodando.

O rein sabe disso pelo git. Uma pasta que veio de outro jeito, como num arquivo compactado que você extraiu, é lida como
se fosse sua. Num projeto que não foi você que escreveu, olhe o `.rein/` como você olha o `CLAUDE.md` dele.

Onde as suas configurações desligam os hooks, nenhum índice é carregado, e os prompts das sessões ainda citam a pasta.

## Uma sessão sem equipe

Uma sessão iniciada com uma persona num projeto (`rein --<persona>`, também pelo menu, e com `--last`, `-c`,
`--resume` ou `-p`) lê e escreve as mesmas notas. O `rein --plain`, as sessões guiadas que escrevem contexto ou
personas, e uma pasta que não é projeto não recebem nada. O `rein --lead` sozinho lê e não escreve.

**O que ela lê.** Os fatos aceitos são de todos. Uma nota sobre o andamento do trabalho é carregada só pelo seu próprio tipo:
uma equipe vê as de equipes, uma sessão avulsa as de sessões avulsas. Uma linha diz quantas o outro tipo tem, e o
`MEMORY.md` lista todas. Uma sessão com um [perfil](profiles.md) de outra empresa envia a essa empresa o que carrega,
como faz com o código.

**O que ela escreve.** Ela não tem ferramenta: usa o `rein note`, e no modo `default` o Claude Code pergunta antes. Ela
escreve uma candidata quando achou algo que outros vão precisar, e a própria nota quando você pede ou numa
[pausa](hub.md#pause). Com `-p` ninguém pode responder, então ela só escreve quando as suas configurações já permitem o
comando.

**A nota dela** é `solo_<name>`, pelo nome da sessão, como `solo_shop-architect-03`: continua sendo a mesma nota depois
de `/clear`, `--last` e `--resume`. Uma sessão numa subpasta ganha 4 caracteres a mais, para que duas pastas com o
mesmo final não dividam a nota. Uma sessão cujo nome o Claude Code inventou usa o começo do id. Uma sessão nova pula um
número que já tem nota.

**Quem pode mudar o quê.** Enquanto uma sessão avulsa está aberta, só ela escreve a sua nota e as suas candidatas. Ela
nunca muda a nota de uma equipe. Depois de fechada, outra sessão avulsa ou a líder de uma equipe podem apagar a nota
dela, e perguntam a você antes. Um `claude` que a sessão abre a partir de um comando Bash não escreve nota: o
`rein note` recusa.
Uma sessão que termina o trabalho de uma nota pausada a reescreve, quando é a dela, ou a apaga depois de perguntar a
você, para que ninguém comece aquele trabalho de novo.

## Guardar, mover e apagar

O rein não apaga nenhuma nota de sessão por conta própria: o `rein team prune` as deixa, e o fim de uma equipe também. A
líder apaga o que está velho, e você pode editar ou apagar os arquivos. Uma candidata que uma revisão tratou vai para
`inbox/done/` e é apagada depois de 90 dias.

O `rein project store` [move as notas](project-files.md#escolhendo-o-modo) junto com os outros arquivos e escreve o
índice de novo. Enquanto roda a equipe de quem chamou, elas ficam. Uma equipe lê e escreve a pasta com que começou
enquanto essa pasta tem notas, e a pasta do projeto quando ela não tem mais nenhuma.

O `git clean -x` apaga a pasta de um projeto que a guarda no `.rein/`: veja [antes do `git clean`](project-files.md#antes-do-git-clean).
