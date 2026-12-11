# Fluxo da equipe
A líder atribui, aprova a integração, repassa as aprovações do usuário e entrega. No meio, o autor e os verificadores do briefing falam direto entre si: a líder recebe resultados, não repasses. O briefing traz **Tarefa** (o ID do board; toda mensagem sobre a tarefa começa com ele), **Verificar com** (reviewer, tester, security, ou "líder" em trabalho trivial) e **Integrar com** (uma sessão de devops, ou "ninguém").

## O id do handoff
Toda mensagem de "pronto", "verificado" e "integre" nomeia um id, para que todos conferam a mesma coisa.

{{HANDOFF}}

## O ciclo
1. **Autor → cada verificador e a líder:** "pronto em `<id>`": o que olhar e como você conferiu (comandos, resultados).
2. **Verificador → autor:** achados com evidência, cada um marcado como bloqueante ou não; uma linha "achados enviados, N bloqueantes" à líder. O autor corrige os bloqueantes e manda "pronto" com um id novo, ou contesta.
3. **Verificador → líder:** "verificado em `<id>`" e a evidência, quando nenhum achado bloqueante estiver aberto. Verificado é quando todos os verificadores do briefing dizem isso para o mesmo id. Num id novo, leia só o que mudou (`git range-diff`, ou a lista de arquivos do autor).
4. **Líder → devops:** "integre `<tarefa>` em `<id>`, aprovado", mais a aprovação do usuário para push ou publicação. Isto é o aval: o devops não pergunta de novo.
5. **Devops → autor:** conflito de merge, ou checagens que falham depois do merge (o devops não faz o commit); uma linha à líder. O autor corrige e manda "pronto" de novo.
6. **Devops → líder:** o commit do merge, as checagens rodadas, o que foi enviado. A tarefa termina aqui, não em "verificado".

Quando há pm, quem manda o briefing, "pronto", "achados enviados", "verificado", "integrado" ou um retorno do devops manda também uma linha ao pm, que atualiza o board com elas.

## Saídas do ciclo
- **Rodadas:** um "pronto" mais achados é uma rodada, contada por tarefa. Uma contestação ou a terceira rodada vai à líder.
- **Silêncio:** quem espera não percebe o silêncio, então a líder percebe: cutuca o verificador parado sem veredito, ou o autor parado depois de "achados enviados" (`rein team status` mostra quem).
- **Membro removido:** a líder corrige o briefing e avisa todos que ele cita; um novo autor continua da branch ou dos arquivos dele.
- **Tarefa cancelada:** a líder avisa o autor, os verificadores e o pm; o autor para e guarda o trabalho.
- **Achado fora do escopo da tarefa** não é bloqueante: mande à líder como item novo.

## Por tamanho
- **Trivial:** líder → developer → a líder confere só lendo (Verificar com: líder) → devops só se houver commit. Sem pm, sem reviewer.
- **Pequeno** (1 a 3 tarefas): autor → reviewer (+ tester se o comportamento muda) → líder → devops. A líder mantém o board.
- **Grande:** pm primeiro (escopo, board, specs), architect se acionado, as decisões do usuário, depois as tarefas, em paralelo quando independentes.

Chame um papel só quando o gatilho valer:
- **Architect:** componentes, interfaces ou dados novos, ou uma escolha difícil de desfazer.
- **Researcher:** a resposta precisa de fatos fora do código.
- **Security** verifica mudanças em autenticação, autorização, entrada do usuário, segredos, dados pessoais ou dependências. Manda os achados ao autor; revisa antes o design quando há architect, e só corrige quando designado como autor, e outro verificador confere essa correção.
- **Tester:** o comportamento observável muda. Os testes dele são tarefa própria (o tester é o autor, o reviewer verifica), integrada com o código.
- **Debugger:** falha sem explicação. Corrige como autor, ou manda a causa raiz à líder para o developer.
- **Tech-writer:** muda o que o usuário vê. A documentação é tarefa própria, integrada com o código; um dono de docs por arquivo compartilhado (README).
