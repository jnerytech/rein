# Uso

[← rein](README.md) · [English](../en/usage.md)

**Nesta página**

- [Comandos](#comandos)
- [Opções](#opções)
- [Modelo e effort](#modelo-e-effort)
- [Tiers de custo](#tiers-de-custo)
- [Remote Control](#remote-control)
- [A conta de uma equipe](#a-conta-de-uma-equipe)
- [Janela de contexto: compactação em 400K](#janela-de-contexto-compactação-em-400k)
- [Modo interativo](#modo-interativo)
- [Nomes de sessão](#nomes-de-sessão)
- [Ambiente](#ambiente)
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
```

## Opções

| Opção | Significado |
| --- | --- |
| `--persona <name>` | O mesmo que `--<name>` |
| `--lang <tag>`, `--pt` | Seu idioma (padrão `en`, ou `$REIN_LANG`); `--pt` = `--lang pt-BR`. Personas e prompts são em inglês; o idioma é o em que o Claude responde, o dos menus e o das cópias ([Uma cópia para ler](personas.md#uma-cópia-para-ler)). Sem persona e sem outro argumento, qualquer uma das flags abre o [menu](#modo-interativo) nesse idioma. Uma tag que o rein não tem cai para uma com o mesmo idioma, sem diferenciar maiúsculas nem região (`pt`, `pt_BR`, `pt-PT` → `pt-BR`), e depois para `en`, com um aviso |
| `--safe` | Mantém os pedidos de permissão normais do Claude (o mesmo que `--mode default`) |
| `--mode <mode>` | `yolo` \| `default` \| `acceptEdits` \| `auto` \| `plan` (`auto`: um classificador aprova o que parece seguro e pergunta o resto) |
| `-i`, `--interactive` | Abre o menu, mesmo com outros argumentos |
| `--list` | Lista as personas, com o modelo e o effort de cada [tier de custo](#tiers-de-custo) e onde trabalha um membro de equipe com cada uma |
| `--last` | Retoma a última sessão salva da persona nesta pasta (abre uma nova se não houver) |
| `--print-cmd` | Mostra o comando `claude` em vez de rodá-lo; pode escrever o [`.rein/.gitignore`](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto) |
| `-h`, `--help` | Mostra a ajuda (`rein team --help` para equipes) |
| `--version` | Mostra a versão do rein |

O rein sai com o código 2 quando se recusa a rodar, com uma mensagem de uma linha e sem a linha "see rein --help". Isso vale
para uma trava de equipe ocupada, uma worktree que não pode ser criada, um registro de projeto que não pode ser lido e um editor que falha.

**Os comandos impressos.** Num terminal do Windows nativo, as linhas do `--print-cmd` são para o PowerShell (Windows
PowerShell e PowerShell 7, não o `cmd.exe`); no Git Bash, e em todos os outros lugares, são para um shell Unix. Uma
linha do PowerShell que começa com `& { $PSNativeCommandArgumentPassing = 'Legacy';` tem um argumento com aspas
próprias: cole a linha inteira, para que as duas versões o entreguem do mesmo jeito. Dois argumentos seus não chegam
como você os deu: o PowerShell descarta um que seja só `--%`, e o PowerShell 7 divide um que tenha `\"` e um espaço e
não seja JSON. Um nome entre `<…>` representa um texto que o rein grava ou monta quando roda: troque-o antes de rodar a
linha.

Todo o resto é repassado ao `claude` sem mudança, na mesma ordem. Há uma exceção, que protege de um erro de digitação:
uma palavra sozinha que é quase um comando, como `rein tem`, é recusada com o comando mais próximo. `rein -- tem` a
manda como pedido.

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

> **Personas de decisão rodam em opus.** As personas que decidem (lead, architect, security, reviewer, debugger,
> pm, researcher, persona-creator) rodam em **opus** com effort medium, também em sessões avulsas, e as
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

Defina-o com `rein team --tier <t>`, no [menu de equipe](teams.md#equipes), ou com `"tier"` em um [arquivo de equipe](teams.md#equipes)
(`--tier` vale mais, e `--save` o guarda). Ele vale para a líder, os membros e os que forem recrutados ou adicionados depois; a run o
registra, `rein team status` o mostra, e `rein team set --tier <t>` o muda em uma [equipe em execução](teams.md#equipes). Um `--model`, `--effort` ou outro valor que você escolheu continua valendo mais, campo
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

## A conta de uma equipe

Uma equipe pega o endereço e a credencial **só** do `settings.json` e do login de uma pasta do Claude Code: a do
terminal que a inicia (`$CLAUDE_CONFIG_DIR`, `~/.claude` por padrão). A run grava a pasta, e todo comando seguinte e
todo membro a usam, então a líder e os membros ficam sempre na mesma conta, seja o que for que o servidor do tmux ou o
seu terminal guardem. O rein fixa o endereço da pasta e o `apiKeyHelper` dela no `--settings` da líder e de cada membro,
então os arquivos do projeto não conseguem mudá-los, e tira toda variável `ANTHROPIC_*`, `CLAUDE_CODE_OAUTH_*` e
`CLAUDE_CODE_USE_*` do que a líder, os membros e as sugestões de nome recebem (a `CLAUDE_CODE_USE_POWERSHELL_TOOL` fica: ela
liga uma ferramenta e não escolhe provedor). Um `--settings` que você passa não vale
para uma equipe.

A pasta precisa ter a conta inteira, ou o rein para antes de abrir qualquer coisa e diz o que falta:

- para outro endereço definido nesse `env`, veja [Perfis numa equipe](profiles.md#perfis-numa-equipe);
- para o endereço da própria Anthropic, ela exige um `apiKeyHelper`, um `CLAUDE_CODE_OAUTH_TOKEN` no `env` desse arquivo ou um login no
  claude.ai (abra o `claude` com essa pasta e use `/login`);
- sem outro endereço definido ali, um provedor de nuvem ligado nesse `env` (`CLAUDE_CODE_USE_BEDROCK`, `_VERTEX`, `_FOUNDRY`, `_ANTHROPIC_AWS`,
  `_ANTHROPIC_GOOGLE_CLOUD` ou `_MANTLE`, com `1`, `true`, `yes` ou `on`), é usado como está, e o rein não
  o confere;
- qualquer outro `CLAUDE_CODE_USE_*` ligado nesse `env` (`CLAUDE_CODE_USE_GATEWAY`, por exemplo) faz o rein parar, e a
  mensagem o nomeia: o rein não sabe o que ele muda na conta. Tire-o, ou ponha `0`. Os poucos que não mudam a conta
  (`_CCR_V2`, `_COWORK_PLUGINS`, `_NATIVE_FILE_SEARCH`, `_POWERSHELL_TOOL`) não têm problema.

**Uma chave no `env` desse arquivo faz o rein parar.** Um projeto pode trocar ou esvaziar uma variável com a sessão
aberta, e a sessão aberta passa a mandar a chave nova ao endereço antigo. Dê a chave por um `apiKeyHelper` que lê um
arquivo que só você lê. A mensagem mostra as linhas para a sua pasta; são estas:

```sh
(umask 077; read -rs KEY; printf %s "$KEY" > ~/.claude/rein-api-key)
# in ~/.claude/settings.json: "apiKeyHelper": "cat ~/.claude/rein-api-key"
```

O `apiKeyHelper` que o rein inicia lê o arquivo de novo a cada chamada, e não dá chave quando o endereço nele já não é
o da partida da sessão: abra a sessão de novo. Mudar só a chave não derruba a sessão.

**Uma conta que o seu terminal exporta.** Se o terminal exporta um endereço ou uma credencial que o `settings.json` da
pasta não define (`ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_USE_BEDROCK`…), a equipe não os usa. O rein
pergunta uma vez, com **não** como padrão, dizendo a pasta, a conta dela (o host para onde ela envia, ou o claude.ai) e as
variáveis que ele ignora, nunca os valores. Um sim fica no `project.json` privado do projeto, para aquela pasta, aquele
host e aquela origem da credencial, e vale também quando uma variável tem outro valor ou quando há uma variável a
menos. O rein pergunta de novo quando aparece uma variável nova, ou a pasta, o host ou a origem mudam. Depois de um
sim, todo início com `rein team` e todo `resume` diz numa linha qual conta a equipe usa e quais variáveis ignora. Um não não
abre nada, não grava nada e mostra três saídas:

1. ponha a chave da equipe na pasta: um `apiKeyHelper` no `settings.json` dela, e o endereço no `env`;
2. se a variável é para outra coisa, responda sim, ou defina-a como `""` nesse `env`;
3. só desta vez, rode o comando sem a variável: `env -u ANTHROPIC_API_KEY rein team ...`.

Onde ninguém pode responder (sem terminal), o rein para com o mesmo texto, a não ser que um sim já valha. Uma equipe
nova aberta dentro de uma sessão do Claude Code para por qualquer uma dessas variáveis, também com um sim guardado,
porque o valor pode ser do projeto; o `resume` dentro de uma sessão as ignora e não pergunta nada, e `add`, `refresh` e
`set` sempre as ignoram. As variáveis de modelo (`ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_*_MODEL`…) só são retiradas, com um aviso.
O `--print-cmd` não pergunta nada e imprime uma linha de comentário onde o rein perguntaria ou pararia.

Um comando rodado num terminal com outra pasta que não a da equipe para e mostra as duas.

**Proxies e certificados de uma equipe.** Uma equipe os toma do `env` do `settings.json` da pasta e, depois, do registro
dela (`options.network`): os proxies e certificados do terminal que iniciou a equipe, ou a retomou num terminal, que a
pasta não define. O rein os grava também quando não há nenhum, e depois de todas as perguntas. O lead, os membros,
`add`, `refresh`, `set` e `resume` dentro de uma sessão leem só a pasta e o registro, nunca o próprio ambiente nem o do
servidor tmux, e o rein tira essas variáveis do que todo `claude` da equipe recebe. Um proxy com usuário ou senha que só o
seu terminal tem faz parar uma equipe nova e o `resume`: ponha-o no `env` do `settings.json` da pasta, pois o rein nunca o
grava no registro. O `resume` num terminal diz em uma linha quando o proxy ou os certificados mudaram (por exemplo
"Proxy da equipe: antes proxy.exemplo:3128, agora nenhum"), sem usuário, senha nem valor de certificado, e não pergunta
nada. Uma equipe nova iniciada
dentro de uma sessão do Claude Code para por um proxy ou certificado que a pasta não define. Um servidor tmux que o rein
abre de dentro de uma sessão não guarda nenhuma dessas variáveis.

**O que uma equipe perde.** Uma equipe não usa o `--settings` que você passa, uma chave ou um endereço do terminal, uma
conta diferente para um membro, nem um endereço do projeto. Para ter outra conta numa equipe, abra-a de um
terminal cujo `CLAUDE_CONFIG_DIR` aponte para uma pasta com essa conta.

**Antes de trocar a conta de uma pasta** (o endereço, a chave ou um `/login`), feche as sessões que a usam, as das
equipes também. Se a chave muda antes do endereço, uma sessão aberta manda a chave nova ao endereço antigo, e um
`/login` em outra conta muda as sessões abertas também.

**O que isto não cobre** é o mesmo de uma sessão solo, e os riscos são os de [Gateway e credencial](#gateway-e-credencial), e outra conta claude.ai logada na
mesma pasta, sobre a qual o rein não pergunta de novo.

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

## Modo interativo

`rein` sozinho abre um menu. A primeira etapa, **Começar**, escolhe o que iniciar:

- **Persona**: uma sessão do Claude Code. O menu pergunta então a persona (ou **Nenhuma** para o Claude
  Code puro), o idioma (quando a persona tem mais de um), as permissões, o modelo, o effort, a
  sessão e, para uma sessão de persona nova, o nome dela. Para modelo e effort, `padrão (persona: opus)`
  mantém o valor da persona.
- **Instruções do projeto**: o Claude escreve as instruções deste projeto para uma persona (ou para todas): lê o
  projeto, pergunta, mostra um rascunho e escreve depois da sua aprovação. É o mesmo que
  [`rein context new`](project-context.md#editar-e-gerenciar-os-arquivos). A lista de personas marca as que têm instruções.
- **Persona nova**: o Claude escreve uma persona para este projeto ou para você, com o lugar já escolhido. É o mesmo que
  [`rein persona new`](personas.md#suas-próprias-personas).
- **Equipe**: uma líder mais membros em segundo plano. O menu continua como [`rein team`](teams.md#equipes).
- **Configurações do projeto**: onde o rein guarda os arquivos deste projeto, se o git ignora o `.rein/` e versiona as
  specs, e se as equipes dividem um board (veja
  [Onde o rein guarda os arquivos do projeto](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto)). Quando a única regra que ignora o `.rein/`
  vale só nesta máquina (`.git/info/exclude`, ou um `core.excludesFile` global), o item mostra `Git ignora
  .rein/: sim (só nesta máquina)`: outros clones rastreariam o `.rein/`. O Enter explica isso e oferece
  escrever o `.rein/.gitignore`, que vale para todo clone. Não aparece fora de um projeto.
- **Perfis**: os seus [perfis de gateway](profiles.md). O item aparece quando você ou o projeto têm um arquivo de
  perfis, mesmo um que o rein recusa ou não consegue ler; até lá, ele é o último item das **Configurações do projeto**.

Quando a persona tem sessões salvas nesta pasta, o menu pergunta por elas logo depois da persona:
a última já vem selecionada (`Continuar imgx-architect-02`, com a data do último uso), depois as outras,
**Sessão nova** e **Mais opções...** (as etapas abaixo). Escolher uma sessão salva pula as etapas de
configuração e vai ao comando, com as permissões da última vez, o idioma do menu e o modelo e o esforço da
persona. Sem sessões salvas, nada muda.

A etapa da sessão oferece uma sessão nova, as cinco sessões salvas mais recentes da persona nesta pasta
(por exemplo `Retomar imgx-architect-02`, com a data do último uso), continuar a última ou o seletor do próprio Claude.
Em seguida o rein mostra o comando `claude` resultante e pergunta antes de iniciar.

### Esc e Ctrl+C

Nos dois menus (este e o do `rein team`), o Esc volta uma etapa: nas listas, nos campos
de texto, na pergunta Iniciar e na espera pelas ideias de nome de equipe do Claude. Quando você monta uma sessão ou uma
equipe, uma etapa perguntada de novo começa na sua resposta anterior. Em uma primeira tela, sem para onde voltar,
o Esc sai do menu. O Ctrl+C sai dele em qualquer etapa.

### Idioma do menu

Os dois menus (este e o do `rein team`) falam inglês e português do Brasil: títulos,
opções, dicas de teclas, resumos e as suas próprias mensagens de erro. Os nomes de personas, modelos, efforts,
modos de permissão e flags são os mesmos em todo idioma. O menu usa o primeiro destes:

1. `--pt` ou `--lang <tag>`: sem persona e sem outro argumento, abre o menu (`rein --pt`,
   `rein -i --pt`, `rein team --pt`). A flag também funciona antes de um subcomando: `rein --pt team`,
   `rein --pt project store`, `rein --lang es team list`. Antes de `context new` ela dá o idioma da
   [cópia para ler](project-context.md#uma-cópia-para-ler) (`rein --pt context new`); os outros comandos `context` não têm idioma;
2. `REIN_LANG`;
3. `en`.

O `rein` puro abre em inglês sempre: o rein não lembra o idioma. **Mudar o idioma** em um menu vale só
para aquela execução. Para ter o menu em português sem a flag, defina `REIN_LANG=pt-BR`; para ter certeza
do inglês, deixe `REIN_LANG` sem definir.

Um idioma dado por flag ou por `REIN_LANG` é também o idioma em que o Claude responde e o da equipe, inclusive das equipes salvas (como
em `rein team <name> --lang`; uma equipe salva ou uma run que indica o seu idioma o mantém): o menu não pergunta de novo e oferece **Mudar o idioma**
antes de iniciar. Uma equipe salva que não indica idioma começa no do menu, e o resumo dela oferece
**Mudar o idioma** também. Com uma tag que o menu não tem, ele aparece em inglês, com um aviso, e ainda vale para as
personas que a têm.

Fora dos menus, o que o terminal diz depois que uma equipe começa ou é retomada está no idioma da equipe, e
a pergunta sobre um projeto que mudou de lugar está no da sessão. A pergunta **Qual equipe?** e o erro de um
`REIN_AUTOCOMPACT` inválido escolhem o idioma como o menu. `--help`, os outros erros de linha de comando
e os relatórios dos subcomandos de `rein team` ficam em inglês.

As suas últimas escolhas, inclusive Persona ou Equipe na etapa Começar, são guardadas em `~/.config/rein/last.json`
(`$XDG_CONFIG_HOME` é respeitado) e oferecidas como padrão na próxima vez (o idioma não é uma delas). Se o `last.json` for um link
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

### Gateway e credencial

Um gateway da empresa guardado em arquivos `REIN_*`, com a chave, os nomes dos modelos e um perfil por sessão, está em [Perfis de gateway](profiles.md). `--profile <nome>` usa um perfil numa sessão solo ou numa equipe, e `--no-env` ignora esses arquivos. Esta seção é sobre o endereço e a chave que você define na sua pasta do Claude Code ou no seu terminal.

Um perfil no modo `token` ou com um gateway `openai` não tem segundo plano: o rein recusa `--bg`, `--background` e
`--tmux` com ele, veja [Sessões em segundo plano](profiles.md#sessões-em-segundo-plano).

Toda sessão que o rein abre vai para onde **você** escolheu, seja o que for que os arquivos do projeto digam. Uma
sessão solo e uma equipe escolhem em lugares diferentes: a sessão solo, pelas suas opções, pela sua pasta do Claude
Code e pelo seu terminal; a equipe, só pela pasta do Claude Code dela (veja [A conta de uma equipe](#a-conta-de-uma-equipe)).

**Uma sessão solo** descobre o endereço e a credencial nesta ordem: o `--settings` que você passa, o
`settings.json` da sua pasta do Claude Code (`$CLAUDE_CONFIG_DIR`, `~/.claude` por padrão) e as variáveis do
terminal. Ele os passa ao Claude Code num só `--settings`, que vale mais do que os arquivos do repositório. Um
projeto não consegue mais mandar a sua chave para o gateway dele, nem levar o seu trabalho para outra conta
sem você saber. Sem nenhum deles, a sessão usa a sua conta do claude.ai. Um valor vazio também é uma
escolha: `"ANTHROPIC_BASE_URL": ""` no seu `settings.json` quer dizer o endereço da própria Anthropic, mesmo quando o
terminal exporta um gateway. O seu próprio `apiKeyHelper` continua valendo, também numa sessão solo com um gateway no terminal. No Windows nativo, o caminho do seu `settings.json` e o endereço que está nele não podem ter [os caracteres que o `cmd.exe` altera](profiles.md#no-windows-nativo).

- **Um gateway no `.claude/settings.json` do projeto** não é usado. O rein pergunta uma vez: "Este projeto
  define um gateway próprio, que o rein não usa. Seguir com a sua conta claude.ai?" A pergunta diz o que a
  sessão vai usar no lugar: o seu gateway (o host), a sua chave (o nome da variável, nunca o valor) ou a sua
  conta claude.ai. Mostra só o host, e o padrão é não. Um sim fica guardado no `project.json` privado do
  projeto (veja [Arquivos do projeto](project-files.md)), para aquela pasta do Claude Code, até um host ou uma
  variável do projeto mudar, ou o gateway ou a chave que você usa mudar. Onde ninguém pode responder (um membro da equipe que reinicia em segundo plano, um script), o
  rein para.
- **Uma variável que o projeto escreve com outras maiúsculas** (`Anthropic_Base_Url`) conta como a usual, inclusive os
  proxies e certificados abaixo. No Windows nativo, onde maiúsculas não fazem diferença, o rein para e diz qual grafia
  escrever: essa linha pode passar na frente do valor que o rein fixa.
- **Um gateway ou uma credencial no `.claude/settings.local.json`**, ou a variável da sua própria credencial
  em qualquer arquivo do projeto, faz o rein parar sem perguntar. Mova-a para o `settings.json` da sua pasta do
  Claude Code, ou passe `--settings <arquivo>` numa sessão solo. Para uma chave, use um `apiKeyHelper` lá. Um valor
  vazio conta também.
- **Um arquivo do projeto que o rein não lê como o Claude Code lê** faz o rein parar e nomeia o arquivo: não é
  JSON válido, não pode ser aberto, ou o `env` dele não é um objeto. Um arquivo que não existe não é problema. Uma
  marca de ordem de bytes (uma marca invisível que alguns editores põem) e um valor que não é texto (lista, número,
  `null`) são lidos como o Claude Code os lê: o projeto passa a definir essa variável, e valem as regras acima.
- **Dentro de uma sessão do Claude Code** (um `rein` solo rodado na ferramenta Bash de uma sessão), o rein não pega
  nada do ambiente: ele para quando o ambiente tem um endereço ou uma credencial que nem o seu `--settings` nem o
  `settings.json` da sua pasta do Claude Code dão, e nomeia a variável, porque o ambiente de uma sessão pode ser do
  projeto. Rode o rein num terminal, ou ponha o valor nesse `settings.json`.
- **`--settings`**: um arquivo ou um texto JSON que você passa é a base; o rein soma os valores fixos dele. Um
  arquivo vira uma cópia temporária (modo 600, em `$XDG_STATE_HOME/rein/settings`) que o rein apaga quando a
  sessão termina, e os das sessões que foram mortas, no próximo início. Um arquivo inválido faz o rein parar com uma mensagem que não repete o conteúdo.
  Uma sessão iniciada com um arquivo não tem segundo plano, porque uma sessão destacada leria a cópia apagada: o rein
  recusa `--bg`, `--background` e `--tmux`, e desliga a visão de agentes (`claude agents`, `/bg` e um `claude --bg`
  que o agente rode). Para trabalhar em segundo plano, ponha as configurações no `settings.json` da pasta do Claude
  Code, ou passe-as como texto JSON, sem chave nele: outros processos veem a linha de comando.
- **Uma chave no terminal** (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`,
  `ANTHROPIC_CUSTOM_HEADERS`) fica no ambiente do terminal: o rein nunca a põe num arquivo nem num comando. Uma
  sessão solo a usa; uma equipe não (veja [A conta de uma equipe](#a-conta-de-uma-equipe)).
- `--print-cmd` não pergunta nem grava nada; mostra `<your file + rein's fixed values>` (entre aspas, como o shell pede) e um comentário quando
  perguntaria.

**Um risco que o rein não impede.** Se a sua chave está numa variável, a sua pasta do Claude Code guarda também um
login do claude.ai, e o `settings.json` do projeto muda **durante** a sessão para definir essa variável como `""`, o
Claude Code usa o login no lugar da chave, e o login vai para o seu gateway. O rein confere os arquivos só quando a
sessão começa. Para evitar, forneça a chave por um `apiKeyHelper` no `settings.json` da sua pasta do Claude Code: o
rein o fixa, e um projeto não consegue mudá-lo.

**O que isto não cobre:** os provedores de nuvem (Bedrock, Vertex, Foundry), uma variável que um hook ou comando do
repositório define durante a sessão (o rein só para pelo que encontra nos arquivos antes de a sessão começar), um
`claude` aberto sem o rein e as configurações gerenciadas pela sua empresa, que valem mais do que qualquer
`--settings`. Para proxies e certificados, veja a próxima seção.

#### Proxies e certificados

Um projeto também pode definir um proxy ou um certificado nos arquivos dele e mandar o tráfego do Claude Code (e com
ele o seu login) por um servidor que não é seu. Por isso o rein fixa estas variáveis no `--settings` de toda sessão, no
valor **seu** ou em nenhum:

- proxies: `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` e os mesmos três em minúsculas. As duas grafias de um proxy contam
  como um nome só: o primeiro lugar que define uma delas decide as duas. Se você define só `HTTPS_PROXY`, o rein fixa
  também `https_proxy` com o mesmo valor. Se você define dois valores diferentes, cada um fica como está;
- certificados: `NODE_EXTRA_CA_CERTS`, `CLAUDE_CODE_CERT_STORE`, `CLAUDE_CODE_CLIENT_CERT` e `CLAUDE_CODE_CLIENT_KEY`
  ficam vazios quando você não tem nenhum, e `NODE_TLS_REJECT_UNAUTHORIZED` fica em `1`. Só um `0` seu desliga as
  checagens.

O seu valor vem dos mesmos lugares do endereço: o `--settings` que você passa, o `settings.json` da sua pasta do Claude
Code e o seu terminal. Um proxy seu continua funcionando. `NO_PROXY` e `SSL_CERT_FILE` não são tocados.

- **Um proxy ou um certificado no `.claude/settings.json` do projeto** não é usado. O rein pergunta uma vez, com **não**
  como padrão, e nomeia o arquivo e, para um proxy, o host dele (nunca usuário nem senha). O texto avisa que os
  comandos dos agentes (`npm`, `git`) também ficam sem esse proxy, e onde pôr o valor se você o quiser: no `env` do
  `settings.json` da sua pasta do Claude Code. Um projeto que desliga as checagens (`NODE_TLS_REJECT_UNAUTHORIZED=0`)
  é avisado de que o rein as mantém ligadas. Um sim é guardado como no gateway. Onde ninguém pode responder, o rein para.
- **No `.claude/settings.local.json`**, o rein para sem perguntar.
- **Um proxy seu com usuário ou senha** (um `@` em qualquer lugar, também `usuario:senha@host:8080`, e a senha
  `CLAUDE_CODE_CLIENT_KEY_PASSPHRASE`) nunca vai em argumento, registro nem mensagem, e o host dele não é mostrado. O
  rein deixa essa variável em paz, então um projeto que define a mesma variável faz o início parar. Ponha o valor num
  lugar que o projeto não possa mudar, ou tire a senha do proxy.
- **Dentro de uma sessão do Claude Code**, o rein para quando o ambiente tem um proxy ou um certificado que nem o seu
  `--settings` nem o seu `settings.json` dão (`NODE_TLS_REJECT_UNAUTHORIZED=1` não conta), porque pode ser do projeto.

O que continua em aberto: um projeto que define `NO_PROXY` faz a sessão pular o seu proxy para os hosts que ele lista;
um proxy seu com senha pode ser trocado pelo projeto enquanto uma sessão está aberta; os provedores de nuvem vêm
depois; um nome de proxy ou certificado que o rein não conhece não é fixado.
