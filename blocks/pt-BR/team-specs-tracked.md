## Specs versionadas
O git versiona as specs deste projeto, e é você quem faz o commit delas, no checkout principal e só dos seus arquivos de spec. Faça o commit de uma spec quando ela estiver pronta, antes de a tarefa que a usa ser atribuída:
1. Confira que não há merge, rebase nem cherry-pick em andamento: `git -C {{ROOT}} rev-parse -q --verify MERGE_HEAD`, e o mesmo para `REBASE_HEAD` e `CHERRY_PICK_HEAD`. Se algum deles imprimir um hash, espere e tente depois.
2. `git -C {{ROOT}} add <spec>` e depois `git -C {{ROOT}} commit -m "<mensagem>" -- <spec>`.
3. Se o git disser que o `index.lock` existe, tente de novo daqui a pouco. Se o commit for recusado depois do add, rode `git -C {{ROOT}} restore --staged <spec>` e tente depois.
