# Onde o rein guarda os arquivos do projeto

[← rein](README.md) · [English](../en/project-files.md)

**Nesta página**

- [O que nunca muda de lugar](#o-que-nunca-muda-de-lugar)
- [Ignorado até você escolher](#ignorado-até-você-escolher)
- [Compartilhando o `.rein/` pelo git](#compartilhando-o-rein-pelo-git)
- [Numa configuração](#numa-configuração)
- [Escolhendo o modo](#escolhendo-o-modo)
- [Git e `.rein/`](#git-e-rein)
- [Relatórios de pesquisa](#relatórios-de-pesquisa)
- [Specs no git](#specs-no-git)
- [Um board por equipe, ou por projeto](#um-board-por-equipe-ou-por-projeto)
- [Contexto no modo `repo`](#contexto-no-modo-repo)
- [Antes do `git clean`](#antes-do-git-clean)
- [O que o rein cria em `.rein/` e se o git vê](#o-que-o-rein-cria-em-rein-e-se-o-git-vê)

Num projeto git, o rein guarda o que armazena do projeto em `.rein/`, dentro do repositório (`repo`), e o git
ignora essa pasta até você escolher o contrário. Fora do git, ou quando o projeto pede, o rein guarda os
arquivos fora do repositório (`external`):

| Arquivo | `repo` (padrão no git) | `external` |
| --- | --- | --- |
| O seu contexto para este projeto | `.rein/personas/en/` | `~/.config/rein/projects/<key>/personas/en/` |
| As personas deste projeto | `.rein/personas/<lang>/` | `~/.config/rein/projects/<key>/personas/<lang>/` |
| Os ADRs do arquiteto, quando o projeto não guarda os seus | `.rein/adr/` | `~/.config/rein/projects/<key>/adr/` |
| O board de tarefas de uma equipe | `.rein/runs/<run>/board.md` | `~/.local/state/rein/teams/<run>/board.md` |
| O [board do projeto](#um-board-por-equipe-ou-por-projeto), quando as equipes dele compartilham um | `.rein/board/board.md` | `~/.config/rein/projects/<key>/board/board.md` |
| As specs curtas do projeto, compartilhadas pelas equipes dele | `.rein/specs/` | `~/.config/rein/projects/<key>/specs/` |
| Os [relatórios do pesquisador](#relatórios-de-pesquisa), compartilhados pelas equipes e sessões dele | `.rein/research/` | `~/.config/rein/projects/<key>/research/` |
| As [notas da equipe](team-notes.md), compartilhadas pelas equipes dele | `.rein/memory/` | `~/.config/rein/projects/<key>/memory/` |
| Os boards de [runs podadas](team-lifecycle.md#apagar-runs-antigas) | `.rein/boards/<run>.md` | `~/.config/rein/projects/<key>/boards/<run>.md` |
| As suas [equipes salvas](teams.md#onde-as-equipes-ficam-guardadas), num projeto git | `.rein/teams/` | `~/.config/rein/teams/` |
| Os seus [templates de board e de spec](teams.md#a-líder-só-coordena), se você os adiciona | `.rein/templates/` | `.rein/templates/` |

Um projeto que guarda os ADRs em `docs/adr/` continua usando essa pasta nos dois modos.

## O que nunca muda de lugar

O registro, a trava e os arquivos de sessão de uma equipe e o `projects/<key>/project.json` ficam fora do repositório
nos dois modos. Eles guardam estado da máquina, caminhos e o que você já escolheu e já viu. As suas preferências, o registro dos
fatos que você aceitou e o que o rein guarda das revisões também ficam lá. As worktrees dos membros têm
uma [escolha própria](worktrees.md#escolhendo-onde-as-worktrees-ficam), e trocar de modo não as move. Elas ficam fora do
repositório, a menos que você escolha `.rein/worktrees/`.

## Ignorado até você escolher

Antes de qualquer coisa ser gravada em `.rein/`, quando uma sessão abre ali ou o rein
salva um arquivo, o rein escreve o `.rein/.gitignore` (primeira linha `# Written by rein`, depois `*`). O arquivo ignora
a si mesmo também, então fica só na sua máquina. Um `.rein/` ignorado não existe nas worktrees, então os membros leem o
contexto, as personas e as equipes salvas do checkout principal, e o arquiteto salva os ADRs lá.

## Compartilhando o `.rein/` pelo git

`rein project store --no-gitignore` remove esse arquivo e registra, nesta
máquina, que você versiona o `.rein/`; o rein não o escreve de volta. Quando uma equipe começa num projeto sem contexto,
o rein pergunta uma vez, antes da sessão guiada, se o git deve versionar o `.rein/`; o padrão é não.

**Os arquivos privados continuam privados.** O contexto e as personas que o rein guarda fora do repositório podem ser
privados de propósito (`rein context edit <all|persona> --project`, `rein persona new --project`), então onde o git os
veria em `.rein/`, eles só vão com o seu sim. O `rein project store repo`, e o menu **Configurações do projeto**, dizem
quais são os arquivos e perguntam antes; sem terminal, ou de dentro de uma sessão, deixam-nos onde estão e avisam. Os
ADRs vão como sempre. O `rein context promote <all|persona>` compartilha um arquivo de contexto de propósito. Um arquivo
que ficou de fora é oferecido de novo na próxima vez que você rodar `rein project store repo`, inclusive um que uma
troca anterior deixou lá. O contexto e as personas que já estão em `.rein/` e que o git ainda não versiona são citados
pelo `--no-gitignore`: o próximo commit os leva.

**Uma chave, ou um valor do seu `.env`.** O rein nunca faz o git ver um arquivo que tenha o que parece uma chave, ou um
valor do `.env` ou `.env.local` do projeto: o seu próximo `git add` o levaria. Um guardado fora fica fora, e é citado com
a linha. Um que já está em `.rein/` para o `rein project store repo`, o `--no-gitignore` e o `--specs tracked`, citando o
arquivo e a linha, nunca o valor; nada muda até você tirar. O que o git já vê não é mexido. Um `rein project store` que
uma sessão roda procura só chaves.

Os fatos da memória, arquivados também, entram na mesma pergunta, com a linha do que for pessoal. Um fato que fica fora não carrega até ser movido: o `rein memory status` diz quantos são.
Traga-os com `rein project store repo` num terminal, ou leia-os onde estão com `rein project store external`.

**Um repositório que já versiona o `.rein/`.** Um clone ainda não fez nenhuma escolha, então o rein guarda o seu contexto e os
ADRs em `~/.config/rein/projects/<key>/`, imprime uma linha dizendo isso e deixa os arquivos do repositório como
estão. Um repositório não pode escolher por você: rode `rein project store --no-gitignore` para trabalhar no `.rein/` dele.

## Numa configuração

Uma [configuração com o Claude](usage.md#modo-interativo) pergunta onde os arquivos do rein ficam, uma de três:

| Escolha | No plano | O que significa |
|---|---|---|
| No repositório, no git | `files: repo`, `git: yes`, `specs: yes` | A equipe, as instruções, as decisões, as specs e os fatos revisados vão junto com o código: quem pode ler o repositório os lê |
| Na pasta do projeto, escondido do git | `files: repo`, `git: no` | Só nesta máquina, em `.rein/`; apagado junto com a pasta, e não vai num clone |
| Fora do projeto | `files: private` | Só nesta máquina, em `~/.config/rein/projects/<key>/`; nada na pasta do projeto o mostra |

A primeira é a sugerida. Fora de um repositório git só existe a terceira. Os quadros de tarefas, as notas das sessões e
os relatórios de pesquisa ficam fora do git nas três.

A tela do plano sempre diz qual vale e a pasta, também quando o plano não muda nada ali. Antes do seu sim ela cita todo
arquivo que o git vai ver: o que o plano escreve, o que ele move e o que já está em `.rein/` e passa a aparecer. Ela
também diz:

- Um arquivo com uma chave ou um valor do seu `.env`, como acima: a configuração não pode ser aplicada enquanto houver um
  em `.rein/` ou num texto do plano.
- As linhas com algo pessoal, como um endereço de e-mail.
- As linhas de um texto que são iguais às de um texto de fora do projeto (um `CLAUDE.md`, um `AGENTS.md` ou regras numa
  pasta acima, ou os seus), porque esses podem ser de outro cliente. O Claude pode ter dito o mesmo com outras palavras,
  o que o rein não consegue ver.
- Uma equipe salva sua com o mesmo nome, que fica onde está.

Arquivos privados já deixados fora de um projeto que está no git são perguntados de novo.

### O commit

Onde o git vai ver arquivos, uma segunda resposta também os commita no branch em checkout: "Aplicar, commitar estes 4
arquivos no main e iniciar a equipe". É um commit seu, com os seus hooks e a sua assinatura (`--no-verify` nunca é
passado), e a mensagem "Set up rein for this project". O rein nunca faz push.

- Ele leva os arquivos que a tela cita, pelo nome, e as cópias que o plano traz para todos. O que você tinha preparado
  (staged) continua preparado e fora dele.
- Um arquivo citado que o git rastreia e que já tinha mudanças suas não commitadas fica de fora, e a tela diz. Também
  fica o que ganhou uma chave ou um valor do `.env` depois de você ler a tela.
- Um arquivo de instruções que o git ainda não tem, e que o plano reescreve, aparece inteiro.
- O rein não faz commit sem branch em checkout, durante um merge ou um rebase, sem nome ou e-mail configurados no git, com
  um `.env` que ele não consegue ler, ou a partir de um worktree. A tela diz qual é o caso.
- Ele vem depois de tudo escrito e antes de a equipe iniciar, cujos membros trabalham a partir do último commit. Se o git
  recusar, os arquivos continuam escritos, o índice volta como estava, você vê o motivo do git e o início segue. O git tem
  dois minutos.

### Uma equipe rodando

Para mudar onde os arquivos ficam, nenhuma equipe do projeto pode estar rodando. A partir do `rein` ou do `rein setup` a
tela diz "Antes, encerra a equipe app-build", e o rein a para, como o `rein team stop` faz, só depois do seu sim. As conversas dela
ficam: o rein diz a linha `rein team resume` para continuar. "Decidir depois" não para nada. Num `/restart` ou num
`rein team resume`, uma equipe rodando que esteja no caminho é dita, e nada é parado.

## Escolhendo o modo

É a chave `storage` do `.rein/config.json`: `"repo"` ou `"external"`. A falta do
arquivo ou da chave significa `repo` no git e `external` fora dele.

- `rein project store` mostra o modo, se o git ignora o `.rein/`, as configurações de specs e de board, [onde as worktrees ficam](worktrees.md#escolhendo-onde-as-worktrees-ficam) e o que cada lugar guarda.
  `rein project store repo` ou `rein project store external` move os arquivos. Depois diz o que mudou de lugar, o que o git passa a
  ver, como revisar e commitar, e como desfazer.
  `--gitignore` escreve o `.rein/.gitignore` de novo, e `--no-gitignore` o remove. O rein só remove um arquivo
  que ele mesmo escreveu, e nunca edita um `.gitignore` que você escreveu.
- O item **Configurações do projeto** do primeiro passo do menu mostra o modo, o estado do ignore, se o git versiona
  as [specs](#specs-no-git) e qual [board](#um-board-por-equipe-ou-por-projeto) as equipes recebem; Enter muda
  o que você escolher. Quando a única regra de ignore está nesta máquina, ele diz isso e oferece escrever o
  `.rein/.gitignore`. Ele não aparece fora de um projeto.

Trocar de modo move o contexto, as personas do projeto, os ADRs, as specs, as notas da equipe, os relatórios de pesquisa, os boards arquivados e o board do projeto: ele copia cada arquivo, confere a
cópia e só então apaga o original. Uma persona que o git versiona fica no repositório. Ele recusa e não move nada quando já existe um arquivo no
destino (juntar dois arquivos é uma edição manual), e enquanto outra equipe do projeto está rodando (`rein team
stop <run>` primeiro). A líder pode pedir uma troca de dentro da própria equipe: as specs, as notas da equipe, os relatórios de pesquisa e o board do projeto
então ficam onde estão até você rodar o comando de novo com a equipe parada. Uma equipe iniciada antes de uma troca mantém o próprio board e as próprias specs onde estavam.
Os [logs](logs.md) não mudam de lugar.
O rein também recusa escrever através de um link simbólico dentro do `.rein/`, e nunca lê um
arquivo de contexto, uma persona ou uma equipe do `.rein/` através de um (ele pula o arquivo e diz por quê), porque um repositório
pode ter um link commitado que aponta para um arquivo privado.

## Git e `.rein/`

Enquanto ignorado, o `.rein/` inteiro fica de fora, incluindo equipes salvas, personas e templates. Um
arquivo que o git já versiona continua versionado: `--gitignore` os lista e manda você rodar
`git rm -r --cached .rein`; o rein não mexe no seu índice. Os boards das equipes em `.rein/runs/` e
`.rein/boards/`, o board do projeto em `.rein/board/`, as notas da equipe em `.rein/memory/`, os relatórios de pesquisa em `.rein/research/` e as specs em `.rein/specs/`
([a menos que você as versione](#specs-no-git)) têm o próprio `.gitignore`: o git os deixa de fora, com o
`.rein/` versionado ou não. A única exceção são os [fatos revisados da memória](team-notes.md#os-fatos-e-o-git), que o
git vê onde vê o `.rein/`; o `--no-gitignore` então diz quais deles têm um dado pessoal. Uma dessas pastas sem
`.gitignore` ganha o do rein antes de o `.rein/` aparecer. Se um repositório traz ali um `.gitignore` que deixa arquivos
passarem, o rein mantém esses arquivos nas suas pastas privadas e avisa.

## Relatórios de pesquisa

O [pesquisador](personas.md) escreve cada relatório na pasta de pesquisa do projeto, como
`YYYY-MM-DD-<assunto>.md`: a pergunta, a resposta curta, os achados com fontes e datas e o que não foi
verificado. É o único arquivo que a persona escreve. O rein faz a pasta e o `.gitignore` dela quando uma sessão
abre com o pesquisador, e diz à líder e aos membros de uma equipe onde ela fica. O git nunca a vê, e o `rein
project store` diz onde ela está e quantos arquivos guarda. Arquivos que um repositório commitou ali ficam onde
estão quando você troca de modo. Um membro opencode não consegue escrever ali, então entrega o relatório na
mensagem.

## Specs no git

O git não vê as specs até você pedir: `rein project store --specs tracked` faz o git versionar o `.rein/specs/`,
enquanto o resto do `.rein/` continua como está, e `--specs ignored` volta atrás. Isso exige duas coisas, para que um
repositório não possa escolher por você: `"specs": "tracked"` no `.rein/config.json` e a sua escolha nesta
máquina. O comando registra as duas, assim como o item `Specs no git` em **Configurações do projeto**. Ele é recusado fora do git, no modo `external`, enquanto outra equipe do
projeto está rodando, e quando uma regra que você escreveu esconde o `.rein/`: o rein cita a regra e não muda nada.

O rein faz o git vê-las adicionando `!specs/` ao próprio `.rein/.gitignore` e apagando o
`.rein/specs/.gitignore`. Ele nunca edita um `.gitignore` sem a primeira linha `# Written by rein`.

Numa equipe, o pm faz o commit de cada spec quando ela está pronta, no checkout principal e só desse arquivo, para que a branch
base possa avançar enquanto os membros trabalham. Specs commitadas não contam como um repositório que versiona o `.rein/`.
Voltar para `ignored`, ou trocar para `external`, as deixa no índice do git: rode
`git rm --cached -r .rein/specs` e faça o commit.

## Um board por equipe, ou por projeto

Por padrão, cada equipe tem o próprio board de tarefas. `rein project store --board project` faz as equipes do projeto
compartilharem um só: ele permanece entre as runs, os IDs de tarefas e decisões continuam, e podar uma run o preserva.
`--board run` volta ao padrão, e **Configurações do projeto** também alterna. É a chave `board` do `.rein/config.json`, e vale para as equipes iniciadas
a partir daí. É recusado enquanto outra equipe do projeto está rodando.

Só uma equipe em execução usa o board do projeto por vez:

- Uma equipe iniciada enquanto outra está nele recebe um board próprio, e o rein diz qual e onde. O início
  não é bloqueado.
- Retomar uma equipe que tinha o board do projeto, enquanto outra está nele, é recusado: pare essa primeiro.

## Contexto no modo `repo`

A líder não escreve contexto: as configurações dela recusam uma edição nas pastas de persona. Uma sessão guiada (`rein context new`)
grava os arquivos onde o `rein project store` manda, e o rein pergunta se você mantém cada um. Quando o git versiona o `.rein/`,
revise os arquivos antes de fazer o commit deles.

## Antes do `git clean`

Não rode `git clean -x` no checkout principal enquanto você usa o `.rein/`: ele apaga o contexto, os
ADRs, os boards, as notas da equipe, os relatórios de pesquisa e as specs ignorados que estão ali, e, com `-ff`, as
[worktrees em `.rein/worktrees/`](worktrees.md#escolhendo-onde-as-worktrees-ficam), com o trabalho que há nelas.
`rein team prune` apaga a pasta de uma run em `.rein/runs/` junto com a run; as specs e os
boards arquivados ficam.

## O que o rein cria em `.rein/` e se o git vê

O git não vê nada disso por padrão. Num repositório git, o rein também escreve alguns arquivos em `.claude/`: veja
[os arquivos da memória no seu repositório](team-notes.md#os-arquivos-da-memória-no-seu-repositório).
Quanto ao `.rein/`: o rein escreve o `.rein/.gitignore` (que ignora tudo na pasta) antes de fazer o
primeiro arquivo ali, então uma pasta que aparece depois, como `personas/`, também fica coberta. Um teste faz cada
item abaixo num repositório git novo e confere que o `git status` fica vazio e que o git aponta um `.gitignore` do `.rein/` como a regra.

| O quê | Feito por | Onde | O git vê |
| --- | --- | --- | --- |
| Contexto do projeto | `rein context new`, `edit`, `promote` | `.rein/personas/en/` (modo `repo`, ou `--repo`) | Não |
| Seu contexto privado do projeto | `rein context new --project`, `edit --project` | `~/.config/rein/projects/<chave>/personas/en/` | Não está no repositório |
| Personas do projeto | `rein persona new --repo` (ou sem flag no modo `repo`), `rein --persona-creator` | `.rein/personas/<idioma>/` | Não |
| Suas personas privadas do projeto | `rein persona new --project` (ou sem flag no modo `external`) | `~/.config/rein/projects/<chave>/personas/<idioma>/` | Não está no repositório |
| Equipes salvas do projeto | `rein team ... --save --project` | `.rein/teams/` | Não |
| ADRs do arquiteto | a persona architect | `.rein/adr/` (modo `repo`) | Não |
| [Notas da equipe](team-notes.md) e o índice delas | `write_note`, `rein note` | `.rein/memory/`, com o próprio `.gitignore` (modo `repo`) | Não |
| [Fatos revisados](team-notes.md#os-fatos-e-a-revisão) e o índice deles | [`rein memory curate`](team-notes.md#os-fatos-e-a-revisão), também sozinho | `.rein/memory/facts/`, `archive/` e `INDEX.md` (modo `repo`) | Só quando você versiona o `.rein/` |
| [Relatórios de pesquisa](#relatórios-de-pesquisa) | uma sessão do pesquisador | `.rein/research/`, com o próprio `.gitignore` (modo `repo`) | Não |
| Specs, board do projeto, boards arquivados | a líder de uma equipe, `rein team prune` | `.rein/specs/`, `.rein/board/`, `.rein/boards/`: cada uma também tem um `.gitignore` próprio | Não |
| O board de uma run | `rein team` | `.rein/runs/<run>/` (modo `repo`), com `.gitignore` próprio | Não |
| Templates de board e de spec | você | `.rein/templates/` nos dois modos | Não |
| As worktrees dos membros, [a menos que fiquem em outro lugar](worktrees.md#o-lugar-padrão) | `rein team` | `.rein/worktrees/`, com o seu próprio `.gitignore` | Não |
| A escolha de armazenamento | `rein project store` | `.rein/config.json` | Não, a menos que o seu repositório o versione |
| [Logs](logs.md) | comandos e sessões do `rein` | `.rein/logs/` (modo `repo`), com o próprio `.gitignore` | Não |

No modo `external`, os templates e as equipes do projeto continuam em `.rein/`, então o rein ainda escreve o
`.rein/.gitignore` quando uma sessão começa num projeto que tem `.rein/`. Fora do git não há
o que ignorar. Dois casos aparecem no git de propósito: você escolheu versionar o `.rein/` (`rein project store --no-gitignore`),
e as specs quando você escolheu que o git as versione.
