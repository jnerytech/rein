# Memória do rein: resumo do que foi decidido

**Em uma frase:** toda sessão aberta pelo rein passa a usar uma memória só, a do projeto, em que cada fato diz de onde veio, é revisado antes de valer para as próximas sessões e é marcado quando fica velho.

## Suas decisões, e como ficam

| Decisão | Como fica | Como desligar |
|---|---|---|
| Notas no git | Só se o projeto deixar o git ver a pasta `.rein/` (`rein project store --no-gitignore`). Aí entram fatos revisados, antigos e índice. O padrão é escondida, e tudo fica na sua máquina. Candidatos e notas de andamento nunca entram | `rein memory uninstall` |
| Instalação sozinha, em todo repositório | Na primeira vez que o rein abre no projeto, ele cria os arquivos e avisa em uma linha. Não faz commit nem push, e não muda o que é seu. Com `.rein/` escondida, os arquivos em `.claude/` também ficam escondidos do git, e servem ao `claude` aberto sem o rein nesta máquina | `rein memory uninstall`, para um projeto ou, com `--all-projects`, para todos. Ele não volta a instalar sozinho |
| Nada é migrado | A memória do Claude Code fica desligada nas sessões do rein. Os arquivos dela continuam onde estão, e uma linha avisa uma vez por projeto | `rein --plain` ainda usa a memória do Claude Code |
| Revisão sozinha | Com 10 candidatos, ou um com mais de 14 dias; no máximo uma por dia em cada projeto, em segundo plano. A abertura seguinte diz o que mudou. Sozinha, ela só acrescenta ou descarta: mudar ou aposentar um fato, ou gravar algo com cara de dado pessoal (e-mail, seu nome de usuário, endereço interno), espera uma revisão pedida por você | `rein memory review --off`. Para desfazer a última: `rein memory undo` |

## O que muda para você

- **Perguntas:** sozinho numa máquina, nenhuma. Só aparece uma quando você dita uma preferência nova (o rein mostra o texto exato) ou quando fatos de outra máquina ou pessoa chegam pelo git.
- **Permissões gravadas deixam de valer.** "Publicar trabalho verificado sem perguntar" está na memória do Claude Code, que não será mais lida, e a nova memória nunca autoriza nada. O mesmo vale para as regras, como "encerrar só os próprios processos". Para manter, escreva no seu contexto privado do projeto, com `rein context edit all --project`. Faça isso **antes** de atualizar para a versão que desliga a memória.
- **O rein não faz commit.** Por padrão nada aparece no `git status`, nem em repositório de cliente. Se você mostrar `.rein/` ao git, os arquivos aparecem e você commita quando quiser; um `git add -A` leva todos junto.
- **Sem commit, os fatos existem só na sua máquina,** e `git clean -fdx` os apaga.
- **O que sobra de risco:** um fato errado pode passar pela revisão sem que ninguém veja; ele não autoriza nada, e a revisão se desfaz com um comando. Uma senha num commit fica no histórico; o rein procura os formatos conhecidos antes de gravar o arquivo, mas não pega todos.

**Vale a pena manter?** Ninguém provou que a revisão melhora o trabalho. `rein memory status` mostra quantas vezes uma sessão reaprendeu algo que a memória já tinha e quantas revisões foram desfeitas. Depois de um mês, você decide com esses números.

## Entregas

1. Origem dos fatos e aviso de fato velho.
2. Memória do Claude Code desligada nas sessões do rein, e suas preferências.
3. Candidatos, revisão sozinha, fatos no git e instalação nos repositórios, tudo na mesma versão.
