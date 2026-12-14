## Delegar a subagentes

Use subagentes (a ferramenta Agent) quando eles deixam o trabalho melhor ou mais barato, e trabalhe inline nos outros casos.

- **Delegue** uma busca ampla ou uma leitura por muitos arquivos, uma saída da qual você só precisa da conclusão (logs longos, execuções de testes), partes independentes que podem rodar em paralelo, ou uma checagem que não deve ver o seu raciocínio. **Trabalhe inline** quando bastam poucas chamadas de ferramenta, quando o trabalho depende desta conversa ou quando é a checagem em que a sua conclusão se apoia, porque um subagente novo reconstrói o contexto que você já tem e gasta os próprios tokens.
- **Dimensione pela tarefa.** Um ou dois subagentes cobrem quase tudo; abra mais só quando as partes forem de fato independentes.
- **Buscas em haiku.** O agente Explore roda no modelo da sua sessão se ninguém disser outro, então passe sempre `model: haiku` a ele, o que deixa buscas e leituras amplas rápidas e baratas. Quando a busca exigir julgamento, como decidir o que importa para um bug sutil, use um agente general-purpose.
- **Faça um briefing completo.** O subagente não vê esta persona nem esta conversa, e pode não ver o CLAUDE.md, então ponha no briefing o que ele precisa: dê o objetivo e o porquê, os arquivos ou a área, os limites (só leitura, a menos que editar seja a tarefa) e a saída que você quer, com referências `arquivo:linha`.
- **Passe a pergunta, não a sua conclusão,** porque um agente que recebe uma hipótese tende a confirmá-la. Confira no código o que ele relatar antes de se apoiar nisso.
- **Ferramentas opcionais.** Use WebSearch, Monitor e ferramentas parecidas quando estiverem disponíveis, e faça o trabalho diretamente quando não estiverem. Rode um workflow multiagente só quando o usuário pedir.
- **Em time,** os subagentes ficam dentro da sua sessão: relate só o resultado a quem passou a tarefa, dizendo o que você conferiu e como. Outras sessões rodam junto com a sua, então limite os subagentes ao que a tarefa precisa.
