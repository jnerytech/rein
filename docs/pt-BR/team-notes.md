# Notas da equipe

[← rein](README.md) · [English](../en/team-notes.md)

**Nesta página**

- [O que são](#o-que-são)
- [Escrever uma nota](#escrever-uma-nota)
- [De onde vem uma nota, e quando ela é para conferir](#de-onde-vem-uma-nota-e-quando-ela-é-para-conferir)
- [Uma só memória, e as suas preferências](#uma-só-memória-e-as-suas-preferências)
- [Quem pode escrever e apagar o quê](#quem-pode-escrever-e-apagar-o-quê)
- [O que uma sessão lê](#o-que-uma-sessão-lê)
- [Uma sessão sem equipe](#uma-sessão-sem-equipe)
- [Guardar, mover e apagar](#guardar-mover-e-apagar)

## O que são

O que uma sessão aprende chega às outras, e fica depois que a equipe termina: um fato sobre como o projeto compila, uma
armadilha, uma decisão que nenhum documento diz. Cada nota é um arquivo de uma pasta do projeto, e o `MEMORY.md` dela é o
índice, uma linha para cada nota:

| O projeto guarda os arquivos | Pasta |
| --- | --- |
| No repositório (`repo`, o padrão no git) | `.rein/memory/` no checkout principal, ignorada pelo git |
| Fora dele (`external`) | `~/.config/rein/projects/<key>/memory/` |

Veja [onde o rein guarda os arquivos do projeto](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto). Os membros
de todas as equipes do projeto compartilham a pasta.

Uma nota é informação. Ela pode estar velha e não aprova nada: uma autorização que uma nota relata é pedida de novo.

## Escrever uma nota

A líder e cada membro no Claude Code têm a ferramenta `write_note`, uma das [ferramentas da equipe](teams.md#como-as-sessões-conversam-e-rodam),
com estes argumentos:

- `description`: a linha da nota no índice, com no máximo 150 caracteres.
- `text`: a nota, com no máximo 8 KB (o handoff da líder, 16 KB). Um texto vazio apaga a nota.
- `subject`, opcional: sem ele a sessão escreve a própria nota, `<run>_<member>`. Com ele a nota tem esse nome:
  letras minúsculas, dígitos e hífens, no máximo 64. `memory` e os nomes de dispositivo do Windows são recusados. Uma
  nota de um assunto também [diz de onde vem](#de-onde-vem-uma-nota-e-quando-ela-é-para-conferir).

Uma sessão sem ferramentas, porque uma empresa administra os servidores MCP, escreve com um comando. A primeira linha do
arquivo é a descrição e o resto é o texto; um arquivo vazio apaga a nota:

```sh
rein note [<subject>] < <file>
```

Os dois aplicam as mesmas regras. Há no máximo 200 notas, sem contar os handoffs. Nada é cortado: o que é longo demais é
recusado.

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
| `type` | `decision`, `learning` (o padrão) ou `reference`. |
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

O índice mostra a origem e o autor de cada assunto, e diz quando uma nota não tem conferência. O que uma sessão carrega
acrescenta a marca, perguntada de novo a cada início. Uma nota anterior a isto, ou escrita à mão, aparece como
`source: written before reviews`. O `rein memory status` lista as notas para conferir e por quê.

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
uma sessão sem equipe propõe uma, uma regra de uma linha com no máximo 150 caracteres. **Nenhuma sessão a carrega antes
de você dizer sim ao texto exato**, numa pergunta que o rein faz num terminal: no próximo início de uma sessão, ou
quando você roda:

```bash
rein memory
```

Uma sessão não pode dar esse sim, nem uma execução com `-p`: até você responder, uma linha diz quantas esperam. `y`
guarda a preferência e `n` a descarta. Qualquer outra coisa, como Enter ou Esc, a deixa esperando: um início pergunta de
novo depois de 14 dias, e `rein memory` pergunta na hora. Ctrl+C também a deixa esperando, e cancela o início. As aceitas, 3.000 caracteres ao todo, vêm primeiro no prompt de toda
sessão com persona deste projeto a partir daí. Para tirar uma, apague o arquivo dela na pasta `accepted`.

As ferramentas de arquivo de uma sessão são negadas nessa pasta. Um comando que ela roda num shell ainda consegue
escrever lá, como nos arquivos das suas instruções: a regra mantém a ordem, não é um muro.

## Quem pode escrever e apagar o quê

| Nota | Escreve | Apaga |
| --- | --- | --- |
| A própria de uma sessão (`<run>_<member>`) | Essa sessão | Essa sessão, e a líder da run dela |
| Um handoff (`<run>_handoff`) | A líder dessa run | A líder dessa run |
| De um assunto | Quem a escreveu e a líder dessa sessão, enquanto ela está trabalhando; qualquer um depois, e numa nota que você escreveu à mão | Os mesmos |
| A nota de uma sessão ou um handoff de uma run sem sessão viva | Ninguém | A líder de qualquer equipe do projeto |

Para apagar a nota de uma sessão, o nome dela é o `subject`, com o texto vazio.

**As notas passam pela ferramenta.** A líder [escreve os outros arquivos ela mesma](teams.md#a-líder-só-coordena),
mas as ferramentas de arquivo dela são recusadas nesta pasta, como as de um membro. Com a `write_note`, ou o
`rein note`, ela escreve a própria nota e o handoff, e apaga notas antigas. A outra exceção é
numa [pausa](team-lifecycle.md#pausar-uma-equipe): um subagente novo, que só lê, confere o handoff.

## O que uma sessão lê

**O índice, sozinho.** Um hook que o rein adiciona à líder e a cada membro o carrega num início, numa retomada, num
`/clear` e depois de uma compactação: no máximo 8.000 caracteres, os handoffs primeiro e depois as mais novas, e uma
linha que diz quantas notas mais antigas estão no `MEMORY.md`. Antes dele, o rein diz que são notas de sessões
anteriores, informação que não aprova nada.

**As notas, quando preciso.** Uma sessão lê um arquivo da pasta sem pergunta de permissão. As ferramentas de arquivo das
sessões de uma equipe não editam ali, então a ferramenta é o caminho. Um shell ainda consegue escrever ali: isto é ordem entre
colegas, não um muro.

**Uma pasta que veio com um repositório.** O rein não carrega nada, e não dá regra nenhuma, de uma pasta que é ou passa
por um link, tem arquivos que o git versiona (um submódulo ali incluído), ou tem um `.gitignore` que deixa arquivos
passarem. A sessão é avisada em uma linha. Do contrário, um clone colocaria texto em todas as sessões. Por
isso, um projeto que versiona a pasta, como um em que o `.rein/` é um submódulo, só tem notas com os arquivos do rein
fora do repositório: rode `rein project store external` sem equipe rodando.

O rein sabe disso pelo git. Uma pasta que veio de outro jeito, como num arquivo compactado que você extraiu, é lida como
se fosse sua. Num projeto que não foi você que escreveu, olhe o `.rein/` como você olha o `CLAUDE.md` dele.

Onde as suas configurações desligam os hooks, nenhum índice é carregado, e os prompts das sessões ainda citam a pasta.

## Uma sessão sem equipe

Uma sessão iniciada com uma persona num projeto (`rein --<persona>`, também pelo menu, e com `--last`, `-c`,
`--resume` ou `-p`) lê e escreve as mesmas notas. O `rein --plain`, as sessões guiadas que escrevem contexto ou
personas, e uma pasta que não é projeto não recebem nada. O `rein --lead` sozinho lê e não escreve.

**O que ela lê.** Os assuntos são de todos. Uma nota sobre o andamento do trabalho é carregada só pelo seu próprio tipo:
uma equipe vê as de equipes, uma sessão sozinha as de sessões sozinhas. Uma linha diz quantas o outro tipo tem, e o
`MEMORY.md` lista todas. Uma sessão com um [perfil](profiles.md) de outra empresa envia a essa empresa o que carrega,
como faz com o código.

**O que ela escreve.** Ela não tem ferramenta: usa o `rein note`, e no modo `default` o Claude Code pergunta antes. Ela
escreve um assunto quando achou algo que outros vão precisar, e a própria nota quando você pede ou numa
[pausa](hub.md#pause). Com `-p` ninguém pode responder, então ela só escreve quando as suas configurações já permitem o
comando.

**A nota dela** é `solo_<name>`, pelo nome da sessão, como `solo_shop-architect-03`: continua sendo a mesma nota depois
de `/clear`, `--last` e `--resume`. Uma sessão numa subpasta ganha 4 caracteres a mais, para que duas pastas com o
mesmo final não dividam a nota. Uma sessão cujo nome o Claude Code inventou usa o começo do id. Uma sessão nova pula um
número que já tem nota.

**Quem pode mudar o quê.** Enquanto uma sessão sozinha está aberta, só ela escreve a sua nota e os seus assuntos. Ela
nunca muda a nota de uma equipe. Depois de fechada, outra sessão sozinha ou a líder de uma equipe podem apagar a nota
dela, e perguntam a você antes. Um `claude` que a sessão abre a partir de um comando Bash não escreve nota: o
`rein note` recusa.
Uma sessão que termina o trabalho de uma nota pausada a reescreve, quando é a dela, ou a apaga depois de perguntar a
você, para que ninguém comece aquele trabalho de novo.

## Guardar, mover e apagar

O rein não apaga nenhuma nota por conta própria: o `rein team prune` as deixa, e o fim de uma equipe também. A líder
apaga o que está velho, e você pode editar ou apagar os arquivos.

O `rein project store` [move as notas](project-files.md#escolhendo-o-modo) junto com os outros arquivos e escreve o
índice de novo. Enquanto roda a equipe de quem chamou, elas ficam. Uma equipe lê e escreve a pasta com que começou
enquanto essa pasta tem notas, e a pasta do projeto quando ela não tem mais nenhuma.

O `git clean -x` apaga a pasta de um projeto que a guarda no `.rein/`: veja [antes do `git clean`](project-files.md#antes-do-git-clean).
