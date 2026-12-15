# Uso

[← rein](README.md) · [English](../en/usage.md)

**Nesta página**

- [Comandos](#comandos)
- [Opções](#opções)
- [Modelo e effort](#modelo-e-effort)
- [Tiers de custo](#tiers-de-custo)
- [Remote Control](#remote-control)
- [Janela de contexto: compactação em 256K](#janela-de-contexto-compactação-em-256k)
- [Modo interativo](#modo-interativo)
- [Nomes de sessão](#nomes-de-sessão)
- [Ambiente](#ambiente)

Primeiro os comandos, depois as opções que eles compartilham.

## Comandos

```
rein                        Interactive menu: one persona session or a team
rein --<persona> [args...]  Start claude with that persona (yolo by default)
rein --<persona> --last     Resume this folder's latest session of that persona
rein --plain [args...]      Start claude with rein's defaults, no persona
rein team [...]             Start or manage a team of personas (see Teams)
rein context [...]          Show and edit your context files (see Project context)
rein project store [...]    Show or move where rein keeps this project's files (see Project files)
```

## Opções

| Opção | Significado |
| --- | --- |
| `--persona <name>` | O mesmo que `--<name>` |
| `--lang <tag>`, `--pt` | Idioma da persona (padrão `en`, ou `$REIN_LANG`); `--pt` = `--lang pt-BR`. Sem persona e sem outro argumento, qualquer um dos dois abre o [menu](#modo-interativo) nesse idioma. Uma tag que o rein não tem cai para uma com o mesmo idioma, sem diferenciar maiúsculas nem região (`pt`, `pt_BR`, `pt-PT` → `pt-BR`), e depois para `en`, com um aviso |
| `--safe` | Mantém os pedidos de permissão normais do Claude (o mesmo que `--mode default`) |
| `--mode <mode>` | `yolo` \| `default` \| `acceptEdits` \| `plan` |
| `-i`, `--interactive` | Abre o menu, mesmo com outros argumentos |
| `--list` | Lista as personas, com o modelo e o effort de cada [tier de custo](#tiers-de-custo) e onde trabalha um membro de equipe com cada uma |
| `--last` | Retoma a última sessão salva da persona nesta pasta (abre uma nova se não houver) |
| `--print-cmd` | Mostra o comando `claude` em vez de rodá-lo; pode escrever o [`.rein/.gitignore`](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto) |
| `-h`, `--help` | Mostra a ajuda (`rein team --help` para equipes) |
| `--version` | Mostra a versão do rein |

O rein sai com o código 2 quando se recusa a rodar, com uma mensagem de uma linha e sem a linha "see rein --help". Isso vale
para uma trava de equipe ocupada, uma worktree que não pode ser criada, um registro de projeto que não pode ser lido e um editor que falha.

Todo o resto é repassado ao `claude` sem mudança, na mesma ordem:

```sh
rein --architect -c                       # continua a última sessão como arquiteto
rein --debugger --model opus "why does the build fail?"
rein --pm -- --some-claude-flag           # o rein nunca lê o que vem depois de --
```

Por baixo dos panos, `rein --architect` roda:

```sh
claude --remote-control --dangerously-skip-permissions --append-system-prompt "<persona text>" --model opus --effort medium --autocompact 256000 --name <folder>-architect-NN
```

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
| pm, persona-creator | sonnet · medium | opus · medium | opus · high |
| researcher | sonnet · medium | opus · medium | opus · medium |
| developer | sonnet · medium | sonnet · high | opus · high |
| devops, tester | sonnet · medium | sonnet · high | opus · medium |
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

## Janela de contexto: compactação em 256K

Toda sessão que o rein inicia, em qualquer modelo, compacta a conversa em 256K tokens, pela flag
[`--autocompact`](https://code.claude.com/docs/en/model-config#set-the-auto-compact-window) do Claude Code. Os
modelos atuais têm uma janela de contexto de 1M, e o Claude Code os compacta perto de 400K por padrão; 256K mantém as sessões longas
menores e mais baratas. O Claude Code limita o valor à janela do próprio modelo, então um modelo de 200K ainda compacta em
200K. A flag exige o Claude Code v2.1.221 ou mais novo.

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
- **Equipe**: uma líder mais membros em segundo plano. O menu continua como [`rein team`](teams.md#equipes).
- **Configurações do projeto**: onde o rein guarda os arquivos deste projeto, se o git ignora o `.rein/` e versiona as
  specs, e se as equipes dividem um board (veja
  [Onde o rein guarda os arquivos do projeto](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto)). Quando a única regra que ignora o `.rein/`
  vale só nesta máquina (`.git/info/exclude`, ou um `core.excludesFile` global), o item mostra `Git ignora
  .rein/: sim (só nesta máquina)`: outros clones rastreariam o `.rein/`. O Enter explica isso e oferece
  escrever o `.rein/.gitignore`, que vale para todo clone. Não aparece fora de um projeto.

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
   `rein --pt project store`, `rein --lang es team list`. Antes de `context` ela não faz nada, porque o `context`
   não tem idioma;
2. `REIN_LANG`;
3. o último idioma escolhido em um menu;
4. `en`.

Um idioma dado por flag ou por `REIN_LANG` é também o das personas e da equipe, inclusive das equipes salvas (como
em `rein team <name> --lang`): o menu não pergunta de novo e oferece **Mudar o idioma**
antes de iniciar. Uma equipe salva que não indica idioma começa no do menu, e o resumo dela oferece
**Mudar o idioma** também. Com uma tag que o menu não tem, ele aparece em inglês, com um aviso, e ainda vale para as
personas que a têm.

Fora dos menus, o que o terminal diz depois que uma equipe começa ou é retomada está no idioma da equipe, e
a pergunta sobre um projeto que mudou de lugar está no da sessão. A pergunta **Qual equipe?** e o erro de um
`REIN_AUTOCOMPACT` inválido escolhem o idioma como o menu. `--help`, os outros erros de linha de comando
e os relatórios dos subcomandos de `rein team` ficam em inglês.

As suas últimas escolhas, inclusive Persona ou Equipe na etapa Começar, são guardadas em `~/.config/rein/last.json`
(`$XDG_CONFIG_HOME` é respeitado) e oferecidas como padrão na próxima vez. Um `last.json` que não seja um objeto
JSON simples é ignorado, como se não existisse.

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
| `REIN_CLAUDE_BIN` | Binário do `claude` a rodar (padrão `claude`) |
| `REIN_REMOTE_CONTROL` | `off` para iniciar as sessões sem Remote Control (ligado por padrão; os membros de equipe nunca o têm) |
| `REIN_AUTOCOMPACT` | Janela de auto-compactação de toda sessão (padrão `256000`; `off` para deixar com o Claude Code); as [janelas próprias](teams.md#janela-de-compactação-por-sessão) de uma equipe valem mais que ela |
| `REIN_HUB` | `off` para iniciar a líder de uma equipe sem o painel do [hub do rein](hub.md#acompanhando-a-equipe-o-hub-do-rein) (ligado por padrão) |
