# Personas

[← rein](README.md) · [English](../en/personas.md)

**Nesta página**

- [Personas embutidas](#personas-embutidas)
- [Suas próprias personas](#suas-próprias-personas)
- [Por que `--append-system-prompt`](#por-que---append-system-prompt)

## Personas embutidas

Personas embutidas. Cada uma é um texto em inglês: clique em `en` para ler o texto exato que o rein anexa ao prompt de sistema do Claude. Um prompt orienta um modelo, então o rein o mantém em inglês qualquer que seja o seu idioma ([ADR 0016](../adr/0016-prompts-in-english.md)). Para ler uma persona no seu idioma, veja [Uma cópia para ler](#uma-cópia-para-ler).

Depois do texto da persona, o rein acrescenta uma regra para toda persona, inclusive as suas: dê nome às coisas em vez de
usar siglas ou IDs de tarefa, e explique as que usar ([texto, em inglês](../../blocks/en/writing.md)).

| Flag | Papel | Modelo · effort | Prompt |
| --- | --- | --- | --- |
| `--architect` | Desenha antes de codar: requisitos, um design recomendado com trade-offs, ADRs | opus · medium | [en](../../personas/en/architect.md) |
| `--reviewer` | Revisão de código focada em bugs reais, segurança e regressões, cada um com evidência `file:line` | opus · medium | [en](../../personas/en/reviewer.md) |
| `--debugger` | Primeiro a causa raiz: reproduz, ordena hipóteses, reúne evidência, escreve o teste de regressão | opus · medium | [en](../../personas/en/debugger.md) |
| `--pm` | Transforma um pedido em problema, escopo, critérios de aceite e tarefas pequenas; mantém o board de tarefas de uma equipe e uma spec curta por item; escreve specs EARS completas quando você pede | opus · medium | [en](../../personas/en/pm.md) |
| `--researcher` | Responde a uma pergunta com evidência citada do código, de docs e da web, dividindo o trabalho entre subagentes em paralelo; nunca muda código | opus · medium | [en](../../personas/en/researcher.md) |
| `--developer` | Implementa funcionalidades e correções de ponta a ponta, com testes, seguindo as convenções do projeto; tem modos para mudanças no servidor, na UI e refatoração | sonnet · high | [en](../../personas/en/developer.md) |
| `--tester` | Escreve e roda testes que pegam bugs reais; reporta falhas com reprodução | sonnet · high | [en](../../personas/en/tester.md) |
| `--devops` | Build, CI/CD, containers e infraestrutura como código; o integrador de uma equipe (commit, push, release); nenhum deploy sem aprovação | sonnet · high | [en](../../personas/en/devops.md) |
| `--tech-writer` | READMEs, guias, docs de API e changelogs, conferidos rodando cada exemplo | sonnet · high | [en](../../personas/en/tech-writer.md) |
| `--security` | Encontra vulnerabilidades exploráveis com evidência e as corrige com testes | opus · medium | [en](../../personas/en/security.md) |
| `--game-designer` | Decide regras, loop principal, balanceamento, fases e escopo e mantém o documento de design; não escreve o código do jogo | opus · medium | [en](../../personas/en/game-designer.md) |
| `--gameplay-developer` | Mecânicas, física, controle do jogador, câmera e cenas de gameplay, em qualquer engine; mede cada comportamento num teste de simulação ou no jogo rodando | sonnet · high | [en](../../personas/en/gameplay-developer.md) |
| `--technical-artist` | Direção visual, shaders, partículas, animação, interface do jogo e pipeline de assets; pede a arte que não dá para fazer com código e texto | sonnet · high | [en](../../personas/en/technical-artist.md) |
| `--3d-artist` | Modelos 3D, personagens, rigs, cenas, renders, peças CAD e arquivos de impressão, feitos com scripts e medidos depois de exportar; diz onde o resultado fica abaixo da qualidade pedida | sonnet · high | [en](../../personas/en/3d-artist.md) |
| `--audio-designer` | Efeitos sonoros, música adaptativa, mixagem e integração; pede as gravações que não consegue fazer e que alguém escute | sonnet · high | [en](../../personas/en/audio-designer.md) |
| `--persona-creator` | Lê o projeto, entrevista você com o diálogo de perguntas do Claude e escreve um novo arquivo de persona | opus · medium | [en](../../personas/en/persona-creator.md) |
| `--lead` | Lidera uma equipe do rein: planeja, delega, acompanha e decide, deixa o código do produto aos membros; sozinha, é um guia do rein | opus · medium | [en](../../personas/en/lead.md) |

As personas que pensam (architect, reviewer, debugger, pm, researcher, game-designer) planejam, investigam e julgam; as personas
que executam (developer, gameplay-developer, tester, devops, tech-writer, security, technical-artist, 3d-artist, audio-designer) mudam o projeto e reportam o que mudaram e
como verificaram, o que as torna bons membros de equipe. A líder só coordena (veja
[A líder só coordena](teams.md#a-líder-só-coordena)).

Mais um arquivo, [memory-curator](../../personas/en/memory-curator.md), não é membro nem sessão: o rein o roda sozinho
para cuidar da [memória do projeto](team-notes.md#o-curador).

As personas são divididas pelo modo de trabalhar, não pelo assunto. O developer cobre trabalho no servidor, na UI e
refatoração, com uma seção curta para cada modo, e o pm escreve specs EARS (lendo antes
[guides/en/ears-specs.md](../../guides/en/ears-specs.md)) quando você pede specs. O contexto
do próprio projeto diz qual stack você usa.
Três das personas de jogo (game-designer, technical-artist e audio-designer) são a exceção, porque decidem
coisas que nenhuma outra decide: regras do jogo, visual e som. A engine e o gênero ficam no contexto do
projeto. O 3d-artist é outra exceção, em jogos e fora deles: um modelo se confere medindo e olhando, não
rodando código. Ele entrega o arquivo validado ao technical-artist, que cuida de como ele aparece na engine. O gameplay-developer escreve código como o developer, mas o prova
simulando e medindo, e permite que uma equipe faça o gameplay e o resto do jogo em paralelo.

> **Nomes removidos.** `--backend`, `--frontend` e `--refactorer` (use `--developer`), `--sdd`
> (use `--pm` e peça specs) e `--coordinator` (use `--lead`) deixaram de existir desde a 0.18.
> `rein --persona sdd` falha com `Unknown persona "sdd"`, `rein --sdd` é passado ao `claude` como
> qualquer outra flag que o rein não conhece, e `rein team --coordinator` falha com `Unknown option
> --coordinator`. Um arquivo de persona seu com um desses nomes ainda funciona, como qualquer
> [persona sua](#suas-próprias-personas).

Toda persona segue o mesmo método, montado a partir da orientação de prompting da Anthropic e de pesquisas recentes sobre
prompting com persona: uma identidade de uma linha sem alegar especialidade, depois foco e passagens de bastão,
princípios com os seus motivos, um fluxo de trabalho que cita os métodos comprovados da disciplina (OWASP, ISTQB, Fowler, Diátaxis,
ADRs, WCAG e outros), uma definição de pronto, regras de autonomia e um formato de relatório fixo. Veja
[docs/persona-methodology.md](../persona-methodology.md) (em inglês).

As personas também usam as ferramentas do próprio Claude Code. Toda persona embutida, exceto a persona-creator, inclui a
[orientação de subagentes](../../blocks/en/claude-code.md) do rein: delegar buscas amplas e leituras longas a subagentes, rodar
as buscas em haiku (`model: haiku`, já que o agente Explore do Claude Code roda, se não, no modelo
da sessão) e trabalhar inline quando a tarefa leva poucas chamadas de ferramenta. Três personas rodam uma skill de revisão por
conta própria, sem perguntar: o reviewer `/code-review` (de `low` até `high`, nunca `--fix` nem `--comment`),
a persona security `/security-review` (só em trabalho commitado em uma branch, e quando `origin/HEAD` existe) e o
developer `/simplify` (depois da própria passada, só quando toda mudança não commitada é dele). Essas skills acrescentam tokens a uma revisão, enquanto buscas em haiku custam menos que no modelo da sessão.

Com `--lang <tag>` ou `--pt` (ou `REIN_LANG`), o rein acrescenta uma linha dizendo ao Claude para responder a você nesse idioma. O texto da persona continua em inglês.

### Uma cópia para ler

Uma tradução de persona é para você ler, nunca para um modelo. Peça uma:

```sh
rein persona copy developer reviewer --lang pt-BR   # uma sessão do persona-creator escreve as cópias
```

`--lang` vale, por padrão, o idioma da sessão (`--pt`, `REIN_LANG`); em inglês não há o que copiar, e só personas embutidas podem ser copiadas. A cópia vai para `~/.config/rein/copies/<idioma>/personas/<nome>.md` (`$XDG_CONFIG_HOME` é respeitado), ao lado de `personas/` e não dentro dela, então nenhum carregador a lê. A sessão pode escrever só esses arquivos, com a mesma proteção do `rein context new`. Depois o rein confere cada cópia atrás de caracteres que você não vê, apaga a que tiver algum e escreve ele mesmo a primeira linha:

```
<!-- rein copy of personas/en/developer.md; source sha256 b1663e14f2d6; 2026-12-16; translated by a model; it may differ from what is sent -->
```

A cópia é a tradução de um modelo: pode diferir do texto que o rein envia e não prova nada sobre ele. O arquivo em inglês é o que um modelo lê. Quando o arquivo em inglês muda, `rein --list` marca a persona com `(cópia pt-BR desatualizada)`; o rein nunca reescreve uma cópia sozinho, então rode o comando de novo. A cópia de um arquivo de contexto é feita do mesmo jeito, no fim de [`rein context new`](project-context.md#uma-cópia-para-ler). O menu ainda não oferece cópia.

## Suas próprias personas

As personas vêm em quatro camadas; uma camada posterior substitui uma persona com o mesmo nome e idioma:

1. **Embutida**, que vem com o rein.
2. **Usuário**: `~/.config/rein/personas/<lang>/<name>.md`, sua em todo projeto (`$XDG_CONFIG_HOME` é respeitado).
3. **Privada do projeto**: `~/.config/rein/projects/<key>/personas/<lang>/<name>.md`, sua neste projeto, fora do repositório.
4. **Projeto**: `.rein/personas/<lang>/<name>.md` na raiz do projeto, compartilhada com a equipe pelo
   repositório quando o git rastreia o `.rein/` (veja [Onde o rein guarda os arquivos do projeto](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto)). A raiz do projeto é a pasta mais próxima com `.rein/`, ou então a raiz do git, ou então a
   pasta atual.

O nome do arquivo vira a flag, e o arquivo o declara como `name:`. `rein --list` e o menu marcam as
personas que não são embutidas com `(user)` ou `(project)`, e o rein mostra o caminho sempre que usa uma persona de projeto. Se uma persona não existe no
idioma pedido nem em outra variante dele (`pt-PT` → `pt-BR`), o rein usa a em inglês e avisa
isso. As personas embutidas são só em inglês, então nunca avisam.

Para contar a uma persona que já existe como é este projeto, em vez de escrever uma nova, use
[`rein context new <persona>`](project-context.md#editar-e-gerenciar-os-arquivos).

```sh
rein persona new                 # o Claude lê o projeto, pergunta e escreve a persona
rein persona new data-analyst    # com o nome já escolhido
rein persona new --global        # sua, em todos os projetos (--project: sua neste projeto; --repo: a do repositório)
```

Sem flag, a persona vai para onde o projeto guarda os arquivos quando você está num projeto (repositório git ou pasta
com `.rein/`): `.rein/personas`, ou a sua pasta privada do projeto quando ele os guarda fora. Senão vai para as suas personas (`~/.config/rein/personas`). É o mesmo lugar toda vez, numa mesma pasta. O rein escolhe a pasta e avisa o Claude, então ele não pergunta onde salvar. O Claude escreve
o arquivo em inglês (`en/<nome>.md`) e termina dizendo como testar (`rein --list`, depois `rein --<nome>`). O git ignora o
`.rein/` por padrão, então uma persona de projeto fica só na sua máquina até você mandar o git rastrear. A sessão
começa em modo `default`, não em yolo, porque lê texto que pode vir de outros; `--mode <modo>` muda isso, e o modo escolhido vale. O rein avisa o que ele deixa sem proteção, e o Remote Control fica desligado ([O modo é seu](project-context.md#editar-e-gerenciar-os-arquivos)).
A sessão tem a mesma proteção do `rein context new`: um hook deixa escrever só os arquivos de persona da pasta (o nome que você deu, ou qualquer nome de persona na pasta `en`), e as configurações do próprio projeto não valem nela. Ela nunca sobrescreve um arquivo de persona que já existia antes da sessão (o mantenedor do próprio projeto, abaixo, é a única exceção, e só depois do seu sim): edite esse arquivo à mão. Um arquivo que a própria sessão escreveu continua editável nela. O menu tem o mesmo como **Persona nova**.

Depois da sessão o rein mostra o que foi escrito, como faz com os arquivos de contexto: um caractere incomum é recusado, o rein diz em palavras simples o que dão as linhas `model`, `effort`, `workspace` e de faixas, como "Numa equipe, ela trabalha na sua pasta. Sozinha, sempre na sua pasta. Modelo opus, esforço medium." (uma parte mudada é marcada, e a mudança de uma pasta própria para a sua é destacada), um campo que o rein não consegue usar é um erro, e manter é um "não" a menos que você responda `y`.

### Um mantenedor para o projeto

No fim da sessão guiada de contexto, e no `rein persona new` sem nome, num projeto, o Claude pode perguntar uma vez: "Criar também um mantenedor para este projeto?" Um mantenedor é uma sessão que leva uma mudança do código até um CI verde, para trabalho solo. O Claude preenche só o que viu no projeto (os comandos de verificação do manifesto e do CI, os passos de release, o estilo de commit) e escreve `.rein/personas/en/maintainer.md`, com `model: opus` e `effort: medium`, salvo se você escolher outra coisa, e o `workspace` conforme o projeto usa o git: `main` onde commita na branch principal, `worktree` onde trabalha por branch e pull request. O Claude diz isso em meia linha, e a revisão diz de novo. Sozinho, ele roda no seu checkout, diga o que o `workspace` disser, e usa o git como mostram as instruções do projeto ou, sem elas, o histórico. O Claude pergunta o que o mantenedor deve perguntar a você antes (push, release, deploy, apagar, migrar, mudar permissões do CI), sem nada marcado, e escreve o que sobra sob `## Ask the user before`. A revisão mostra essa lista sozinha, antes do arquivo, e diz que o mantenedor faz sem perguntar tudo o que não está nela. Ela só é oferecida no modo `default` (em que o Bash pergunta antes de escrever), e não quando `.rein/personas` é ou tem um link. Um "não" não fica gravado. Um mantenedor que o projeto já tem nunca é substituído: o Claude mostra o que mudaria e só escreve depois do seu sim, e a revisão mostra de novo.

Você também pode abrir `rein --persona-creator` e dizer onde a persona vai. Ele olha o projeto atual e as
personas que você já tem, pergunta o que você precisa pelo diálogo de perguntas do Claude, mostra um rascunho e
escreve o arquivo na camada de usuário ou de projeto, seguindo o
[método das personas](../../docs/persona-methodology.md) (em inglês).

> Uma persona de projeto é uma instrução vinda do repositório, como o `CLAUDE.md` dele, e o rein roda em modo yolo
> por padrão. Em repositórios em que você não confia, confira o `.rein/personas` ou use `--safe`.

Um arquivo de persona, aqui `en/dba.md`:

```markdown
---
name: dba
description: Shown by rein --list and in the menu
model: sonnet
effort: high
tier-low: sonnet medium
tier-high: opus high
workspace: worktree
---
Tudo depois do frontmatter é anexado ao prompt de sistema do Claude.
```

`name:` é obrigatório e é o nome do arquivo sem `.md`. O rein não carrega um arquivo, e diz o motivo no
stderr toda vez que roda, quando:

- `name:` está ausente, ou não é o nome do arquivo;
- o nome não são letras minúsculas, números e hífens, começando por uma letra ou um número;
- o nome é uma flag do rein (`help`, `interactive`, `lang`, `last`, `list`, `mode`, `no-env`, `no-translate`, `persona`,
  `plain`, `print-cmd`, `profile`, `pt`, `safe`, `translate`, `version`, `with-my-setup`) ou do Claude Code, que o rein repassa (como
  `model`, `permission-mode`, `settings` ou `add-dir`, e as flags que a ajuda dele não mostra). O rein conhece as flags do
  Claude Code 2.1.358: uma que uma versão posterior acrescente ainda pode ser nome de persona até o rein ser atualizado;
- não há prompt depois do frontmatter.

Um arquivo recusado assim não substitui nada: a persona de mesmo nome e idioma em uma camada anterior
continua valendo.

`model:` e `effort:` são opcionais e definem o modelo e o effort padrão da persona, que
[as suas escolhas substituem](usage.md#modelo-e-effort):

| Campo | Valores |
| --- | --- |
| `model` | Um alias do Claude Code (`opus`, `sonnet`, `haiku`, `opusplan`) ou um id de modelo completo (`claude-opus-5-6`, com `[1m]` se você quiser). O rein não confere o nome; o Claude Code confere quando a sessão começa. |
| `effort` | `low`, `medium`, `high`, `xhigh` ou `max`. |
| qualquer um | `default`: sem padrão, então vale o do Claude Code. |
| `workspace` | Em uma equipe em um repositório git: `worktree` (padrão, o membro ganha a sua própria [git worktree](worktrees.md#onde-os-membros-trabalham-git-worktrees)) ou `main` (ele trabalha no seu checkout). Não tem efeito numa sessão avulsa nem numa equipe sem worktrees. Qualquer outro valor é ignorado com um aviso, e vale o padrão. |

`tier-low:` e `tier-high:` também são opcionais, e dizem com o que a persona roda no [tier de custo](usage.md#tiers-de-custo)
low ou high de uma equipe: um modelo e um effort em uma linha, cada um como na tabela acima. O `medium` não tem
linha própria, pois é o `model:`/`effort:`, e um tier sem linha usa esses.

Como o padrão de uma persona é encontrado:

- **Um arquivo com o nome de uma embutida não é uma persona.** Um arquivo com o nome de uma persona do rein (ou `all`) é um
  [complemento](project-context.md#contexto-do-projeto) em texto puro que soma a ela, e o rein nunca deixa que ele substitua a embutida ou esconda o
  modelo dela. Para mudar as regras ou o modelo de uma embutida, escreva uma persona com outro nome. Toda outra persona vale por si: ela substitui
  uma anterior de mesmo nome e idioma, frontmatter incluído, então um `en/my-architect.md` de usuário sem `model:` roda no padrão do Claude Code, não em opus.
- **Os idiomas caem para o inglês, campo a campo.** Um arquivo `pt-BR` sem `model:` usa o `model:` da
  persona `en` de mesmo nome (a que `rein --list` mostra); `model: default` no arquivo `pt-BR` impede
  isso.
- **Um valor errado é ignorado com um aviso,** e a sessão começa mesmo assim:
  `rein: <path>: invalid effort "turbo" (expected low, medium, high, xhigh, max); ignoring it`.
  `rein --list` marca essa persona com `⚠`. Uma linha `tier-*:` com uma metade errada é ignorada por inteiro, e
  esse tier usa `model:`/`effort:`.

`rein --list` mostra o modelo·effort de cada [tier de custo](usage.md#tiers-de-custo) (uma sessão avulsa usa `medium`)
e onde trabalha um membro de equipe com a persona; `-` significa nenhum. Cada coluna só aparece quando alguma persona
a declara:

```text
                                         low            medium       high         workspace
  --architect        [en, pt-BR] (user)  -              -            -            worktree      My architect
  --debugger         [en, pt-BR]         sonnet·high    opus·medium  opus·high    worktree      Debugger - finds the root cause …
  --mine             [en] (user)         sonnet·-       sonnet·-     sonnet·-     worktree   ⚠  My persona
```

O texto de uma persona pode usar placeholders que o rein preenche ao iniciar: `{{USER_PERSONA_DIR}}`,
`{{PROJECT_PERSONA_DIR}}`, `{{PERSONAS}}` (as personas que existem, com os seus idiomas, camadas,
modelo e effort padrão, e descrições), `{{CLAUDE_CODE}}` (a orientação do rein sobre quando delegar a
subagentes e quando trabalhar inline, de [`blocks/en/claude-code.md`](../../blocks/en/claude-code.md)), `{{EARS_GUIDE}}` (o caminho do guia de specs EARS,
[`guides/en/ears-specs.md`](../../guides/en/ears-specs.md)), `{{ADR_DIR}}` (a
pasta do próprio projeto para ADRs, veja [Onde o rein guarda os arquivos do projeto](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto)), `{{BOARD}}` e `{{SPECS_DIR}}` (o
arquivo de board da equipe e a pasta de specs do projeto, como a run os registra; fora de uma
equipe, uma descrição simples), `{{SPEC_TEMPLATE}}` (o caminho do template de spec curta, veja
[Equipes](teams.md#a-líder-só-coordena)), e, para a líder, `{{TEAM}}` e
`{{REIN_MANUAL}}`.

## Por que `--append-system-prompt`

Uma persona é anexada ao prompt de sistema do próprio Claude Code em vez de substituí-lo. O rein a passa num
arquivo, com `--append-system-prompt-file`, que anexa do mesmo jeito (veja [Uso](usage.md#uso)):

- **Não `--system-prompt`:** substituir o prompt tiraria as instruções embutidas do Claude Code para as suas
  ferramentas, edição, git e segurança. Anexar mantém tudo isso e muda só a postura.
- **Não uma primeira mensagem:** o prompt de sistema pesa mais, dura a sessão inteira e sobrevive à
  compactação de contexto; o rein o envia de novo quando você retoma com `--last`, `--continue`, `--resume` ou o
  menu, com os seus arquivos de contexto como estão agora (`--system-prompt-snapshot off`, quando o seu Claude Code
  o tem). Trocar de conversa com `/resume` dentro de uma sessão mantém o prompt com que essa sessão começou.
- **Não o `CLAUDE.md`:** o `CLAUDE.md` vale para o projeto inteiro. Uma persona é por sessão, então um
  architect e um reviewer podem rodar lado a lado no mesmo repositório, com o `CLAUDE.md` valendo ainda
  para os dois e sem mexer em nenhum arquivo do projeto.

Anexar não consegue remover nada do prompt padrão, então as personas devem mudar o modo como o Claude trabalha
em vez de contradizer as regras do próprio Claude Code.
