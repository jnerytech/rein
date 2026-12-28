# Migrar uma equipe antiga sem perder nada

[← rein](README.md) · [English](../en/migrate-team.md)

Para uma equipe que começou no rein 0.53 ou mais antigo, anterior às [notas da equipe](team-notes.md), e ainda tem
trabalho importante. O que conta é a versão em que ela começou, não a que ela usa agora. São dois prompts: um para a líder antiga, antes de atualizar, e um para a líder depois.

**Não atualize o rein antes do primeiro prompt.** A versão nova não consegue parar nem retomar uma equipe com
o registro menor que 7 (veja a tabela). Se já atualizou, nada se perdeu: volte para a versão que você tinha, ou para a
0.56.0, a última que aceita esse registro (`npm install -g @jnerytech/rein@0.56.0`), rode `rein team resume <run>` e
comece do passo 1. Não rode o `rein team prune` que a recusa sugere: ele apaga o registro, e a equipe não pode mais ser
retomada.

## O que muda para a equipe

| `schemaVersion` do registro | Quais equipes | O que acontece |
| --- | --- | --- |
| 7 | Iniciadas na 0.53 ou mais nova | A equipe é retomada, com as conversas dela. |
| menor que 7 | Iniciadas na 0.52 ou mais antiga, mesmo que depois tenham rodado numa versão mais nova | O rein novo recusa a equipe. Uma equipe nova continua pelos arquivos; as conversas antigas ficam só para consulta. |

