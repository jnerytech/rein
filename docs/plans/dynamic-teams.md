# Pesquisa e proposta: equipes dinâmicas (`rein team --dynamic`)

> **Status:** implementado (0.12.0). Decisões na §9, plano na §8, desvios e pontos em aberto na §10.
> **0.13.0** muda duas decisões daqui (ver [coordinator-lifecycle.md](coordinator-lifecycle.md)): a dispensa
> deixa de ser agressiva — ociosos ficam (R6, substitui o item 5 da política e matiza D5) — e o teto padrão
> sobe de 4 para 8 (R7, substitui D2). Também entra a reativação de dispensados (`rein team add`).
> Documentação para o usuário: [README](../../README.md#dynamic-teams). Base: código de `src/team/`,
> `personas/*/coordinator.md`, [teams.md](teams.md) e [team-resume.md](team-resume.md).

## 1. Problema

Hoje quem monta a equipe é o usuário, antes de ver o trabalho (menu ou `--members`), e muitas vezes erra.
Na equipe `rein-forge-01`, por exemplo, o `sdd-01` ficou ocioso a sessão inteira e faltou um revisor
dedicado (a revisão caiu no arquiteto). A ideia é ter uma **opção** em que a equipe começa só com a
coordenadora (ou com um núcleo pequeno), e ela decide quem recrutar, quando, e quem dispensar.

O que já existe e serve de base:

- A coordenadora já pode rodar `rein team add <persona>` pelo Bash (persona, passo 6). O membro sobe em
  tmux, entra no registro (`run.members`) e se apresenta por mensagem.
- O `{{TEAM}}` da coordenadora é fixo depois do start. Ela usa `rein team status` para ver a equipe
  atual. A lista de personas disponíveis já está no prompt dela.
- O `rein team resume` regenera o `{{TEAM}}` a partir do registro, então membros adicionados voltam.
- **Não existe** dispensar um membro só: `rein team stop` para todos.
- **Não existe** limite: `add` aceita quantos membros vierem. Só há o aviso de custo acima de 5 no start.

## 2. Estado da arte

| Sistema | Como compõe a equipe | Lições |
|---|---|---|
| **CrewAI, processo hierárquico** | Um *manager agent* (automático ou próprio) distribui tarefas entre agentes **já definidos** e valida os resultados. A delegação passou a vir desligada por padrão, "para dar controle explícito" ([docs](https://docs.crewai.com/en/learn/hierarchical-process)) | O gerente escolhe **quem** faz, não **quem existe**. Até eles recuaram para delegação explícita |
| **AutoGen / AG2, SelectorGroupChat** | Um LLM escolhe o próximo a falar dentro de um conjunto fixo, a partir da *description* de cada agente. Uma *candidate function* pode estreitar a escolha ([docs](https://microsoft.github.io/autogen/dev/user-guide/agentchat-user-guide/tutorial/selector-group-chat.html)) | A seleção depende de descrições boas (o rein já as tem nas personas). Limites em código, fora do LLM, estreitam as escolhas |
| **Magentic-One** (Microsoft) | O orquestrador mantém um *task ledger* (fatos e plano) e um *progress ledger* (está progredindo? quem age agora?), e replaneja depois de 2 ou mais passos sem progresso ([artigo](https://arxiv.org/abs/2411.04468), [blog](https://www.microsoft.com/en-us/research/articles/magentic-one-a-generalist-multi-agent-system-for-solving-complex-tasks)) | Um quadro explícito com detecção de "parado" é o que a persona coordinator já pede (quadro de tarefas). Serve de gatilho para recrutar ou dispensar |
| **MetaGPT** | Papéis fixos de uma "empresa de software" (PM, arquiteto, engenheiro…) presos a SOPs, que trocam artefatos estruturados ([artigo](https://arxiv.org/abs/2308.00352)) | Papéis estáveis e entregáveis claros funcionam bem. Dinamismo não é requisito para qualidade |
| **LangGraph supervisor / OpenAI Agents SDK** | O supervisor roteia para workers por *handoff tools*. O SDK separa *handoff* (o especialista assume) de *agents as tools* (o gerente mantém o controle) ([LangGraph](https://docs.langchain.com/oss/python/multi-agent), [OpenAI](https://developers.openai.com/api/docs/guides/agents/orchestration)) | O conjunto de agentes é declarado. O dinâmico é o roteamento, não a composição |
| **AgentVerse** | Recrutamento de "especialistas": um recrutador gera a composição do grupo por tarefa e a ajusta conforme o feedback ([artigo](https://arxiv.org/abs/2308.10848)) | É o precedente direto de "a coordenadora monta a equipe" |
| **DyLAN** | Seleção da equipe em duas fases: uma rodada preliminar mede a contribuição de cada agente (*Agent Importance Score*) e os de baixo desempenho são desativados (+13% em MATH e HumanEval) ([artigo](https://arxiv.org/abs/2310.02170)) | Dispensar quem não contribui melhora o resultado, não só o custo |
| **Claude Code agent teams** | O *lead* cria os teammates em linguagem natural: escolhe o número ou usa o que o usuário pedir. É experimental, com limitações conhecidas em retomada, coordenação e encerramento ([docs](https://code.claude.com/docs/en/agent-teams)) | É o "dinâmico puro". Relatos: teammates ociosos ainda consomem tokens quando recebem notificações, e o lead não distingue ocioso de morto ([issue #29271](https://github.com/anthropics/claude-code/issues/29271), [guia de custos](https://eirwin.github.io/agent-team-topologies/docs/cost-guide.html)). Os guias recomendam equipes de 3 a 5 |
| **Anthropic Research (orquestrador + subagentes)** | O lead cria subagentes por subtarefa, em paralelo. Supera o agente único em 90,2% na avaliação interna, mas "queima tokens rápido". O uso de tokens explica 80% da variação de desempenho ([post](https://www.anthropic.com/engineering/multi-agent-research-system)) | Recrutamento sob demanda funciona quando as tarefas são paralelas e valiosas o bastante para pagar o custo |

Contrapontos:

- **"Don't Build Multi-Agents"** (Cognition): o maior risco é a perda de contexto. Um agente recrutado com
  uma descrição parcial erra a subtarefa; agentes que escrevem em paralelo tomam decisões implícitas
  conflitantes ([post](https://cognition.ai/blog/dont-build-multi-agents)). O follow-up de 2026 diz que
  multiagente passou a funcionar em casos delimitados, e o alerta continua valendo para "enxames de
  escritores paralelos" ([post](https://cognition.ai/blog/multi-agents-working)).
- **MAST** (Berkeley, NeurIPS 2025): em 200 traces de 7 frameworks, as falhas se concentram em design do
  sistema, desalinhamento entre agentes e verificação, e pedem mudança estrutural, não prompt
  ([artigo](https://arxiv.org/abs/2503.13657)).

**O que funciona:** um orquestrador com quadro explícito; papéis com descrições claras; limites
aplicados em código; dispensar quem não contribui; recrutar para frentes de trabalho **independentes**.

**O que falha:** explosão de agentes e de custo; recrutados sem contexto suficiente; vários escritores
no mesmo código; um líder que não sabe quem está ocioso ou morto; encerramento e retomada frágeis.

## 3. Requisitos e atributos de qualidade

- **Opcional:** equipes fixas continuam iguais; o dinâmico é escolha no start (flag, item de menu ou
  arquivo de equipe).
- **Custo limitado:** um teto de membros simultâneos aplicado em código (padrão proposto: 4), não só no
  prompt.
- **Controle:** o usuário escolhe quais personas podem ser recrutadas e o modelo/effort padrão dos
  recrutados.
- **Visibilidade:** cada recrutamento e cada dispensa aparecem para o usuário (uma linha da coordenadora
  e `rein team status`).
- **Reversível e retomável:** um membro dispensado não volta no `resume`, e seu nome não é reaproveitado
  (senão o `findSavedSession` retomaria a conversa antiga com o mesmo nome).

## 4. Opções

### A. Só persona: política de recrutamento no prompt, núcleo opcional
Permitir equipe com zero membros (`rein team --members ''` ou o item "Dynamic" no menu) e acrescentar à
persona coordinator uma seção "quando recrutar, reusar e dispensar". Nada mais no código.

- **Prós:** quase sem código; dá para experimentar já.
- **Contras:** sem teto real (o LLM pode recrutar 8); não dá para dispensar, então os ociosos ficam até o
  `stop`; o usuário não controla personas, modelo nem custo.

### B. Flag `--dynamic` + limites aplicados pelo `rein` + `rein team remove` (recomendada)
- `rein team --dynamic [--members núcleo] [--max N] [--allow p1,p2] [--recruit-model m] [--recruit-effort e]`,
  item **Dynamic team** no menu, e `"dynamic": { "max": 4, "allow": [...], "model": "...", "effort": "..." }`
  no arquivo de equipe.
- A política vai para `run.options.dynamic`. O `rein team add` passa a aplicar `max` (membros ativos) e
  `allow`, e usa `model`/`effort` padrão nos recrutados. Uma violação dá erro claro, que a coordenadora lê
  no Bash.
- Novo `rein team remove <member>`: mata o tmux, marca `removedAt` no `RunMember` e mantém o membro no
  registro (para não reaproveitar o nome). `status`, `resume`, `{{TEAM}}` e o preâmbulo ignoram os
  removidos.
- Em runs dinâmicos, o `{{TEAM}}` ganha uma seção de política: limites, quando recrutar, reusar e
  dispensar, e anunciar cada mudança ao usuário em uma linha.

- **Prós:** custo limitado de verdade; dispensa resolve os ociosos; reaproveita `add` e `resume`;
  equipes fixas também ganham `remove`.
- **Contras:** mais superfície (flags, campo no registro); a qualidade das decisões continua dependendo
  do prompt.

### C. Recrutamento por tarefa com dispensa automática
Cada tarefa delegada cria um membro novo, e o membro é dispensado ao mandar o relatório (como os
subagentes do Research da Anthropic).

- **Prós:** nenhum ocioso; a equipe é sempre do tamanho do trabalho em curso.
- **Contras:** partida a frio em toda tarefa: cada recrutado relê o projeto, o que custa tokens e tempo,
  e perde o contexto acumulado (que é justamente o valor de um membro de longa duração, segundo a
  Cognition). "Relatório enviado" não é um evento que o `rein` veja (o rein não lê as mensagens), então a
  dispensa automática exigiria hooks ou heurística de ociosidade. Para tarefas curtas e de leitura, a
  coordenadora **já tem** os subagentes nativos do Claude Code, que fazem isso melhor e mais barato.

### Comparação

| Critério | A. Só prompt | **B. Flag + limites + remove** | C. Por tarefa |
|---|---|---|---|
| Teto de custo | não | **sim (em código)** | sim, mas com churn |
| Membros ociosos | ficam | **dispensáveis** | nenhum |
| Contexto acumulado | sim | **sim** | perdido a cada tarefa |
| Código | ~0 | **médio** (args, registry, add, remove, prompt) | alto (detectar fim de tarefa) |
| Controle do usuário | baixo | **alto** (allow, max, modelo) | médio |
| Risco de explosão de agentes | alto | **baixo** | médio |

## 5. Recomendação

**B, entregue em dois passos**, com uma política no prompt que prefere poucos membros de longa duração.
Para tarefas curtas e só de leitura, a coordenadora usa subagentes em vez de recrutar.

Por quê: ataca os dois problemas observados (o ocioso via `remove`, o especialista que faltou via
recrutamento), com o teto em código que todas as fontes pedem. Também mantém os membros persistentes,
que é o diferencial do rein frente aos subagentes. C troca ociosidade por partida a frio e por perda de
contexto, que custa mais. A sozinha não limita custo.

Trade-offs aceitos:

- A decisão de **quando** recrutar fica com o LLM (prompt), e só os **limites** ficam no código.
- A coordenadora recruta e dispensa **sem pedir aprovação**, dentro dos limites, e anuncia cada mudança
  (decisão D1). Coerente com o yolo; o controle do usuário está nos limites (`max`, `allow`) e no anúncio.

**Decisões de mão única:** o formato de `dynamic` no arquivo de equipe e o `removedAt` no registro (dados
persistidos). Ambos são aditivos e opcionais, sem migração. O resto é de mão dupla.

### Política da coordenadora (seção do `{{TEAM}}` em runs dinâmicos)

1. **Comece pequena.** Antes de recrutar, planeje o quadro. Recrute só para uma frente de trabalho
   **independente e substancial** (vários passos, arquivos próprios) que nenhum membro atual cubra bem.
2. **Reuse antes de recrutar.** Um membro ocioso com persona próxima recebe a tarefa. Um mesmo persona só
   ganha segundo membro quando há duas frentes paralelas em **arquivos disjuntos**.
3. **Subagente para o pequeno.** Para buscas, leituras e verificações curtas, use subagentes nativos, não
   `rein team add`.
4. **Briefing completo ao recrutar.** O recrutado não tem o histórico. Mande objetivo, contexto, arquivos e
   decisões já tomadas (o alerta da Cognition).
5. ~~**Dispense quem não tem trabalho planejado.**~~ *Substituído na 0.13.0 (R6):* mantenha ociosos; dispense
   só por vaga perto do limite ou quando o membro claramente não tiver mais papel.
6. **Anuncie.** Para cada recrutamento ou dispensa, uma linha ao usuário: quem, por quê e quantos membros
   ativos agora (de `max`).
7. **Respeite os limites.** Se o `add` recusar por `max` ou `allow`, dispense alguém ou faça você mesma; não
   contorne o limite.
8. **Não peça aprovação** para recrutar ou dispensar; anunciar basta (D1). Dispensar é decisão sua: o rein
   não dispensa ninguém sozinho por ociosidade (D5).

## 6. UX

```
rein team --dynamic                         # só a coordenadora; max 4, todas as personas, modelo/effort da equipe
rein team --dynamic --members developer     # núcleo inicial + recrutamento (o núcleo conta no max)
rein team --dynamic --max 3 --allow developer,reviewer,tester --recruit-model sonnet --recruit-effort medium
rein team remove <member> [--run <run>]     # dispensa um membro (equipes fixas e dinâmicas)
```

- `--max`, `--allow`, `--recruit-model` e `--recruit-effort` só valem com `--dynamic` (erro sem ele).
  `--members` sem `--dynamic` segue exatamente como hoje (D4).
- `max` conta os membros **ativos** (não removidos), núcleo incluído; padrão 4 (D2). Núcleo maior que `max`
  é erro no start.
- Recrutados herdam modelo/effort da equipe (`--model`/`--effort`); `--recruit-model`/`--recruit-effort`
  trocam só para os recrutados (D3). No `add` de um run dinâmico: `dynamic.model ?? options.model` (idem
  effort), gravado no `RunMember`. O núcleo usa as regras de hoje.
- **Menu:** em *Team*, um item **Dynamic team** ao lado de **New team** ("the coordinator recruits as
  needed"). Ele pergunta o núcleo (opcional, multiselect que aceita vazio), o máximo (padrão 4), as
  personas permitidas (padrão: todas) e o modelo/effort da equipe, com um "same as the team" para os
  recrutados como padrão.
- **Arquivo de equipe:** `members` pode ser vazio se `dynamic` estiver presente; todo campo de `dynamic` é
  opcional (`{}` = padrões):
  ```json
  { "coordinator": { "persona": "coordinator", "model": "opus" },
    "members": [],
    "dynamic": { "max": 4, "allow": ["developer", "reviewer", "tester"], "model": "sonnet", "effort": "medium" } }
  ```
- **`status`:** cabeçalho `dynamic · 2/4 active members` em runs dinâmicos; membros removidos aparecem com
  estado `removed` (sem comando de attach). Em equipes fixas, só a linha `removed`.
- **Nome do run:** equipe ad hoc dinâmica usa `dynamic` como nome padrão (`rein-dynamic-01`).

## 7. Riscos e custos

| Risco | Mitigação |
|---|---|
| Tokens: cada membro é uma sessão inteira (relatos de 4× a 7× uma sessão; o Research da Anthropic gasta ~15×) | `max` em código; modelo mais barato para recrutados; política "reuse antes de recrutar" |
| Partida a frio de cada recrutado (relê o projeto) | Recrutar para frentes longas; subagentes para o curto; briefing completo |
| Membros ociosos | No rein, um membro ocioso **não** faz turnos sozinho (só acorda com mensagem): **premissa adotada pelo usuário na 0.13.0** (R6) e verificada no e2e da 0.13.0
(transcript de um ocioso inalterado por ~5 min). O custo é memória (~200–330 MB por processo `claude`) e ruído no `ListAgents`; por isso, a partir da 0.13.0, ociosos ficam e `remove` é para liberar vaga |
| Conflito de arquivos com mais escritores | Regra já existente "combine antes de editar"; política: segundo membro da mesma persona só com arquivos disjuntos. Worktree por membro continua no IDEAS |
| Prompt fixo da coordenadora (`{{TEAM}}` desatualiza) | Ela já usa `rein team status`; num run dinâmico, o `{{TEAM}}` diz explicitamente que a lista inicial muda e que `status` é a fonte |
| Preâmbulo dos membros desatualiza | Já acontece com `add`: novos membros se apresentam. Com `remove`, a coordenadora avisa quem ainda falaria com o removido (instrução na política) |
| Mensagem para membro removido | O `SendMessage` falha (sessão não listada). O remetente pergunta à coordenadora |
| `resume` de equipe dinâmica | O registro já grava membros adicionados (`add` faz `writeRun`), e o `resume` os revive. Falta só ignorar `removedAt` |
| Reaproveitar nome de membro removido retomaria a conversa antiga | Removidos continuam em `run.members`, então a numeração nunca reusa o nome |
| A coordenadora contornar o limite | O limite está no `add`. Ela teria que rodar `claude` à mão para fugir dele (fora do rein); a persona proíbe |

## 8. Plano de implementação (cada passo vai para produção sozinho)

**Passo 1 — `rein team remove <member> [--run <run>]`** (equipes fixas e dinâmicas, D6)
- `registry.ts`: `removedAt?: string` em `RunMember` (opcional, sem migração); helper `activeMembers(run)`
  = membros sem `removedAt`.
- `args.ts`: `{ kind: 'remove'; member: string; run?: string }` via `readSimple(rest, 1, ...)`;
  `definition.ts`: `remove` em `RESERVED_TEAM_NAMES`.
- `commands.ts`: `removeMember(run, name)`. Resolve o membro como o `attachMember` (nome, ou persona com um
  único membro; extrair o resolvedor comum). Faz `killSession(tmux)` (ignora "não existe"), grava
  `removedAt` e `writeRun`. Erros: membro inexistente; já removido; nome de coordenadora. `memberState`
  devolve `removed` para removidos, sem consultar tmux; `attachMember` recusa removido.
- Ignorar removidos em: `planResume`/`isResumable`/`resumeHint` (`launch.ts`, `commands.ts`),
  `printMembers`, `teamDescription` e `teammateLines` (`member.ts`), e `isRunActive`. **Não** ignorar em
  `addMember`: `taken` continua com todos os nomes, então a numeração nunca reaproveita o nome de um
  removido (senão o `findSavedSession` retomaria a conversa antiga).
- `index.ts`: `case 'remove'` com `pickRun`; saída `Removed <name> from team <run>.` Se um membro remover a
  si mesmo, o próprio processo morre no meio do comando: aceito; o registro é gravado **antes** do kill.
- `help.ts`: linha `rein team remove <member> [--run <run>]   Stop one member and drop it from the team`.
  Persona coordinator (en e pt-BR), passo 6: dispensar com `rein team remove` quem não tem trabalho.
- Testes: args; `removeMember` (gravação, erros, persona única); `planResume` ignora removido; `add` depois
  de `remove` gera `-02`; `teamDescription`/preâmbulo sem o removido.

**Passo 2 — `--dynamic` e limites no `add`** (D1–D4)
- `definition.ts`: `dynamic?: { max?: number; allow?: string[]; model?: string; effort?: string }` em
  `TeamDef`; `validateTeam` aceita zero membros **só** com `dynamic`; valida `max` inteiro ≥ 1, personas de
  `allow` existentes, e núcleo ≤ `max`. Constante `DEFAULT_DYNAMIC_MAX = 4`.
- `registry.ts`: `options.dynamic?: { max: number; allow?: string[]; model?: string; effort?: string }`
  (com `max` já resolvido) em `TeamRun`; `createRun` copia de `def.dynamic`.
- `args.ts`: `--dynamic`, `--max <n>`, `--allow a,b`, `--recruit-model <m>`, `--recruit-effort <e>`.
  Os quatro últimos sem `--dynamic` → erro. `--dynamic` dispensa `--members` e o nome de equipe salva;
  com equipe salva, liga ou sobrepõe o `dynamic` dela. Nome padrão do run ad hoc: `dynamic`.
- `index.ts` (`withOverrides`/`start`): monta `def.dynamic` a partir das flags.
- `launch.ts` (`addMember`): se `run.options.dynamic`, recusa quando `activeMembers(run).length >= max`
  (`Team <run> already has <max> active members (its limit). Remove one with rein team remove <member> first.`)
  e quando a persona está fora de `allow` (`Persona "<p>" is not allowed in team <run>. Allowed: …`). O
  recrutado ganha `model: dynamic.model ?? options.model` e `effort: dynamic.effort ?? options.effort`
  no `RunMember`. Equipes fixas: `add` sem mudança.
- `startTeam`: com zero membros, pula tmux, trust e a lista de attach, e abre só a coordenadora (o `add`
  posterior já exige tmux). `--print-cmd` idem.
- Testes: args (combinações e erros), `validateTeam` (zero membros, núcleo > max, allow inválido),
  `addMember` (limite, allow, modelo/effort herdados e trocados), `createRun` com `dynamic`.

**Passo 3 — política no `{{TEAM}}`**
- `member.ts` (`teamDescription`): em runs dinâmicos, acrescentar a seção da §5 (em inglês, como o resto do
  `{{TEAM}}`), com os valores do run: `max`, `allow` (ou "any persona"), modelo dos recrutados, e a frase
  "the member list above is only the starting point; `rein team status` is the source of truth".
- `printStatus`: cabeçalho `dynamic · N/max active members`.
- Teste de conteúdo (com e sem `dynamic`, com e sem `allow`).

**Passo 4 — menu e arquivo de equipe**
- `menu.ts`: item **Dynamic team** logo após **New team**. Fluxo: coordenadora → núcleo (multiselect, aceita
  vazio) → `max` (select 2–6, padrão 4) → personas permitidas (todas | escolher) → idioma → modelo/effort
  da equipe → modelo/effort dos recrutados ("same as the team" por padrão) → nome (sugestões, padrão
  `dynamic`) → salvar. O resumo mostra a política.
- `saveTeam`/`listTeams` já gravam e leem o `TeamDef` inteiro; só conferir que `dynamic` passa (teste).

**Passo 5 — docs e e2e** (tech-writer + developer)
- README (Teams: dinâmica e `remove`), `rein team --help`, nota de status neste doc.
- E2E (haiku, repo temporário): `rein team --dynamic --max 2`; um pedido com duas frentes. Conferir que ela
  recruta ≤ 2 e anuncia; que um terceiro `add` é recusado com a mensagem do limite; que ela dispensa com
  `remove` ao fim; e que `resume` depois do `remove` não revive o removido.

Os passos 1 a 3 já entregam a opção pela linha de comando; o 4 é conveniência; o 1 vale sozinho para
equipes fixas.

## 9. Decisões (respondidas pelo usuário em 2026-12-10)

### D1. Recrutar sem pedir aprovação
- **Status:** aceita.
- **Contexto:** a coordenadora roda `add` pelo Bash, sem terminal para confirmar, e a equipe já é yolo.
- **Decisão:** a coordenadora recruta e dispensa sozinha, dentro dos limites, e anuncia cada mudança ao
  usuário em uma linha. Não existe modo "perguntar antes" (nada de `approve`).
- **Consequências:** o controle do usuário está nos limites e no anúncio; menos superfície.

### D2. Teto padrão de 4 membros ativos
- **Status:** substituída na 0.13.0 por R7 (padrão 8). Texto original: `max` conta membros não removidos, núcleo incluído; `--max` ajusta.

### D3. Recrutados herdam modelo e effort da equipe
- **Status:** aceita. `--recruit-model`/`--recruit-effort` (e `dynamic.model`/`dynamic.effort`) trocam só
  para os recrutados.

### D4. Dinâmica é uma opção, não o padrão
- **Status:** aceita. Item **Dynamic team** ao lado de **New team** no menu; `--members` sem `--dynamic`
  continua como hoje.

### D5. Dispensa só a critério da coordenadora
- **Status:** aceita (decisão da coordenadora da equipe, seguindo a recomendação).
- **Decisão:** sem dispensa automática por ociosidade; o rein não ganha supervisor.
- **Consequências:** ociosos dependem da política do prompt; revisitar se o e2e mostrar acúmulo.
- **0.13.0 (R6):** continua sem dispensa automática, e a política passa a **manter** ociosos; dispensar só
  por vaga ou falta de papel.

### D6. `rein team remove` vale para equipes fixas e dinâmicas
- **Status:** aceita (decisão da coordenadora da equipe, seguindo a recomendação).
- **Consequências:** resolve membros ociosos de equipes fixas (o caso do `sdd-01`) e entra primeiro.

## 10. Implementação (0.12.0)

### Desvios do plano

- **`rein team add` exige pasta confiável**, como o start, em equipes fixas e dinâmicas
  (`requireTrusted` em `addMember`). Antes só exigia tmux. Um membro novo em pasta não confiável
  travaria no prompt de confiança sem ninguém para responder.
- **Modelo e effort dos recrutados ficam gravados no `RunMember`.** Em run dinâmico, `newMember` grava
  `dynamic.model ?? options.model` (idem effort). Assim o `resume` e o `status` não dependem de recalcular
  a regra. O núcleo segue as regras de sempre.
- **Mensagem própria para `remove coordinator`.** `rein team remove coordinator` (ou `coordinator-NN`)
  responde `The coordinator is not a member; stop the whole team with rein team stop <run>.`, em vez do
  genérico "no member".
- **Política, item 5:** além de pedir o relatório final, a coordenadora avisa os membros que trabalhavam
  com o removido. A persona coordinator (en e pt-BR, passo 6) diz o mesmo, também para equipes fixas.
- **O menu dinâmico não pede nomes ao Claude.** Os membros ainda não são conhecidos, então a sugestão de
  nome usa só `dynamic` e as ideias do próprio rein, sem a chamada ao haiku.

### Correções depois da revisão

- **Trava por equipe.** `add`, `remove`, `resume` e `stop` leem, mudam e gravam o registro sob
  `<run>.lock` no state dir (`withRunLock`/`updateRun` em `src/team/registry.ts`). `updateRun` relê o
  registro do disco dentro da trava, então um comando não apaga a mudança de outro (por exemplo, dois
  `add` ao mesmo tempo, que sem a trava podiam ler a mesma contagem de membros e passar juntos do `max`). Quem espera desiste depois de
  5 s com `Team <run> is busy: another rein team command (pid N) holds <path>. Try again in a moment.`
  Uma trava de processo morto (ou sem pid e mais velha que o tempo de espera) é retomada sozinha.
- **`stopRun` sob a trava.** O `stop` marca `stoppedAt` dentro da trava antes de matar as sessões, então
  um `add` simultâneo ou é visto pelo `stop`, ou é recusado depois.
- **`add` com nome de tmux ocupado.** Se já existe uma sessão tmux com o nome do novo membro, o `add`
  recusa e manda fechá-la (`tmux kill-session -t <nome>`), em vez de registrar um membro sem sessão.
- **`--save` não grava equipe inválida**, a mensagem de pasta não confiável termina em "run the command
  again" (vale para o `add`), e o aviso de custo também dispara quando o limite dinâmico passa de 5.
- **Menu:** em "Choose per session", o padrão dos recrutados aparece como "Claude Code's default" (não há
  modelo de equipe); em "Same for everyone", como "same as the team".

### Em aberto

- **`startTeam` não usa a trava.** Ele cria um run com id novo, então não disputa registro com outro
  comando; dois starts simultâneos na mesma pasta ainda dependem só do `nextRunId`.
- **A trava é só local.** É um arquivo no state dir desta máquina; não protege state compartilhado entre
  máquinas (por exemplo, em pasta de rede).
- **`nextRunId` pode reaproveitar um id de run** se `~/.local/state/rein/teams/` for apagado (mesmo ponto
  de [team-resume.md](team-resume.md) §13).
- **Dispensa depende do LLM.** No e2e, a coordenadora só dispensou um membro ocioso quando o usuário
  pediu, apesar do item 5 da política. D5 manda revisitar se ociosos se acumularem. Na 0.13.0 a política
  passou a manter ociosos (R6), então isso deixou de ser um problema.
- ~~**Custo de membros ociosos não medido.**~~ *Verificado na 0.13.0:* no e2e, o transcript de um membro
  ocioso ficou inalterado por ~5 min, então ele não gasta tokens sem receber mensagem (premissa da §7 e
  de R6 confirmada).
