# Onde os membros trabalham: git worktrees

[← rein](README.md) · [English](../en/worktrees.md)

Num repositório git, cada membro que escreve código trabalha no próprio
[git worktree](https://git-scm.com/docs/git-worktree), para que um membro nunca veja os arquivos pela metade de outro
e um build numa sessão nunca pegue as mudanças de outra.

![git worktree list no projeto: o seu checkout no main, e a pasta do developer no próprio branch](../images/worktrees.pt-BR.svg)

- **Quem.** A líder, o devops, o reviewer e o pm trabalham no seu checkout (`workspace: main` na
  persona deles). Toda outra persona, as personalizadas incluídas, ganha uma worktree. Uma persona sua escolhe
  com `workspace: main` ou `workspace: worktree` no frontmatter.
- **Membros no opencode.** Onde o rein consegue rodá-lo separado do resto da máquina (Linux e WSL), ele ganha uma pasta
  com um repositório próprio em vez de uma worktree, seja qual for a persona: ali o `git` diz `not a git repository`, então olhe a branch dele pelo seu projeto. O `rein team copy` não faz
  cópia dessa pasta: o que o membro colocou em commit está na branch dele, e o resto fica na pasta. Veja [Membros no opencode](opencode.md).
- **Onde.** Na `.rein/worktrees/<run>/<member>` do projeto, a menos que você
  [escolha outro lugar](#escolhendo-onde-as-worktrees-ficam), na branch `rein/<run>/<member>`. O git não vê essa pasta.
  Quando ela [não pode ser usada](#o-lugar-padrão), as worktrees vão para `~/rein/<project>/worktrees/<run>/<member>`,
  e o rein diz o motivo numa linha. `<project>` é o nome da pasta do repositório, em letras minúsculas, dígitos e
  hífens; dois projetos com o mesmo nome dividem essa pasta, e as runs deles nunca colidem. A base é a branch em uso
  no seu checkout quando a equipe começa; um membro adicionado depois sai dessa branch como ela estiver então.
  `rein team status` diz onde os membros trabalham, com a base e a pasta (num pipe, `worktrees: N (base <branch>)`), e o hub mostra a branch de cada membro.
- **O que há nela.** Os arquivos versionados, mais os arquivos ignorados que o `.worktreeinclude` do projeto lista
  (convenção do Claude Code: padrões como os do `.gitignore`, e só arquivos ignorados são copiados). Nada mais é
  copiado: um `.claude/settings.local.json` só vem junto se o `.worktreeinclude` o lista. Não há
  dependências instaladas nem saída de build: os membros preparam a worktree como diz o
  [contexto do projeto](project-context.md#contexto-do-projeto), e o rein não roda nenhum comando de instalação. Uma cópia fica enquanto a
  worktree dela existe, então um `.env` listado ali é uma segunda cópia de um segredo. Quando o git ignora um `.env`
  na pasta da equipe ou na raiz do repositório e não há `.worktreeinclude`, o início da equipe diz numa linha que os
  membros não o terão, e cita o arquivo a escrever; o rein o copia para as worktrees criadas dali em diante. Algumas pastas
  [não recebem cópias](#arquivos-ignorados-e-pastas-que-não-os-protegem).
- **Mudanças não commitadas** no seu checkout quando a equipe começa não vão para as worktrees. O rein avisa:
  `As suas mudanças sem commit em <pasta> não estão nas pastas dos membros.`
- **Confiança.** O Claude Code confia numa worktree de um repositório confiável, então basta rodar um `claude` na
  raiz do repositório (veja os [requisitos](teams.md#requisitos-e-limites)).
- **Desligar.** `rein team --no-worktrees`, `"worktrees": false` numa equipe salva, ou o menu (uma equipe nova
  pergunta onde os membros trabalham; **Mudar onde os membros trabalham** muda isso, em equipe nova ou salva); para uma equipe em execução, `rein team set --no-worktrees`, que vale para
  os membros novos nela. Não há worktrees fora do git, num repositório bare, com HEAD solto, num
  repositório que ainda não tem commit, ou quando a pasta já é uma worktree ligada; o prompt da líder diz
  isso, e os membros dividem a pasta.

## Escolhendo onde as worktrees ficam

```sh
rein project store --worktrees ~/work/trees                  # este projeto: ~/work/trees/<run>/<member>
rein project store --worktrees ~/work/trees --all-projects   # todos os projetos: ~/work/trees/<project>/worktrees/<run>/<member>
rein project store --worktrees repo                          # este projeto: .rein/worktrees/<run>/<member>
rein project store --worktrees default                       # remove a escolha deste projeto
```

A escolha do projeto vale mais que a de todos os projetos, que vale mais que o padrão. `default` com `--all-projects`
remove a escolha de todos os projetos. `repo` põe as worktrees dentro do projeto ou recusa; é o jeito de manter um
projeto por dentro quando você escolheu uma pasta para todos. Uma pasta é um caminho completo ou começa com `~/`. O `rein project store`
sozinho, e **Configurações do projeto** no menu, mostram o lugar e de quem é a escolha; o menu muda a deste projeto.

A escolha é só sua. O rein a guarda na sua configuração (`~/.config/rein/`), então um repositório ou uma variável de
ambiente não a definem, e `--worktrees` é recusado dentro de uma sessão do Claude Code. No Windows nativo o rein
também o recusa.

Uma escolha nova vale a partir da próxima equipe. Uma equipe mantém o lugar com que começou por toda a vida, também
para os membros adicionados depois, então as conversas deles continuam.

### O lugar padrão

Sem escolha, uma equipe que começa ganha a `.rein/worktrees` do projeto. Ela ganha a `~/rein/<project>/worktrees` quando:

- o projeto guarda os arquivos do rein fora do repositório (`rein project store external`);
- há um link simbólico no caminho, ou um `.gitignore` em `.rein/worktrees` deixa o git ver arquivos;
- [a pasta é uma que o rein não aceita](#pastas-que-o-rein-aceita);
- o projeto está num disco do Windows visto do WSL, onde os arquivos ignorados não seriam copiados.

Uma escolha sua nunca é trocada assim: o rein a recusa e diz o motivo. Quando a `~/rein/<project>/worktrees` também não
pode ser usada, a equipe não começa. Para manter as worktrees de todos os projetos em `~/rein`, como o rein fazia antes:
`rein project store --worktrees ~/rein --all-projects`.

**Dentro do projeto, tenha em mente:**

- as suas ferramentas podem ler as cópias dos membros. O vitest roda os testes delas, a menos que você as exclua:
  `exclude: [...configDefaults.exclude, '.rein/**']`. O ESLint precisa de `globalIgnores(['.rein/'])`. O `include`
  padrão do `tsc` pula pastas que começam com ponto; um `include` que cite `.rein` precisa de um `exclude`. O Unity lê
  `Assets/`, então não precisa de nada;
- um membro também lê o `CLAUDE.md` do seu checkout, e o Node encontra no `node_modules` do seu checkout pacotes que
  faltam na worktree, então um build pode passar por engano: instale as dependências na worktree;
- `git clean -fdx` mantém as worktrees, mas apaga o `.gitignore` que as esconde; o rein o escreve de novo no próximo
  `resume` ou na próxima varredura. `git clean -ffdx` apaga as worktrees, com o trabalho não commitado;
- o git de um membro não procura acima da pasta da run, então numa worktree que perdeu o arquivo `.git` ele não acha
  repositório algum, em vez do seu checkout.

### Pastas que o rein aceita

O rein confere o lugar quando você o escolhe, e de novo antes de criar uma worktree. Ele recusa uma pasta:

- dentro deste repositório ou de uma das worktrees dele, exceto a `.rein/worktrees` dele. Por isso, um projeto que é a
  sua pasta home não consegue usar a `~/rein`;
- dentro de outro repositório git. Quando esse repositório é a sua pasta home, o rein aceita e avisa;
- na pasta de configuração ou de estado do rein, ou numa pasta do Claude Code;
- abaixo de uma pasta que é de outro usuário, ou em que outros podem escrever (o rein mostra o `chmod` a rodar);
- com um caractere de controle, um de `*?[]{}()!\` ou um `:` no caminho (o git lê o limite de onde o git de um membro
  procura como uma lista separada por `:`);
- tão longa que a pasta de um membro passaria de 200 caracteres;
- em que o rein não consegue escrever, ou num disco que não está montado.

O rein cria as pastas que faltam, só para você (modo 700). A partir do WSL, uma pasta num disco do Windows é aceita com
um aviso: é mais lenta, outros programas do Windows conseguem lê-la, e ela pode ser copiada para uma nuvem.

### Arquivos ignorados e pastas que não os protegem

Arquivos ignorados muitas vezes guardam senhas. O rein não copia os arquivos do `.worktreeinclude` para uma pasta que
não consegue mantê-los privados: uma num disco do Windows, ou num disco que não guarda permissões. Isso vale esteja
onde estiver o seu repositório. O rein cita os arquivos que pulou, a pasta e o motivo. Para que sejam copiados mesmo
assim, nas equipes que você iniciar a partir daí:

```sh
rein project store --worktrees <folder>|repo --copy-ignored
```

## Da branch do membro até a base

O membro faz commits na sua branch e a rebaseia na base antes de
dizer "pronto". O devops integra cada branch na base, no seu checkout, uma por vez. Um conflito, ou verificações que
falham depois do merge, voltam para o autor, e o devops aborta aquele merge. Depois de um merge que fica, o devops roda `rein team sweep <member>`.

## Varrendo as worktrees

`rein team sweep [<member>...] [--run <run>]` examina a worktree de cada membro e nunca perde trabalho.
Ele decide sem a trava da run e só muda uma worktree dentro dele, conferindo de novo antes:

| O que encontra | O que faz |
| --- | --- |
| Integrada, limpa, membro ativo e ocioso | Reposiciona a branch na base. A worktree fica, então o membro mantém a sua preparação. |
| Integrada e limpa, membro ocupado | Deixa para a próxima varredura. |
| Integrada e limpa, membro saindo (`remove`, `stop`, `prune`) | Remove a worktree e a branch dela. |
| Commits novos que não estão na base, mudanças não commitadas, ou HEAD fora da branch | Mantém e diz o que há ali, uma linha por membro: `developer-01  3 commits fora de main, 2 arquivos alterados`. |
| A sessão do membro ainda está aberta | Mantém: não se tira uma pasta de debaixo de uma sessão em execução. |

`rein team sweep`, `stop` e `remove` dizem o resultado primeiro e depois avisam o que o rein manteve, com a
pasta onde está. Quando o membro está saindo, vêm os comandos a digitar: `git merge <branch>` para os commits, e
`git branch keep-<member> <commit>` para um commit que não está em nenhuma branch.

Uma pasta que não está na branch do membro é julgada pelo commit em que está. Já na base: nada a avisar. Em
outra branch ou numa tag: a linha a nomeia. Em nenhuma branch: o rein diz isso e como guardá-lo. Quando o git
não consegue responder, a linha diz `o rein não conseguiu verificar se está em main`, também para um membro em
outro programa, em cujo repositório o rein não roda git.

O rein roda a mesma varredura sozinho em `rein team remove`, `stop`, `resume` e `prune`, então não há limpeza
manual. Um registro escrito por um rein mais novo não é varrido. `rein team stop` remove as worktrees integradas e limpas;
`rein team resume` cria uma de novo para cada membro que ele inicia.

Quando uma worktree é criada, removida ou varrida, o rein também cuida do que pode dar errado:

- **Uma criação que falha não deixa nada.** Se o git, a trava ou a cópia de um arquivo do `.worktreeinclude` falha, o rein
  remove a worktree e a branch que tinha feito, e o nome do membro fica livre de novo.
- **Submódulos.** O rein não entra num submódulo. Uma worktree com um submódulo baixado conta como trabalho:
  ela não é reposicionada nem removida sozinha, e a varredura cita o submódulo. Para limpar à mão, primeiro
  faça commit e push do que o submódulo tem. Depois, para um membro que fica, esvazie a pasta do submódulo na
  worktree dele, mantendo a própria pasta: a próxima varredura reposiciona a worktree. Para um membro que saiu,
  rode `rein team remove <member> --discard` ou `rein team prune --discard`: uma remoção sem a opção continua
  recusando enquanto sobrar a pasta git de um submódulo, porque os commits que estão nela iriam junto. Os dois
  caminhos apagam o que não foi enviado com push.
- **Arquivos ignorados** que o git não guarda (saída de build, por exemplo) vão embora com uma worktree removida. Eles não seguram a
  remoção; a varredura cita os cinco primeiros num aviso. Os arquivos que o `.worktreeinclude` copiou não são citados
  enquanto continuarem iguais aos do seu checkout, que os tem.
- **As suas próprias worktrees ficam.** O rein tira da lista do git só a entrada da worktree de um membro, nunca as
  que você fez com `git worktree add`, mesmo quando a pasta delas não existe.
- **Uma base renomeada ou apagada.** Quando a branch base não existe mais (`master` renomeada para `main`, por exemplo), uma branch
  sua que tem os commits do membro a substitui, a que você tem em uso primeiro. Sem nenhuma, a
  varredura mantém a worktree e diz que a base sumiu, sem sugerir `--discard`: conserte a base ou integre
  o trabalho à mão. O `--discard` ainda a apagaria, junto com trabalho que o rein não conseguiu conferir.
- **Uma worktree cuja pasta você apagou à mão.** Quando o membro sai, o rein a tira da lista do git, sem
  aviso se o trabalho já foi integrado. Quando o membro fica, a varredura diz que a worktree sumiu, e
  `rein team resume` ou `add` a cria de novo.

## Descartando trabalho não integrado

`--discard` é o único jeito de o rein apagar trabalho que não foi integrado: `rein team remove <member> --discard`
e `rein team prune --discard` removem a worktree e a branch com tudo que há nelas, e imprimem o que
descartaram. Sem ele, o rein mantém o trabalho e avisa; a líder pergunta a você antes de usar `--discard`. Uma
run cujas worktrees ainda têm trabalho é mantida pelo `prune`, e `prune --dry-run` avisa isso.

O `--discard` só apaga sem perguntar uma worktree que é claramente do rein: em `<pasta>/<run>/<membro>`, na
branch `rein/<run>/<membro>`, onde `<pasta>` é uma que o próprio rein escolhe ou uma que as suas configurações
indicam agora. Para qualquer outra, o rein mostra antes o caminho completo e a branch, avisa que os arquivos
sem commit se perdem, e pergunta. Sem um terminal, ou dentro de uma sessão do Claude Code, ele mantém essa
worktree e avisa, mesmo com `--yes`.

## O que o rein confere antes de apagar

O registro da run é um arquivo que um membro pode escrever, então o rein não apaga só porque o registro diz.
Antes de um reset, de uma remoção ou de um descarte, mesmo com `--discard`, ele confirma que:

- o registro é o da run que você citou, e a pasta de worktrees dele tem o nome dessa run;
- a pasta é `<pasta das worktrees>/<membro>` e a branch é `rein/<run>/<membro>`;
- nenhuma parte do caminho é um link;
- o git lista essa pasta como a worktree deste membro, e não mostra a branch em nenhuma outra pasta.

Quando uma dessas falha, o rein mantém a worktree e a branch e diz por quê. Um membro não inicia numa pasta
que o git não confirma como a worktree dele: o `resume` deixa esse membro de fora e traz os outros de volta, e
o `refresh` não o para. O `resume` não inicia nada quando o registro aponta uma pasta de worktrees errada. O
`prune` remove só as worktrees que o rein criou e depois a pasta da run, quando ela fica vazia: os seus
arquivos ficam, assim como um link que você tenha feito nessa pasta e a pasta para onde ele aponta. Quando a
pasta do projeto e as worktrees dos membros não existem mais, não sobra nada a proteger, e o `prune --discard` remove
a run. Enquanto uma worktree de um projeto que sumiu ainda está lá, o rein mantém a run, mesmo com `--discard`, e diz o
que apagar à mão.

### O git na worktree de um membro

O rein só roda git na worktree de um membro quando ela é a que o rein criou: o arquivo `.git` dela e a pasta
que o git mantém para ela, no seu repositório, apontam um para o outro como o `git worktree add` os escreveu.
Se essa worktree tem um arquivo de configuração próprio (`config.worktree`), ele só pode definir o que o
`git sparse-checkout` grava ali e o que o `config.worktree` do seu checkout tem com o mesmo valor, que o git
copia para uma worktree nova. Um include ali precisa apontar um caminho completo. Caso contrário, o rein mantém
a worktree, diz por quê, e não inicia o membro ali. Depois de mudar um valor desses no seu checkout, mude
também no arquivo da worktree. Quando você mudou o repositório ou a pasta de lugar, o `git worktree repair` conserta.

Quando o rein lê ou atualiza a worktree de um membro, os hooks do git e o monitor do sistema de arquivos ficam
desligados ali. Criar uma worktree roda o seu hook `post-checkout` como de costume.

## Um disco que não está montado

A pasta das worktrees pode ficar num disco próprio. Quando esse disco não está
montado, as worktrees não estão lá, mas não foram apagadas. O rein grava o ponto de montagem do disco quando
a run ganha as worktrees, e enquanto não há nada montado ali ele não descarta nenhuma:

- `rein team add`, `resume`, `refresh`, `set --tier` e `set --worktrees` recusam, citando a pasta e o ponto
  de montagem, e não mudam nada: `developer-01: <path> não está disponível: não há nada montado em <mount>`.
  Um membro iniciado à mão para com a mesma mensagem.
- `sweep`, `stop` e `remove` mantêm a worktree e a branch dela, e dizem por quê. O `prune` mantém a run.
- O `rein team status` cita o membro entre as pastas que o rein não alcança (num pipe, `not available`).

Monte o disco e rode o comando de novo: o trabalho está como estava. Se o disco não vai voltar, o
`--discard` (`remove` e `prune`) descarta a entrada do git e a branch; os arquivos ficam naquele disco.
O `remove --discard` também vale para um membro que um `remove` sem a opção já tirou. Se o disco voltar
depois disso, a pasta continua lá e o git não a conhece: o `add` pede que você a mova antes.

Uma pasta que o rein não consegue acessar (permissão negada, um disco com falha) é tratada do mesmo jeito.
Uma pasta que não existe enquanto o disco dela está lá foi apagada: valem as regras da
[varredura](#varrendo-as-worktrees), e o `rein team resume` a cria de novo. O rein não distingue um disco de
outro montado no lugar dele no mesmo ponto, e um bind mount ausente é lido como pasta apagada. O ponto de
montagem é gravado uma vez só: worktrees movidas depois para um disco próprio não ficam cobertas.

## Versão do git

Para saber se uma branch foi integrada, o rein usa `git merge-tree --write-tree` (git 2.38 ou
mais novo), que também enxerga merges squash e rebase. Com um git mais antigo, ele confere só a ascendência, então uma
branch integrada com squash parece não integrada e é mantida até você usar `--discard`.