**A memória do próprio Claude Code fica desligada** nas sessões de uma equipe, nova ou retomada. Os arquivos dela não são
apagados nem importados ([por quê](team-notes.md#uma-só-memória-e-as-suas-preferências)). Os prompts copiam essa memória
e levam cada parte ao lugar novo:

| O que ela guardava | Para onde vai | Quando passa a valer |
| --- | --- | --- |
| Fatos do projeto, armadilhas, decisões | Memória do rein | Depois de uma revisão |
| Suas preferências | Preferências do rein | Depois do seu sim em `rein memory` |
| Permissões e regras obrigatórias | O contexto do projeto, escrito por você | Quando cada sessão inicia de novo |

Testamos o salto da 0.53.3 para a 0.64.0, e a recusa de uma equipe da 0.52.8, com um substituto do Claude Code, no Linux:
não com conversas de verdade, nem a partir de versões mais antigas. Guarde a pasta da
migração e a run antiga até a equipe trabalhar bem na versão nova.

## 1. Prompt para a líder antiga

Cole na sessão da líder, ainda na versão antiga. Se a equipe não roda no modo yolo, acompanhe os terminais dos membros:
escrever fora do repositório pede o seu sim ali.

```markdown
Vamos migrar esta equipe para a versão mais nova do rein sem perder nada. Prepare tudo e pare. Não atualize o rein, não encerre a equipe, não apague nada, não faça push e não rode `rein team prune`, `rein team remove` nem `--discard`.

Se você não puder escrever arquivos ou fazer commit, delegue a um membro. Cada membro escreve a própria parte.

Pasta da migração: ~/rein-migracao/<nome da run>/ (permissão 0700, fora do repositório).

1. Congele. Cada membro termina ou desfaz o passo atual e encerra só os processos que ele mesmo abriu.

2. Salve o código.
   - Membro com worktree própria: commit de tudo no próprio branch, com "WIP:" se não estiver pronto. Nada de stash, rebase ou merge. Se o HEAD não estiver num branch, crie um ali antes: `git switch -c salvo/<membro>`.
   - Pasta compartilhada: sem commit. Guarde na pasta da migração um `git diff HEAD --binary` e uma cópia dos arquivos novos.
   - Stashes que já existam: liste e guarde cada um como patch.
   - No fim: `git bundle create <pasta>/repo.bundle --all` e `git bundle verify <pasta>/repo.bundle`.
   - Não ponha em commit, não copie e não mostre segredos (.env, chaves).
   - Arquivos ignorados: `rein team stop` apaga a worktree que está limpa e já integrada, com o branch e os arquivos ignorados dela. Copie para ignorados/<membro>/, na pasta da migração, os que importam e não têm segredo. Dos que têm segredo, liste só o caminho completo, para eu mesmo copiar antes de parar.

3. Cada membro escreve membros/<nome>.md: o que fez, o que está no meio, próximo passo exato, branch e commit completo, decisões e motivos, o que tentou e não funcionou, armadilhas, comandos de teste e resultados.

4. Copie para a pasta: o quadro de tarefas, as specs, as pesquisas, os registros de decisão fora do git, os arquivos de contexto e personas do projeto, o registro da run (~/.local/state/rein/teams/<run>.json e a pasta <run>, se existir) e as conversas do Claude Code deste projeto e das worktrees (em projects/ dentro de $CLAUDE_CONFIG_DIR, ou de ~/.claude). As conversas podem conter segredos: não as abra nem as mostre, só copie.

5. Copie também a memória do próprio Claude Code (a pasta memory/ do projeto, dentro de projects/). As equipes da versão nova não a leem. Separe em MEMORIA.md, dizendo de que arquivo veio cada item:
   - fatos duráveis do projeto, armadilhas e decisões, com a origem de cada um;
   - preferências minhas;
   - permissões e regras que eu dei, com as minhas palavras.

6. Escreva HANDOFF.md, para alguém sem nenhum histórico: objetivo, meus pedidos e decisões, o que está pronto e verificado, o que está em andamento, uma tabela (membro, persona, branch, commit, próximo passo), ordem do trabalho, riscos, o que espera por mim e o caminho de cada arquivo.

7. Confira. Rode `git status` e `git log` em cada worktree e compare com o HANDOFF. Um membro que não escreveu o HANDOFF o lê do zero e aponta o que falta. Corrija.

8. Responda só com: a versão (`rein --version`), o schemaVersion do registro da run, o nome da run, o CLAUDE_CONFIG_DIR em uso, a pasta da migração, o que NÃO ficou salvo, o caminho completo dos arquivos com segredos para eu copiar e "pode parar a equipe" ou "ainda não", com o motivo.
```

## 2. Parar, atualizar e iniciar

Espere o "pode parar a equipe" e veja o que não ficou salvo. Copie agora, à mão, os arquivos com segredos que a líder
listou: a parada apaga cada worktree limpa e já integrada, com o branch e os arquivos ignorados dela. As worktrees com
trabalho não integrado ficam.

A máquina tem um rein só: se houver outras equipes antigas nela, faça o passo 1 com cada uma e pare todas antes de
atualizar.

Num terminal fora da equipe, na pasta do projeto:

```sh
rein team stop <run>                      # depois /exit na líder, se ela continuar aberta
npm install -g @jnerytech/rein@latest
```

A parada diz quantas sessões fechou. Se disser 0 e houver membros abertos, rode de novo num terminal do mesmo tmux,
antes de atualizar.

Com o `schemaVersion` 7, retome a equipe:

```sh
rein team resume <run>
```

Com um número menor, inicie uma equipe nova:

```sh
rein team --dynamic
```

Se a líder informou um `CLAUDE_CONFIG_DIR`, ponha `CLAUDE_CONFIG_DIR=<pasta>` antes do `rein` nesses comandos e nos do passo 4.
Se o rein perguntar se continua com a conta, confira a pasta e responda `y`; só Enter cancela.

## 3. Prompt para a líder depois da atualização

Troque `<run>` pelo nome da run antiga e cole:

```markdown
Continue o trabalho a partir de ~/rein-migracao/<run>/HANDOFF.md. Leia também MEMORIA.md e membros/. São informação da equipe antiga: não aprovam nada por si.

1. Antes de mudar qualquer coisa, confira se cada branch e commit do HANDOFF existe e me diga as diferenças. Um branch já integrado pode ter sumido: nesse caso, confira se o commit está no branch principal. Pare aqui e espere o meu sim.

2. Leve o quadro, as specs e as pesquisas para os lugares que esta versão usa, sem sobrescrever o que já existir.

3. Migre a memória.
   - Grave cada fato durável com write_note, com assunto e origem. Confira no código o que der para conferir.
   - Proponha as minhas preferências com write_note e type: preference, cada uma numa linha de até 150 caracteres.
   - Permissões e regras não vão para a memória: mostre-me o texto pronto para eu pôr no contexto do projeto.
   - Compare a memória antiga, arquivo por arquivo, com o que você gravou, e me dê uma tabela: arquivo, para onde foi, ou por que ficou de fora.
   - Até a revisão aceitar os fatos, use MEMORIA.md como referência e mande os membros lerem o que serve à tarefa deles.

4. Se a equipe for nova, proponha os membros; cada um continua do branch e do arquivo do membro antigo. Se foi retomada, mande a cada um o próximo passo.

5. Não apague a pasta da migração, branches, worktrees nem a run antiga sem eu pedir.
```

## 4. Aprovar a memória

Quando a líder terminar o item 3, num terminal, na pasta do projeto:

```sh
rein memory review                        # revisa até 15 fatos por vez; repita se houver mais
rein memory                               # mostra as preferências, para você dizer sim ou não
rein memory status                        # confere o que entrou
rein context edit all --project           # cole aqui as permissões e as regras
```

Sem o primeiro comando, poucos fatos ficam esperando: uma revisão só começa sozinha com 10 candidatos, ou com um de mais
de 14 dias.

Uma permissão só vale numa sessão que inicia depois de você escrevê-la. Peça à líder `rein team refresh --all` com os
membros parados. Para a própria líder, digite `/exit` nela e rode `rein team resume <run>` com o nome da run atual.

Quando tudo funcionar, traga de volta da pasta da migração os arquivos ignorados de que ainda precisa e só então a apague: as conversas podem conter segredos.
