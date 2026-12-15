# Onde os membros trabalham: git worktrees

[← rein](README.md) · [English](../en/worktrees.md)

Num repositório git, cada membro que escreve código trabalha no próprio
[git worktree](https://git-scm.com/docs/git-worktree), para que um membro nunca veja os arquivos pela metade de outro
e um build numa sessão nunca pegue as mudanças de outra.

- **Quem.** A líder, o devops, o reviewer e o pm trabalham no seu checkout (`workspace: main` na
  persona deles). Toda outra persona, as personalizadas incluídas, ganha uma worktree. Uma persona sua escolhe
  com `workspace: main` ou `workspace: worktree` no frontmatter.
- **Onde.** Na pasta de estado do rein, `<state>/teams/worktrees/<run>/<member>` (`$XDG_STATE_HOME/rein`, por padrão
  `~/.local/state/rein`), na branch `rein/<run>/<member>`. A base é a branch em uso no seu
  checkout quando a equipe começa; um membro adicionado depois sai dessa branch como ela estiver então.
  `rein team status` mostra `worktrees: N (base <branch>)` e o hub mostra a branch de cada membro.
- **O que há nela.** Os arquivos versionados, mais os arquivos ignorados que o `.worktreeinclude` do projeto lista
  (convenção do Claude Code: padrões como os do `.gitignore`, e só arquivos ignorados são copiados). Nada mais é
  copiado: um `.claude/settings.local.json` só vem junto se o `.worktreeinclude` o lista. Não há
  dependências instaladas nem saída de build: os membros preparam a worktree como diz o
  [contexto do projeto](project-context.md#contexto-do-projeto), e o rein não roda nenhum comando de instalação. As cópias ficam na pasta
  de estado enquanto a worktree existe, então um `.env` listado ali é uma cópia de um segredo fora do repositório.
- **Mudanças não commitadas** no seu checkout quando a equipe começa não vão para as worktrees. O rein avisa:
  `rein: uncommitted changes in <folder> are not in members' worktrees`.
- **Confiança.** O Claude Code confia numa worktree de um repositório confiável, então basta rodar um `claude` na
  raiz do repositório (veja os [requisitos](teams.md#requisitos-e-limites)).
- **Desligar.** `rein team --no-worktrees`, `"worktrees": false` numa equipe salva, ou o menu (**Worktrees
  do git**, nas opções avançadas de uma equipe nova e no resumo de uma equipe salva); para uma equipe em execução, `rein team set --no-worktrees`, que vale para
  os membros novos nela. Não há worktrees fora do git, num repositório bare, com HEAD solto, num
  repositório que ainda não tem commit, ou quando a pasta já é uma worktree ligada; o prompt da líder diz
  isso, e os membros dividem a pasta.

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
| Commits novos que não estão na base, mudanças não commitadas, ou HEAD fora da branch | Mantém e diz o que há ali, por exemplo `developer-01: kept in progress (3 commits not in main, 2 changed files) in <path> on rein/<run>/developer-01`; diz `kept unmerged work` quando o membro está saindo. |
| A sessão do membro ainda está aberta | Mantém: não se tira uma pasta de debaixo de uma sessão em execução. |

O rein roda a mesma varredura sozinho em `rein team remove`, `stop`, `resume` e `prune`, então não há limpeza
manual. Um registro escrito por um rein mais novo não é varrido. `rein team stop` remove as worktrees integradas e limpas;
`rein team resume` cria uma de novo para cada membro que ele inicia.

Quando uma worktree é criada, removida ou varrida, o rein também cuida do que pode dar errado:

- **Uma criação que falha não deixa nada.** Se o git, a trava ou a cópia de um arquivo do `.worktreeinclude` falha, o rein
  remove a worktree e a branch que tinha feito, e o nome do membro fica livre de novo.
- **Submódulos.** Uma worktree cujo submódulo tem commits que nenhum remoto tem é mantida, e a varredura cita o
  submódulo: envie os commits com push, ou use `--discard`.
- **Arquivos ignorados** que o git não guarda (saída de build, por exemplo) vão embora com uma worktree removida. Eles não seguram a
  remoção; a varredura cita os cinco primeiros num aviso. Os arquivos que o `.worktreeinclude` copiou não são citados,
  porque o projeto ainda os tem.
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

## Versão do git

Para saber se uma branch foi integrada, o rein usa `git merge-tree --write-tree` (git 2.38 ou
mais novo), que também enxerga merges squash e rebase. Com um git mais antigo, ele confere só a ascendência, então uma
branch integrada com squash parece não integrada e é mantida até você usar `--discard`.
