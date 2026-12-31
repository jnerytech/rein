# Uso

[← rein](README.md) · [English](../en/usage.md)

**Nesta página**

- [Comandos](#comandos)
- [Opções](#opções)
- [Modos de permissão](#modos-de-permissão)
- [Modelo e effort](#modelo-e-effort)
- [Tiers de custo](#tiers-de-custo)
- [Remote Control](#remote-control)
- [Contas e gateways](#contas-e-gateways)
- [Janela de contexto: compactação em 400K](#janela-de-contexto-compactação-em-400k)
- [Modo interativo](#modo-interativo)
- [Nomes de sessão](#nomes-de-sessão)
- [Ambiente](#ambiente)
- [Remover o rein](#remover-o-rein)
- [Avançado](#avançado)

Primeiro os comandos, depois as opções que eles compartilham.

Num terminal, o rein ajusta o que imprime à largura da janela: quebra o texto longo nos espaços, encurta caminhos longos (relativos ao projeto, ou com `~`) e corta as descrições de `rein --list` com `…`. Num pipe ou arquivo, a saída vem inteira e sem mudança.

## Comandos

```
rein                        Interactive menu: one persona session, project instructions, a new persona or a team
rein --<persona> [args...]  Start claude with that persona (yolo by default)
rein --<persona> --last     Resume this folder's latest session of that persona
rein --plain [args...]      Start claude with rein's defaults, no persona
rein team [...]             Start or manage a team of personas (see Teams)
rein persona new [...]      Have Claude write a new persona (see Personas)
rein persona copy <persona>... Have Claude write a copy of built-in personas to read (see Personas)
rein context [...]          Show, write with Claude (new) and edit your context files (see Project context)
rein project store [...]    Show or move where rein keeps this project's files (see Project files)
rein profile [...]          Keep your gateway profiles (see Gateway profiles)
rein memory [...]           Answer the preferences and facts that wait for your yes (see Team notes)
rein bring [add|remove]     Choose what of your own setup comes into this project (see Isolation)
rein secret [...]           Use the passwords of .env without reading them (see Passwords of .env)
rein note [<subject>]       Inside a session: write a note of the project (see Team notes)
rein log [on|off] [rein|claude]
                            Show the two logs, or turn them off and on (see Logs and bug reports)
rein report [--days <1-14>] [--claude]
                            Write one file for a bug report; nothing is sent (see Logs and bug reports)
rein read [--lang <lang>] [--translate|--no-translate]
                            Write one page with the project's documents, to read and hear (see Read and hear)
rein setup                  Show the setup a Claude session left here, and apply or delete it
rein setup facts|save|show  What a Claude session runs to draft your setup: nothing changes until your yes
```

## Opções

| Opção | Significado |
| --- | --- |
| `--persona <name>` | O mesmo que `--<name>` |
| `--lang <tag>`, `--pt` | Seu idioma (padrão `en`, ou `$REIN_LANG`); `--pt` = `--lang pt-BR`. Personas e prompts são em inglês; o idioma é o em que o Claude responde, o dos menus e o das cópias ([Uma cópia para ler](personas.md#uma-cópia-para-ler)). Sem ele, o Claude responde no idioma em que você escreve ([Idioma das respostas](#idioma-das-respostas)). Sem persona e sem outro argumento, qualquer uma das flags abre o [menu](#modo-interativo) nesse idioma. Uma tag que o rein não tem cai para uma com o mesmo idioma, sem diferenciar maiúsculas nem região (`pt`, `pt_BR`, `pt-PT` → `pt-BR`), e depois para `en`, com um aviso |
| `--safe` | Mantém os pedidos de permissão normais do Claude (o mesmo que `--mode default`) |
| `--with-my-setup` | Inicia uma sessão ou equipe com as suas instruções, skills, agentes, plugins e servidores MCP. Sem ela, o início é [isolado](isolation.md) |
| `--mode <mode>` | `yolo` \| `default` \| `acceptEdits` \| `auto` \| `plan` ([o que cada um faz](#modos-de-permissão)) |
| `-i`, `--interactive` | Abre o menu, mesmo com outros argumentos |
| `--list` | Lista as personas, com o modelo e o effort de cada [tier de custo](#tiers-de-custo) e onde trabalha um membro de equipe com cada uma |
| `--last` | Retoma a última sessão salva da persona nesta pasta (abre uma nova se não houver) |
| `--print-cmd` | Mostra o comando `claude` em vez de rodá-lo; pode escrever o [`.rein/.gitignore`](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto) |
| `-h`, `--help` | Mostra o básico em uma tela, como `rein help`. `rein help <command>` mostra um comando (`rein team --help` para equipes, `rein team <command> --help` para um comando delas), `rein help all` tudo. `help` seguido de palavras que não são o nome de um comando é recusado; `rein -- help me` as manda ao Claude como pedido |
| `--version` | Mostra a versão do rein; `rein version` também |

O rein sai com o código 2 quando se recusa a rodar, com uma mensagem de uma linha e sem a linha do "rein help all". Isso vale
para uma trava de equipe ocupada, uma worktree que não pode ser criada, um registro de projeto que não pode ser lido e um editor que falha.

**Os comandos impressos.** Num terminal do Windows nativo, as linhas do `--print-cmd` são para o PowerShell (Windows
PowerShell e PowerShell 7, não o `cmd.exe`); no Git Bash, e em todos os outros lugares, são para um shell Unix. Uma
linha do PowerShell que começa com `& { $PSNativeCommandArgumentPassing = 'Legacy';` tem um argumento com aspas
próprias: cole a linha inteira, para que as duas versões o entreguem do mesmo jeito. Dois argumentos seus não chegam
como você os deu: o PowerShell descarta um que seja só `--%`, e o PowerShell 7 divide um que tenha `\"` e um espaço e
não seja JSON. Um nome entre `<…>` representa um texto que o rein grava ou monta quando roda: troque-o antes de rodar a
linha.

Todo o resto é repassado ao `claude`, na mesma ordem. Há uma exceção, que protege de um erro de digitação:
uma palavra que é quase um comando, sozinha ou antes do
subcomando dele (`rein tem`, `rein tema status`), é recusada com o comando mais próximo. `rein -- tem` manda a palavra
como pedido.
O mesmo vale para uma palavra de `rein team` digitada sem `team` (`rein status`, `rein attach lead`), para
`rein menu` e para uma flag de persona com erro de digitação (`--developr`). Uma frase que só começa com uma dessas
palavras (`rein add a login page`) continua sendo o pedido. Uma dessas palavras sozinha e com erro também é recusada
(`rein staus`), quando tem quatro letras ou mais e falta uma letra no meio, há uma digitada duas vezes ou duas
trocadas de lugar; uma palavra como `lint` ou `step` não é.
Quando a linha digitada pode conter uma chave, a recusa não a escreve de novo: ela diz em palavras como mandá-la.

Um pedido dispensa aspas: `rein fix the login page`. O Claude Code recebe um só argumento como pedido, então o rein
junta as palavras em um. Ele faz isso com tudo o que vem depois de `--`, e quando só sobram palavras depois de lidas as
opções do rein, sem nada antes delas além de `-p`/`--print`, `-c`/`--continue`, `--verbose` ou
`--dangerously-skip-permissions`. Nos outros casos os argumentos vão como você os digitou, então ponha o pedido entre
aspas: depois de qualquer outra opção (`rein --model opus "why does it fail?"`), quando uma opção vem depois das
palavras, e quando a primeira palavra é um comando do Claude Code (`rein "update the docs"`; depois de `--` não precisa
de aspas, mas uma palavra de comando sozinha ainda roda o comando: `rein -- doctor`). Quando o rein consegue perceber
que palavras ficariam para trás, como depois de `--model opus`, ele avisa, mostra o comando com aspas e inicia a sessão
mesmo assim. O seu shell ainda lê a linha antes: ponha entre aspas um texto que tenha um caractere que ele lê, como `'`,
`#`, `&`, `(`, `;`, `|`, `?`, `*` ou `$`.

```sh
rein --architect -c                       # continua a última sessão como arquiteto
rein --debugger --model opus "why does the build fail?"
rein --pm -- --some-claude-flag           # o rein nunca lê o que vem depois de --
```

Por baixo dos panos, `rein --architect` roda:

```sh
claude --remote-control --dangerously-skip-permissions --append-system-prompt-file <file with the persona text> --model opus --effort medium --autocompact 400000 --name <folder>-architect-NN
```

O texto da persona, com o [contexto do projeto](project-context.md#contexto-do-projeto), vai num arquivo, porque uma
linha de comando do Windows comporta só 32.767 caracteres. O rein o escreve em `~/.local/state/rein/prompts/`
(`$XDG_STATE_HOME`), legível só por você, e o apaga quando o `claude` sai. O `--print-cmd` mostra o texto em linhas
de comentário e `<system prompt>` no lugar do arquivo. Um `--append-system-prompt` que você mesmo passar toma o
lugar do texto da persona.

O texto vai como argumento, e o limite do Windows continua valendo, em três casos: com `--bg` ou `--tmux`, em que
o `claude` inicia a sessão por conta própria depois que o rein já teria apagado o arquivo; junto com um
`--append-system-prompt-file` seu; e quando o rein não consegue gravar o arquivo, o que ele avisa.

## Modos de permissão

O rein abre as sessões em yolo, sem nenhuma checagem de permissão; só as que escrevem
[instruções do projeto ou uma persona](project-context.md#editar-e-gerenciar-os-arquivos) começam em `default`. Escolha outro modo com `--mode <mode>`, no menu de
uma sessão em **Permissões**, ou no menu de uma equipe nova em **Opções avançadas**. Uma equipe tem um só modo para
todas as sessões do Claude Code dela, a líder incluída, e fica com ele enquanto existir.

Quando o rein tem registro dela, uma sessão retomada não fica mais solta do que foi aberta. Com `--last`, `--continue`,
`--resume <id>` ou uma sessão salva escolhida em **Sessões salvas aqui** no menu, o rein usa o modo que o Claude Code
registrou na sessão: o mais restrito entre o do começo e o do fim. Numa sessão começada por um `/clear` ou um fork,
contam também as sessões de onde ela veio. Com `--continue`, o rein escolhe a conversa que o Claude escolheria e a abre
pelo id. Um modo que você diz (`--safe`, `--mode`, `--permission-mode`, `--dangerously-skip-permissions`, ou o que você
escolhe depois de **Mais opções**) vale mais. Onde o rein não sabe o modo, como quando você escolhe a sessão na lista do
próprio Claude, a sessão pede permissão antes de agir, e o rein avisa.

**Um membro no opencode não segue o modo.** Ele roda sem perguntar, qualquer que seja a sua escolha, dentro dos limites
que o rein põe nele: veja [O que o membro pode e não pode fazer](opencode.md#o-que-o-membro-pode-e-não-pode-fazer). O
rein avisa quando um membro assim entra numa equipe que não está em yolo, e de novo em todo `rein team resume`.

| Modo | O que o Claude pode fazer |
| --- | --- |
| `yolo` | Tudo, sem perguntar |
| `auto` | Um classificador, um segundo modelo, recusa o que parece arriscado; o resto roda |
| `acceptEdits` | Editar arquivos, e rodar comandos como `rm`, `mv`, `cp` e `sed` na pasta do projeto, sem perguntar; o resto ele pergunta |
| `default` | Perguntar antes de ferramentas que pedem aprovação (o mesmo que `--safe`) |
| `plan` | Ler e planejar antes do trabalho, até você aprovar; um comando que ele rode nesse meio-tempo ainda pode mudar arquivos |

**Um membro em `auto` não espera por você.** Ninguém olha o terminal dele, então o que esperaria ali a sua
aprovação é recusado na hora. O membro é orientado a avisar a líder e seguir com o resto. O rein faz isso com a configuração
`permissions.denyInsteadOfPrompting` do Claude Code, que pede a versão 2.1.319 ou mais nova; numa mais antiga ele espera.

- Você não consegue aprovar essa ação na janela do membro. A líder diz a você o que foi recusado e só faz a ação
  depois do seu sim. Ou inicie uma equipe em outro modo.
- Para deixar os membros rodarem um comando, ponha uma regra para ele em `permissions.allow`, nas suas próprias
  configurações do Claude Code.
- Com `true` nessa configuração nos seus próprios arquivos, ela vale em todos os modos e também para a líder. `false` ali
  não a desliga nos membros em `auto`: o Claude Code segue qualquer `true`.
- Em `acceptEdits`, `default` e `plan` um membro espera, até você responder no terminal dele: veja
  [Quando um membro espera uma resposta](hub.md#quando-um-membro-espera-uma-resposta).

**`auto`, se você não quer desligar todas as checagens.** Uma equipe consegue fazer trabalho comum nele sem perguntas:

```bash
rein team --members developer,reviewer --mode auto
```

- **O que vimos.** Duas equipes pequenas numa conta Claude Max, com o Claude Code 2.1.358, Opus e Sonnet, e
  sessões isoladas. Elas escreveram código e testes, instalaram um pacote do npm, apagaram uma pasta, juntaram as mudanças
  e fizeram push para um repositório na mesma máquina. Nada pediu permissão e nada foi recusado.
- **O que não vimos.** Uma recusa e o que a equipe faz depois dela, trabalho grande, membros no opencode, macOS e
  Windows, e trabalho com `--with-my-setup`, em que toda a sua configuração também vale.

Da [página do Claude Code sobre modos de permissão](https://code.claude.com/docs/en/permission-modes), não dos nossos testes:

- **Quando ele recusa.** O Claude recebe o motivo e continua. Depois de 3 recusas seguidas, ou 20 no total, a sessão
  passa a perguntar a você. Um membro não pode perguntar: ele é recusado, e depois de muitas recusas
  seguidas o Claude Code pode encerrar o turno dele.
- **O que ele não barra.** Ele confia na pasta do projeto e nos remotos do git definidos quando a sessão começou. Lê
  arquivos fora da pasta sem perguntar, e ferramentas de um conector podem rodar mesmo configuradas para pedir aprovação.
- **Quais modelos têm.** A página cita o Claude Opus 4.6 ou mais novo, o Sonnet 4.6 ou mais novo, o Haiku 5.5 e
  os modelos Fable. Uma organização pode desligar o modo. Onde uma sessão não pode usá-lo, o Claude Code a abre no modo
  normal, em que um membro é recusado no que precisa de aprovação.
- **Não é uma garantia.** A própria página diz isso: revise você mesmo o que for sensível.

**Atrás de um gateway, o `auto` pode não funcionar.** Quem faz a checagem de segurança é o servidor da Anthropic, dentro
dos próprios pedidos da sessão, então o gateway precisa deixar a checagem passar. Testamos o Claude Code 2.1.358 com um
endereço que não deixa: o primeiro comando que precisava da checagem abriu "Auto mode can't check actions in this
session", e a sessão ficou esperando uma pessoa. A líder esperaria ali; um membro é recusado.

- Com um gateway, na sua pasta do Claude Code ou num [perfil](profiles.md), o rein avisa antes de iniciar. Ele
  não tem como saber se o seu deixa a checagem passar. Para descobrir, abra uma sessão com
  `rein --plain --mode auto --profile <nome>` (para o gateway da sua pasta, tire
  o `--profile` e, se você tiver perfis, acrescente `--no-env`), peça para ela rodar os testes do projeto e digite `/status`. A checagem passa quando os testes rodaram e a linha **Auto mode server** diz
  `Enabled`. Com `Disabled`, a checagem não passa: o Claude Code usa uma alternativa própria, que só funciona até 16 de
  fevereiro de 2027.
- Com um perfil de um gateway que fala a API da OpenAI, o `auto` não tem como funcionar, e o rein não inicia.
- Para quem cuida do gateway, a página do Claude Code diz
  [o que ele precisa repassar](https://code.claude.com/docs/en/auto-mode-classifier-billing#make-the-session-eligible).
- Bedrock, Vertex e Foundry: a mesma página diz que a checagem pode ainda não ter chegado a todas as plataformas ou regiões. O rein não
  avisa sobre elas, e não as testamos.

**Mensagens entre sessões em modos diferentes.** As sessões do Claude Code de uma equipe têm o mesmo modo, então as mensagens entre
elas chegam. Uma mensagem de uma sessão em yolo para uma em `auto` fica retida: a sessão que recebe a mostra, com
**Deny** (recusar) já escolhido, e a descarta se ninguém responder em 5 minutos. Quem enviou é avisado, e a equipe
continua trabalhando. Para deixá-la entrar, abra essa sessão e escolha **Deliver** (entregar), o nome que o Claude
Code 2.1.358 mostra. Uma sessão em yolo também retém o que vem de uma que não está, segundo a
[página do Claude Code sobre essas mensagens](https://code.claude.com/docs/en/cross-session-messaging). Dentro de uma equipe
isso só acontece quando alguém muda o modo no terminal de uma sessão, para yolo ou para fora dele.

## Modelo e effort

Toda persona embutida tem um modelo e um effort padrão (veja a [tabela de personas](personas.md#personas) ou
`rein --list`), e o rein os passa como `--model` e `--effort`. Cada campo é resolvido por conta própria, e
vale o primeiro valor definido:

1. O que você escolheu: `--model`/`--effort` na linha de comando, o menu, o `--model`/`--effort` de uma equipe, o
   `model`/`effort` de um membro em um arquivo de equipe, ou `--recruit-model`/`--recruit-effort`.
2. O [frontmatter](personas.md#suas-próprias-personas) `model:`/`effort:` da persona; em uma equipe com
   [tier de custo](#tiers-de-custo), o que a persona declara para esse tier.
3. Nada: o rein não passa flag e vale o padrão do Claude Code.

```sh
rein --architect                  # --model opus --effort medium (o da persona)
rein --architect --model sonnet   # --model sonnet --effort medium
rein --developer --effort max     # --model sonnet --effort max
rein --plain                      # sem --model nem --effort
```

Os padrões valem também com `--last`, `-c` e `--resume`. Um `--model` depois de `--` não conta como
seu, então o modelo da persona também é passado.

O rein inicia toda sessão com o [advisor](https://code.claude.com/docs/en/advisor) do Claude Code desligado, e deixa de
fora um `--advisor` digitado, com uma linha que diz isso. Nem `advisorModel` nem `CLAUDE_CODE_ENABLE_DEPRECATED_ADVISOR`
o trazem de volta no rein. O próprio Claude Code desliga o advisor a partir de 05/01/2027 (20/01/2027 em algumas contas).

> **Personas de decisão rodam em opus.** As personas que decidem (lead, architect, security, reviewer, debugger,
> pm, researcher, persona-creator, game-designer) rodam em **opus** com effort medium, também em sessões avulsas, e as
> outras em sonnet com effort high. Isso pode aumentar o seu consumo.
>
> - O padrão de uma persona é passado como `--model`/`--effort`, então ele vale mais que as suas configurações
>   do Claude Code: o `model` do `settings.json` e o `ANTHROPIC_MODEL`. Se você fixou sonnet ali,
>   `rein --architect` agora roda em opus, e `rein --architect --last` também.
> - Um modelo que você escolheu com `/model` dentro de uma sessão dura até a sessão acabar. Retomá-la com
>   `--last`, `-c` ou `--resume` passa o padrão da persona de novo; o `rein team resume` de uma equipe passa
>   o valor registrado na run.
> - Para desligar isso, passe `--model`/`--effort` você mesmo, ou escreva a sua própria cópia da persona
>   na camada de usuário ou de projeto com `model: default` e `effort: default`
>   (veja [Suas próprias personas](personas.md#suas-próprias-personas)).

## Tiers de custo

Uma [equipe](teams.md#equipes) roda em um tier de custo, `low`, `medium` (o padrão) ou `high`, e cada sessão recebe o
modelo e o effort que a sua persona tem nesse tier:

| Persona | `low` | `medium` | `high` |
| --- | --- | --- | --- |
| lead, architect, debugger | sonnet · high | opus · medium | opus · high |
| reviewer, security | sonnet · high | opus · medium | opus · xhigh |
| pm, persona-creator, game-designer | sonnet · medium | opus · medium | opus · high |
| researcher | sonnet · medium | opus · medium | opus · medium |
| developer, gameplay-developer | sonnet · medium | sonnet · high | opus · high |
| devops, tester, technical-artist, 3d-artist, audio-designer | sonnet · medium | sonnet · high | opus · medium |
| tech-writer | sonnet · low | sonnet · high | sonnet · high |

```sh
rein team --members developer,reviewer --tier low   # lead e reviewer sonnet·high, developer sonnet·medium
```

Defina-o com `rein team --tier <t>`, no [menu de equipe](teams.md#o-menu-da-equipe), ou com `"tier"` em um [arquivo de equipe](teams.md#o-arquivo-da-equipe)
(`--tier` vale mais, e `--save` o guarda). Ele vale para a líder, os membros e os que forem recrutados ou adicionados depois; a run o
registra, `rein team status` o mostra, e `rein team set --tier <t>` o muda em uma [equipe em execução](teams.md#mudar-uma-equipe). Um `--model`, `--effort` ou outro valor que você escolheu continua valendo mais, campo
a campo. Qualquer coisa além dos três nomes é recusada antes de a equipe começar. Uma sessão avulsa não tem tier:
ela roda com os valores de `medium`. Uma persona sua sem [linhas de tier](personas.md#suas-próprias-personas) roda com o seu
`model:`/`effort:` em todo tier.

## Remote Control

Toda sessão interativa que o rein inicia tem o
[Remote Control](https://code.claude.com/docs/en/remote-control) ligado (`--remote-control`), então você pode acompanhá-la
e conduzi-la pelo claude.ai ou pelo app do Claude. Ela aparece ali com o nome da sessão. Em uma
[equipe](teams.md#equipes), só a líder o tem: os membros começam sem ele, para não encher essa lista de sessões.

- O Remote Control exige login no claude.ai (Pro, Max, Ultra, Team ou Enterprise; em Team e Enterprise um
  Owner o liga nas configurações de administração). Com uma chave de API, Bedrock, Vertex ou Foundry, o Claude Code inicia
  a sessão mesmo assim, com o Remote Control desligado.
- O rein o deixa de fora no modo print (`-p`) e quando você mesmo passa `--remote-control`/`--rc`.
- Deixar a flag de fora não anula o Claude Code: com **Enable Remote Control for all sessions** ligado
  em `/config`, os membros da equipe também se conectam.
- `REIN_REMOTE_CONTROL=off` o desliga.
- As sessões guiadas (`rein context new`, `rein persona new`, `rein persona copy`) nunca o têm, e o rein avisa isso no começo ([O modo é seu](project-context.md#editar-e-gerenciar-os-arquivos)).

## Contas e gateways

O rein decide para onde cada sessão manda o seu trabalho, e os arquivos do projeto não mudam isso. Uma equipe tira o
endereço e a credencial só da pasta do Claude Code dela; uma sessão avulsa os tira do seu `--settings`, da sua pasta do
Claude Code e do seu terminal. Sem gateway e sem chave, as duas usam a sua conta claude.ai. As regras, e o que faz o
rein parar, estão em [Contas e gateways](accounts.md). Para um gateway da empresa, use os [Perfis de gateway](profiles.md).

## Janela de contexto: compactação em 400K

Toda sessão que o rein inicia, em qualquer modelo, recebe uma janela de auto-compactação de 400K pela flag
[`--autocompact`](https://code.claude.com/docs/en/model-config#set-the-auto-compact-window) do Claude Code: num
modelo de 1M ela compacta a conversa perto de 367K tokens. 400K é o
[padrão do próprio Claude Code](https://code.claude.com/docs/en/model-config#default-auto-compact-thresholds)
nos modelos atuais com janela de contexto de 1M. O rein passa o valor para que a sessão que ele inicia tenha essa
janela mesmo quando as suas configurações do Claude Code guardam outra. O Claude Code limita o valor à janela do
próprio modelo, então um modelo de 200K compacta como compactaria com 200K. Uma janela menor faz as sessões longas
gastarem menos tokens. A flag exige o Claude Code v2.1.221 ou mais novo.

Um gateway, ou o servidor atrás dele, pode aceitar menos do que o Claude Code supõe: o Claude Code não detecta um
limite menor, e supõe 1M para um nome de modelo que não reconhece. Se o seu aceita menos de 400K, defina
`REIN_AUTOCOMPACT` com o limite dele (100K ou mais).

Para mudar isso:

- `REIN_AUTOCOMPACT=500k` (qualquer tamanho que o Claude Code aceite, ou `auto` para a janela calibrada do Claude Code) muda
  o valor do rein; `REIN_AUTOCOMPACT=off` faz o rein deixar a flag de fora, e valem as suas configurações do Claude Code.
- `rein --architect --autocompact 1M` para uma sessão: um `--autocompact` repassado substitui o do rein.
- Uma equipe pode escolher uma janela para todos e uma por sessão: veja
  [Janela de compactação por sessão](teams.md#janela-de-compactação-por-sessão).
- A própria variável `CLAUDE_CODE_AUTO_COMPACT_WINDOW` do Claude Code tem precedência sobre a flag.

**O que atravessa uma compactação.** Uma sessão avulsa com persona, dentro de um projeto, e toda sessão de equipe no Claude
Code recebem duas coisas do rein, [isoladas](isolation.md) ou não:

- Antes dela, instruções para o resumo: copiar com exatidão caminhos, ids de commit e nomes, manter o seu pedido e as suas
  aprovações com as suas palavras, e listar o que já foi feito fora da pasta. O que você digita depois de `/compact` vem
  primeiro. O Claude Code mostra essas linhas na tela depois de um `/compact`.
- Depois dela, o estado do git, lido de novo: a branch, o commit, a distância da branch de base e os arquivos alterados,
  no máximo 60.

Isso ajuda, e não garante que nada se perca. As instruções também pedem para deixar chaves e senhas de fora, mas quem
escreve o resumo é o modelo: não cole uma na conversa. Nenhuma das duas partes chega quando as suas configurações desligam
os hooks, no `rein --plain`, ou para um membro no opencode, que faz o próprio resumo.

## Modo interativo

`rein` sozinho abre um menu. A primeira etapa, **Começar**, escolhe o que iniciar:

- **Voltar para a equipe X**: quando uma [equipe](teams.md#o-menu-da-equipe) desta pasta está rodando, esta linha é a
  primeira e o menu começa nela.
- **Configurar este projeto com o Claude**: abre o Claude Code aqui com a skill `/rein:setup` do rein já rodando. O
  Claude olha o projeto, faz algumas perguntas e rascunha uma equipe ou uma sessão, com as instruções do projeto. Ele
  pergunta antes de rodar um comando. O que ele configura é [isolado](isolation.md), como todo início, e ele pode sugerir o que trazer
  da sua própria configuração. Quando você sai com `/exit`, o rein mostra o plano: aplicar, aplicar e
  [commitar o que o git vai ver](project-files.md#numa-configuração), mudar com o Claude (a mesma conversa abre de novo),
  apagar ou decidir depois. Nada é configurado antes do seu sim. O Claude também pergunta
  [onde os arquivos do rein ficam](project-files.md#numa-configuração), e o plano diz. Num projeto ainda sem
  instruções esta linha é a primeira, e o menu começa nela até você escolher outra; nos demais ela vem depois de
  **Equipe**. A skill também existe na líder de uma equipe e numa sessão com persona: digite `/rein:setup`.
- **Instalar o /rein:setup no Claude Code**: na primeira vez que o menu abre, o rein pergunta uma única vez se deve
  instalar o plugin dele no seu Claude Code, para o `/rein:setup` funcionar em todo projeto. Um sim roda
  `claude plugin install rein --marketplace jnerytech/rein`, que precisa do Claude Code 2.1.292 ou mais novo. Depois de
  um não, ou depois de você tirar o plugin, esta linha faz isso. Para tirar o plugin, veja [Remover o rein](#remover-o-rein).
- **Persona**: uma sessão do Claude Code. O menu pergunta então a persona (ou **Nenhuma** para o Claude
  Code puro), [em que idioma o Claude responde](#idioma-das-respostas), as permissões, o modelo, o effort, a
  sessão e, para uma sessão de persona nova, o nome dela. Para modelo e effort, `padrão (persona: opus)`
  mantém o valor da persona.
- **Instruções do projeto**: o Claude escreve as instruções deste projeto para uma persona (ou para todas): lê o
  projeto, pergunta, mostra um rascunho e escreve depois da sua aprovação. É o mesmo que
  [`rein context new`](project-context.md#editar-e-gerenciar-os-arquivos). A lista de personas marca as que têm instruções.
- **Persona nova**: o Claude escreve uma persona para este projeto ou para você, com o lugar já escolhido. É o mesmo que
  [`rein persona new`](personas.md#suas-próprias-personas).
- **Equipe**: uma líder mais membros em segundo plano. O menu continua como [`rein team`](teams.md#o-menu-da-equipe).
- **Ler os documentos**: grava a página do [`rein read`](read.md) e não inicia sessão. Não aparece fora de um
  projeto.
- **Configurações do projeto**: onde o rein guarda os arquivos deste projeto, se o git ignora o `.rein/` e versiona as
  specs, se as equipes dividem um board, se os inícios são [isolados](isolation.md) da sua configuração pessoal e
  [o que entra](isolation.md#trazer-as-suas-coisas), o que faz o [curador da memória](team-notes.md#o-que-você-digita-numa-sessão),
  se o rein guarda os seus dois [logs](logs.md), o idioma das telas do rein em todos os projetos e, em português, se os documentos
  são [traduzidos para você ler](read.md#ler-em-português) (veja
  [Onde o rein guarda os arquivos do projeto](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto)). Quando a única regra que ignora o `.rein/`
  vale só nesta máquina (`.git/info/exclude`, ou um `core.excludesFile` global), o item mostra `Git ignora
  .rein/: sim (só nesta máquina)`: outros clones rastreariam o `.rein/`. O Enter explica isso e oferece
  escrever o `.rein/.gitignore`, que vale para todo clone. Não aparece fora de um projeto.
- **Perfis**: os seus [perfis de gateway](profiles.md). O item aparece quando você ou o projeto têm um arquivo de
  perfis, mesmo um que o rein recusa ou não consegue ler; até lá, ele é o último item das **Configurações do projeto**.

Quando a persona tem sessões salvas nesta pasta, o menu pergunta por elas logo depois da persona:
a última já vem selecionada (`Continuar imgx-architect-02`, com a data do último uso), depois as outras,
**Sessão nova** e **Mais opções...** (as etapas abaixo). Escolher uma sessão salva pula as etapas de
configuração e vai ao resumo, com as permissões da última vez, o idioma do menu e o modelo e o effort da
persona. Sem sessões salvas, nada muda.

A etapa da sessão oferece uma sessão nova, as cinco sessões salvas mais recentes da persona nesta pasta
(por exemplo `Retomar imgx-architect-02`, com a data do último uso), continuar a última ou o seletor do próprio Claude.
Em seguida o rein resume a sessão (sessão, persona, modelo, permissões e onde ela trabalha, ou o arquivo que escreve) e pergunta
antes de iniciar. **Mostrar o comando** mostra o comando `claude` que ele roda.

### Esc e Ctrl+C

Nos dois menus (este e o do `rein team`), o Esc volta uma etapa: nas listas, nos campos
de texto, na pergunta Iniciar e na espera pelas ideias de nome de equipe do Claude. Quando você monta uma sessão ou uma
equipe, uma etapa perguntada de novo começa na sua resposta anterior. Em uma primeira tela, sem para onde voltar,
o Esc sai do menu. O Ctrl+C sai dele em qualquer etapa. O Ctrl+D (o fim da
entrada) também, inclusive numa pergunta de sim ou não, onde ele não conta como "não": o rein diz que a entrada acabou
e encerra.

### Idioma do menu

Os dois menus (este e o do `rein team`) falam inglês e português do Brasil: títulos,
opções, dicas de teclas, resumos e as suas próprias mensagens de erro. Os nomes de personas, modelos, efforts,
modos de permissão e flags são os mesmos em todo idioma. O menu usa o primeiro destes:

1. `--pt` ou `--lang <tag>`: sem persona e sem outro argumento, abre o menu (`rein --pt`,
   `rein -i --pt`, `rein team --pt`). A flag também funciona antes de um subcomando: `rein --pt team`,
   `rein --pt project store`, `rein --lang es team list`. Funciona também depois das palavras de um comando `team`,
   `memory`, `context`, `persona`, `profile`, `project` ou `opencode`: `rein memory status --pt`. Em `context new` ela dá
   o idioma da [cópia para ler](project-context.md#uma-cópia-para-ler) (`rein context new --pt`);
2. `REIN_LANG`;
3. o idioma que o rein guarda para as próprias telas;
4. `en`.

O rein guarda um idioma depois que uma [configuração com o Claude](project-files.md#numa-configuração) é aplicada:
aquele em que o plano foi mostrado. Ele é mudado, ou definido sem configuração, em **Configurações do projeto**,
"Idioma das telas do rein", e uma escolha feita ali não é trocada por uma configuração posterior. Fica em
`~/.config/rein/config.json`, nunca num repositório, e muda só as palavras do próprio rein: nem o idioma em que as
sessões respondem, nem uma persona ou uma equipe. Vale para uma pessoa num terminal: uma sessão, um pipe, um arquivo e
`--json` e `-p` leem o que leriam sem nada guardado. Para uma execução em inglês, `--lang en`.

O que o rein pergunta e diz quando inicia ou retoma uma persona ou uma equipe também o segue, a não ser que você
tenha escolhido um idioma para aquela sessão ou equipe: aí vale esse.

Com uma tag que o menu não tem, ele aparece em inglês, com um aviso, e a tag ainda vale para as respostas do Claude.

### Idioma das respostas

O idioma dos menus e o idioma em que o Claude responde são duas escolhas. Os dois menus perguntam **Em que
idioma o Claude deve responder?** quando você monta uma sessão ou uma equipe nova:

- **No que eu escrever**, a resposta já marcada: o Claude responde no idioma das suas mensagens.
- **Português (Brasil)** ou **English**.
- **Outro**: você digita o código, como `es` ou `fr`.

O resumo diz a resposta (`O Claude responde em: o idioma em que você escrever.`), e **Mudar o idioma das
respostas do Claude** a muda antes de iniciar, também nas equipes salvas. Uma equipe nova guarda o idioma
escolhido no arquivo dela (`lang`); um arquivo de equipe sem ele significa o idioma em que você escreve. O
rein não lembra a resposta de uma sessão avulsa.

Um idioma dado por `--pt`, `--lang` ou `REIN_LANG` é uma escolha: é a resposta já marcada e, fora dos menus,
é o idioma em que o Claude responde, também nas equipes salvas sem idioma. Código, comentários, mensagens de
commit e arquivos continuam no idioma que o projeto já usa.

Fora dos menus, o que o terminal diz sobre uma equipe ou sessão para a qual você escolheu um idioma sai nesse
idioma. A pergunta **Qual equipe?** e o erro de um
`REIN_AUTOCOMPACT` inválido escolhem o idioma como o menu. A maioria dos erros e dos relatórios, o
`rein --help` e o `rein team --help` também saem nesse idioma, e uma equipe em execução responde no dela.
Ficam em inglês: o `rein mcp`, as linhas `Usage:`, as mensagens do próprio git, as palavras de estado do `rein team status` num pipe, o relatório do `rein team copy`, e alguns erros e
motivos, como os do `rein team tell` fora de uma equipe.

As suas últimas escolhas, inclusive Persona ou Equipe na etapa Começar, são guardadas em `~/.config/rein/last.json`
(`$XDG_CONFIG_HOME` é respeitado) e oferecidas como padrão na próxima vez (nenhum idioma é uma delas). Se o `last.json` for um link
simbólico, o rein o lê, não escreve nele e avisa. Um `last.json` que não seja um objeto
JSON simples é ignorado, como se não existisse.

`XDG_CONFIG_HOME` e `XDG_STATE_HOME` só valem como caminho completo. O rein não usa um caminho relativo: avisa uma vez
e usa a pasta padrão, para que a pasta em que você está não forneça a sua configuração.

## Nomes de sessão

As sessões de persona novas se chamam `<folder>-<persona>-<NN>`, por exemplo `imgx-architect-03`. `NN` é o número seguinte ao
maior já usado para aquela pasta e persona, tirado das sessões em execução
(`~/.claude/sessions`, ignorando as cujo processo acabou) e das transcrições salvas
(`~/.claude/projects/<folder>`), então os nomes ficam únicos em `/resume`.

O Claude só salva uma sessão depois que você manda uma mensagem. Se você abre `imgx-architect-02` e a fecha
sem digitar nada, nada é guardado e a próxima sessão é `02` de novo: uma sessão nova com o
mesmo nome, nunca a antiga. Para voltar a uma sessão que tem conversa, use `--last` ou escolha-a
no menu em vez de começar uma nova.

O rein não acrescenta um nome quando você passa `--name`, `-c`/`--continue`, `-r`/`--resume` ou `-p`/`--print`.
`CLAUDE_CONFIG_DIR` é respeitado.

## Ambiente

| Variável | Significado |
| --- | --- |
| `REIN_LANG` | Idioma padrão das personas e do menu |
| `REIN_CLAUDE_BIN` | Binário do `claude` a rodar (padrão `claude`). No Windows nativo, [um nome ou o caminho completo de um `claude.exe`](#o-claude-no-windows-nativo) |
| `REIN_REMOTE_CONTROL` | `off` para iniciar as sessões sem Remote Control (ligado por padrão; os membros de equipe nunca o têm) |
| `REIN_AUTOCOMPACT` | Janela de auto-compactação de toda sessão (padrão `400000`; `off` para deixar com o Claude Code); as [janelas próprias](teams.md#janela-de-compactação-por-sessão) de uma equipe valem mais que ela |
| `REIN_HUB` | `off` para iniciar a líder de uma equipe ou uma sessão avulsa sem o [hub do rein](hub.md#acompanhando-a-equipe-o-hub-do-rein) (ligado por padrão) |
| `REIN_LOG` | `0`: o rein não guarda nenhum dos seus dois [logs](logs.md) neste comando |
| `REIN_UPDATE_NOTICE` | `off` para nunca perguntar ao npm por um [rein mais novo](#versões-novas), nem avisar que há um (ligado por padrão) |

### Versões novas

Quando sai um rein mais novo, o menu e uma sessão avulsa avisam uma vez por dia, com o comando que atualiza. O rein
nunca se atualiza sozinho.

No máximo uma vez por dia, quando você abre o menu ou uma sessão avulsa, o rein pergunta ao registro do npm qual é a
versão mais nova. O registro vê o mesmo que vê quando você instala um pacote: o seu endereço de internet e o nome do
pacote. O rein não envia nada sobre você, seus projetos ou suas sessões, nem a versão que você tem. As equipes nunca
perguntam. `REIN_UPDATE_NOTICE=off` desliga. O início não espera a resposta, então uma versão nova aparece num início
seguinte. O rein não usa proxy para isso e, sem rede, não diz nada.

### Programas que o rein inicia

O próprio rein inicia `tmux`, `git` e `claude`. Com `.` ou outra pasta relativa no seu `PATH`, um nome sem caminho
poderia iniciar um arquivo que veio com um projeto baixado. Por isso o rein só procura nas pastas do `PATH` que são
caminhos completos. Sem um `tmux` nelas, o rein não vê nenhuma sessão de equipe, e um início diz o que falta. Um
`REIN_CLAUDE_BIN` com uma pasta no nome é executado como você o escreveu. O `PATH` não deve conter `.` nem outras
pastas relativas, porque os programas que o rein inicia podem procurar outros ali.

No Linux e no macOS, a sua linha de status e o seu editor rodam pelo `/bin/sh`. O shell procura os programas que esses
comandos citam, como de costume.

### O `claude` no Windows nativo

Uma instalação do Claude Code pelo npm entrega o `claude.cmd`, que só um shell roda, e o rein não inicia shell. Então o
rein procura nas pastas do seu `PATH` que são caminhos completos, em ordem, e inicia o `claude.exe` ele mesmo: o da
pasta, ou o que o npm põe em `node_modules\@anthropic-ai\claude-code\bin\`, ao lado do `claude.cmd`. Uma pasta escrita
como `.` ou `bin` não é consultada. `REIN_CLAUDE_BIN` aceita um nome, procurado do mesmo jeito, ou o caminho completo de um
`claude.exe` (ou do `claude.cmd` de uma instalação pelo npm).

## Remover o rein

Tire o rein dos seus projetos antes de desinstalar o pacote, porque os comandos abaixo são do próprio rein.

1. `rein team list` mostra as equipes em execução, de todas as pastas. Encerre cada uma com `rein team stop <name>`.
   Quando a branch de um membro tem commits sem merge, o `stop` a nomeia e mostra o `git merge` que os traz.
2. Em cada projeto em que você usou o rein, rode `rein memory uninstall`. Ele tira o hook, as duas skills e o script
   das [notas de equipe](team-notes.md#os-arquivos-da-memória-no-seu-repositório).
3. Se você adicionou um membro no [opencode](opencode.md), rode `rein opencode logout <provider>` naquele projeto.
   Ele apaga a chave salva e as conversas desses membros.
4. Se você adicionou o rein a [outro programa de IA](mcp.md), tire-o de lá: `claude mcp remove --scope user rein`,
   ou a entrada `rein` na configuração do Claude Desktop.
5. Se você instalou o plugin do rein no Claude Code, rode `claude plugin uninstall rein@jnerytech`, e depois
   `claude plugin marketplace remove jnerytech` para tirar também a origem dele.
6. Rode `npm uninstall -g @jnerytech/rein`.

Isto fica. O rein não apaga, então olhe dentro antes de apagar algo à mão:

| O que fica | O que guarda |
| --- | --- |
| `.rein/` num projeto | Notas de equipe, specs, boards, relatórios de pesquisa, o contexto e as personas que você escreveu para ele, e as worktrees de membros com trabalho sem merge ([arquivos do projeto](project-files.md)) |
| Branches `rein/<run>/<member>` e `refs/rein/` no git | Commits de membros que não estão na sua branch, e cópias de segurança do trabalho deles |
| `~/.config/rein/` (`$XDG_CONFIG_HOME`) | Suas personas, contexto, preferências e equipes salvas, e os arquivos dos projetos que [os guardam fora do repositório](project-files.md#escolhendo-o-modo) |
| `~/.local/state/rein/` (`$XDG_STATE_HOME`) | Os registros das suas equipes, chaves do opencode sem logout e as páginas que o [`rein read`](read.md) gravou, com as suas notas |
| A pasta do Claude Code, `~/.claude` | As conversas, como as de qualquer sessão do Claude Code |

As páginas do `rein read` têm as notas do seu projeto e ficam no seu disco. Para removê-las, apague a pasta
`~/.local/state/rein/read/` (`$XDG_STATE_HOME/rein/read/`) e as cópias de página que você fez.

## Avançado

Você não precisa desta parte para usar uma equipe.

### A líder no seu terminal

Uma equipe iniciada fora do tmux tem a líder [numa sessão tmux](teams.md#onde-a-líder-roda). `REIN_LEAD_TMUX=off` a
inicia e retoma no próprio terminal, onde fechar o terminal a encerra. O rein ainda se conecta a uma líder que já roda
no tmux.

### O rein em outro programa de IA

O [`rein mcp`](mcp.md) dá a outro programa de IA as suas equipes e personas. É o outro programa que o inicia:

```
rein mcp [--only <folder>]  Give another AI program your teams and personas; the client starts it (see MCP)
rein mcp config [...]       Print the configuration for Claude Desktop or Claude Code (see MCP)
```

### Membros no opencode

O `rein opencode` faz o login de um provedor de modelos para eles e abre endereços da sua rede: veja
[Membros no opencode](opencode.md).
