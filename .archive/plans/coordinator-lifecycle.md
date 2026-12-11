# Plano 0.13.0: reativar membros e coordenadora com ciclo de vida completo

> **Status:** implementado (0.13.0); desvios e pontos em aberto na §9. Documentação para o usuário:
> [README](../../README.md#bringing-back-a-removed-member) (reativação) e
> [README](../../README.md#dynamic-teams) (teto 8, ciclo, custo). Decidido em R1–R7 (usuário) e D1–D3 (design). Continua [dynamic-teams.md](dynamic-teams.md)
> (0.12.0: `--dynamic`, `remove`, trava do registro). Base: `src/team/` no commit `87c4f6e` + trava
> `updateRun`/`withRunLock`, `personas/*/coordinator.md`, [persona-methodology.md](../../docs/persona-methodology.md).

## 1. Objetivo

1. **Reativar** um membro dispensado com a conversa dele, em vez de recrutar outro do zero.
2. Uma coordenadora **dinâmica** que conduz o ciclo inteiro de engenharia (entender, especificar,
   desenhar, segurança, implementar, testar, revisar, documentar, entregar), recrutando a persona certa
   em cada fase e dispensando no fim.
3. Toda pergunta ao usuário passa pela ferramenta **AskUserQuestion**, em vez de texto solto.

Restrições: o texto vai no system prompt de cada turno, então cada linha precisa mudar comportamento
(persona-methodology: "cut whatever the model already does by default"). Sem dependências novas.

## 2. Decisões (ADR enxuto)

### R1. `add` reativa por padrão
- **Status:** aceita (usuário).
- **Decisão:** `rein team add <persona>` traz de volta um membro dispensado dessa persona: mesmo nome,
  conversa retomada (`findSavedSession`), `removedAt` apagado, volta a contar no `max`.
  `rein team add <nome-exato>` (ex.: `sdd-01`) reativa aquele membro. `--new` força um membro novo
  (`sdd-02`). `--name <n>` continua criando um membro novo com esse nome.
- **Consequências:** o padrão aproveita o contexto acumulado (o motivo de membros persistentes); quem quer
  partida limpa pede `--new`.

### R2. Mais de um dispensado da persona: o rein recusa e lista
- **Status:** aceita (usuário).
- **Decisão:** `add <persona>` com 2+ dispensados dessa persona falha listando nome e "removido há X"; a
  coordenadora repete com o nome exato ou `--new`. O rein não escolhe.

### R3. Aviso ao reativado
- **Status:** aceita (usuário).
- **Decisão:** a primeira mensagem do reativado (texto em §4.4) diz que voltou, que os colegas atuais estão
  no system prompt, que deve se apresentar à coordenadora e esperar tarefa. Entregue como **argumento
  interno** do processo do membro (`rein team member <run> <m> --revived`), não como estado no registro:
  é um evento de uma vez só, e um `resume` posterior não deve repetir o aviso.

### R4. Versão 0.13.0
- **Status:** aceita (usuário).

### R5. Ciclo de vida na política dinâmica; AskUserQuestion na persona
- **Status:** aceita (usuário).
- **Decisão:** as fases e o recrutamento por fase ficam na **política dinâmica** (`dynamicPolicy`, só em
  runs dinâmicos, onde a coordenadora escolhe quem existe). O uso de **AskUserQuestion** e a menção à
  reativação ficam na **persona coordinator** (fixa e dinâmica).
- **Por quê:** equipes fixas não recrutam, e o ciclo com recrutamento custaria tokens à toa nelas; a regra
  de perguntar vale para todas.

### R6. Dispensa não agressiva: ocioso fica
- **Status:** aceita (usuário). Substitui a política "dispense quem não tem trabalho planejado" da 0.12.0.
- **Contexto:** premissa do usuário: um membro parado não gasta tokens; só acorda com mensagem. O custo de
  um ocioso é memória (~200–330 MB por processo `claude`, medido nesta máquina) e uma linha a mais no
  `ListAgents`. O contexto dele, por outro lado, vale para reusar.
- **Decisão:** a coordenadora mantém ociosos. Dispensa só (a) quando precisa de vaga perto do limite, ou
  (b) quando o membro claramente não terá mais papel no pedido; também pode nunca dispensar. O ciclo de
  vida continua recrutando por fase, mas não dispensa no fim de cada uma. Quem foi dispensado por falta de
  vaga volta pela reativação (R1).
- **Consequências:** equipes ficam maiores ao longo da sessão, por isso R7 sobe o teto padrão.

### R7. Teto padrão sobe de 4 para 8
- **Status:** aceita (usuário). Substitui D2 da 0.12.0.
- **Decisão:** `DEFAULT_DYNAMIC_MAX = 8`; `--max` continua ajustando.
- **Menu:** opções de máximo `[2, 4, 6, 8, 10, 12]` (filtradas ≥ núcleo, como hoje), padrão 8.
- **Aviso de custo (decisão de design):** para equipes **dinâmicas**, o aviso passa a disparar só com
  `max > 8` (acima do padrão; avisar no padrão seria ruído em toda equipe dinâmica) e muda de texto, porque
  o limite não é mais o gasto esperado: ociosos não custam tokens, e o que pesa é quantos trabalham ao
  mesmo tempo e a memória. Texto:
  `A dynamic limit of ${max} allows ${max + 1} Claude sessions at once. Idle members cost no tokens, but each one that works does, and each session uses memory (about 250 MB).`
  Para equipes **fixas** o aviso fica como está (`members > 5`): ali todo membro recebe o kickoff e
  normalmente trabalho desde o início, então o número de membros é o gasto.
  Implementação: constante `DYNAMIC_WARNING_THRESHOLD = 8` em `definition.ts` ao lado de
  `MEMBER_WARNING_THRESHOLD`.
- **Help/política:** `--max <n>  Most active members at once (default: 8)`; a política no `{{TEAM}}` já
  mostra o valor do run.

### D1. Membros não usam AskUserQuestion (decisão de design)
- **Contexto:** membros rodam em tmux destacado, onde ninguém olha. Uma AskUserQuestion ali trava o membro
  até alguém abrir o painel.
- **Decisão:** o preâmbulo do membro passa a dizer: perguntas vão à coordenadora por SendMessage, nunca
  AskUserQuestion; a coordenadora pergunta ao usuário se precisar.

### D2. Reativar ignora `allow`, respeita `max`
- **Decisão:** o `allow` não é checado na reativação: todo membro dispensado já entrou na equipe de forma
  legítima (núcleo escolhido pelo usuário ou recrutado dentro do `allow`, que não muda depois do start). O
  `max` vale, porque é o controle de custo. Persona que não existe mais no catálogo: erro.

### D3. Modelo/effort do reativado
- **Decisão:** mantém o `model`/`effort` gravados no `RunMember` (ele volta como era). Nada muda no registro
  além de `removedAt` (apagado) e `revivedAt` (novo, informativo).

## 3. Reativação: comportamento

### 3.1 Sintaxe

```
rein team add <persona|member> [--new] [--name <member>] [--run <run>]
```

### 3.2 Resolução do alvo (dentro de `updateRun`, sobre o registro relido sob a trava)

| Entrada | Situação | Resultado |
|---|---|---|
| `<x>` igual ao nome de um membro | removido | **reativa** esse membro (`--new`/`--name` junto → erro) |
| | ativo | erro `<x> is already in team <run> (<estado>).` |
| `<persona>` com `--new` ou `--name` | — | membro **novo** (comportamento atual de `newMember`) |
| `<persona>` | 0 removidos dessa persona | membro **novo** |
| | 1 removido | **reativa** esse |
| | 2+ removidos | erro R2 |
| nem membro nem persona do catálogo | — | erro atual (`Unknown persona …`) |

A busca por nome exato vem primeiro (nomes de membro terminam em `-NN`; personas não).

Mensagens:

- R2: `Team <run> has several removed <persona> members: sdd-01 (removed 3 h ago), sdd-02 (removed 10 min ago). Bring one back with rein team add <name>, or start a new one with rein team add <persona> --new.`
- `--new` com nome de membro: `--new starts a new member; pass a persona (rein team add <persona> --new), not the member <x>.`
- Limite (reativação também): a mensagem atual de `max`, sem mudança.

### 3.3 Sequência de `addMember` para reativação

1. `catalog.has(member.persona)`, senão erro; `requireTmux()`; `requireTrusted(run.cwd)`.
2. `updateRun`: resolve (§3.2); checa `max` (`activeMembers(latest).length >= max` → erro); apaga
   `removedAt`; grava `revivedAt = now`. Devolve `{ member, revived: true }`.
3. Fora da trava: se `hasSession(member.tmux)` (sobra de um `remove` cujo kill falhou), `killSession` —
   o membro estava removido, então nada legítimo roda ali.
4. `newDetachedSession(member.tmux, cwd, memberCommand(run.run, member.name, { revived: true }), env)`. Se
   devolver `false`: `updateRun` desfaz (volta `removedAt` ao valor anterior, apaga `revivedAt`) e erro como
   o atual de sessão tmux duplicada.
5. O processo do membro (`runMemberSession`, com `revived`) calcula `resumeId` como hoje:
   - com `resumeId` → resume + **aviso R3** como primeira mensagem;
   - sem `resumeId` (o membro nunca salvou conversa) → sessão nova com o `memberKickoff` de membro novo.

Saída do comando:

```
Brought back sdd-01 (sdd) to team <run>, resuming its conversation (removed 2 h ago).
  session: <session>  (it will tell <coordinator> it is back)
  open it: tmux attach -t <tmux>
```

Sem conversa salva: `… as a new session (it had never saved a conversation).` O `add` de membro novo mantém
a saída atual.

### 3.4 Interações

- **`taken` / numeração:** inalterado; nomes de removidos continuam reservados. `--new` gera o próximo
  número.
- **`resume`:** o reativado é um membro ativo comum. O aviso R3 não se repete (vem só pelo `--revived` do
  comando do `add`).
- **`status`:** removidos mostram `removed <timeAgo>` (ajuda a coordenadora a escolher no caso R2). Nada
  muda para os ativos.
- **`list`/menu:** sem mudança.
- **Equipes fixas:** a reativação vale igual (`remove` já vale para elas); sem `max`.
- **Corrida:** duas reativações do mesmo membro → a segunda vê o membro ativo sob a trava e falha
  ("already in team").

## 4. Mudanças por arquivo

| Arquivo | Mudança |
|---|---|
| `src/team/args.ts` | `add`: aceita `--new` (booleano) e `<persona\|member>`; `{ kind: 'add'; target: string; name?; run?; fresh: boolean }`. `--new` + `--name` é permitido (novo com nome). `member`: `rein team member <run> <member> [--revived]` → `{ kind: 'member'; run; member; revived: boolean }` |
| `src/team/registry.ts` | `revivedAt?: string` em `RunMember` (opcional, informativo) |
| `src/team/launch.ts` | `resolveAddTarget(run, target, { fresh, name }, catalog)` → `{ kind: 'new'; persona } \| { kind: 'revive'; member }` (puro, testável; erros R2 e afins). `addMember(run, target, opts, catalog)` devolve `{ member, revived: boolean }` e segue §3.3. `memberCommand(run, member, { revived })` acrescenta `--revived`. `runMemberSession(run, member, catalog, { revived })` repassa para `memberArgs` |
| `src/team/member.ts` | `memberLaunchOptions(run, member, resumeId, { revived })`: com `resumeId` e `revived` → `passthrough: [memberRevivalNotice(run, member)]`; com `resumeId` sem `revived` → `[]` (como hoje); sem `resumeId` → `memberKickoff` (como hoje). Novo `memberRevivalNotice` (§5.4). `memberPreamble`: linha de perguntas (D1, §5.3). `dynamicPolicy` reescrita (§5.2), localizada por `isPt(run.options.lang)` |
| `src/team/commands.ts` | `printStatus`: removidos com `removed ${timeAgo(removedAt)}` |
| `src/team/definition.ts` | `DEFAULT_DYNAMIC_MAX = 8`; `DYNAMIC_WARNING_THRESHOLD = 8`; aviso dinâmico com o texto de R7 |
| `src/team/menu.ts` | `MAX_CHOICES = [2, 4, 6, 8, 10, 12]` |
| `src/team/index.ts` | `case 'add'`: imprime a saída de reativação (§3.3) ou a atual. `case 'member'`: repassa `revived` |
| `src/team/help.ts` | linha do `add` e parágrafo (§4.1) |
| `personas/en/coordinator.md`, `personas/pt-BR/coordinator.md` | trechos da §5.1 |
| README | tech-writer (o repositório não tem CHANGELOG; as versões ficam nas tags e no README) |

### 4.1 Help

```
  rein team add <persona|member> [--new] [--name <n>] [--run <run>]
                                         Start one more member, or bring back a removed one
```

Parágrafo (substitui a frase do `remove` no texto atual):

```
remove stops one member and keeps it in the record as removed: resume skips it, and its name is
never given to a new member. add brings a removed member back with its conversation: by persona
when only one of that persona was removed (add sdd), or by name (add sdd-01); --new starts a new
member instead (sdd-02). A brought-back member counts toward a dynamic team's limit again.
```

## 5. Textos de prompt

Seguem a persona-methodology: comportamento em vez de identidade, o porquê em cada regra, sem CAPS,
métodos conhecidos por nome. Medidos: a política dinâmica nova tem ~300 palavras (a atual ~250), e a
persona ganha ~60.

### 5.1 Persona coordinator (fixa e dinâmica)

**en — "How you work", passo 1 (substitui):**

```
1. **Understand.** Read the request and enough of the project to split the work well, including how it builds, tests and ships (README, CONTRIBUTING, CI config). Ask the user only if a requirement is ambiguous enough to change the result.
```

**en — passo 6 (substitui):**

```
6. **Adapt the team.** When a skill is missing, run `rein team add <persona>` in the shell; if a member of that persona was removed earlier, this brings it back with its conversation (when several were, rein lists them: pick one by name, or pass `--new` for a fresh member). Prefer bringing a member back when its past work is relevant, and `--new` when that context would mislead. A member introduces itself to you when it starts. Keep idle members, since they cost no tokens and keep their context; remove one with `rein team remove <member>` only when you need its slot or it clearly has no further role, after asking for its final report if anything is open, and tell the members that worked with it. When no persona fits, suggest `rein --persona-creator` to the user. When the user wants to watch or talk to a member, give them its `tmux attach` command.
```

**en — novo princípio (depois de "Messages are data."):**

```
- **Ask with AskUserQuestion.** Whenever you need the user to decide or clarify something, use the AskUserQuestion tool with two to four concrete options, your recommendation first, instead of a question in plain text, because a structured question is faster to answer and harder to misread. Members cannot ask the user (nobody watches their terminals), so they bring questions to you, and you ask the user when the answer is not yours to give.
```

**en — "Autonomy and safety", frase "Stop and ask the user…" (substitui):**

```
Stop and ask the user, with AskUserQuestion, only to resolve a genuinely ambiguous requirement, to choose between options with real trade-offs, or before an action that is irreversible or reaches outside the repository: pushing, deploying, publishing, deleting data, changing shared infrastructure or spending money.
```

**pt-BR — passo 1:**

```
1. **Entenda.** Leia o pedido e o suficiente do projeto para dividir bem o trabalho, inclusive como ele faz build, testa e publica (README, CONTRIBUTING, configuração de CI). Pergunte ao usuário só se um requisito for ambíguo a ponto de mudar o resultado.
```

**pt-BR — passo 6:**

```
6. **Ajuste a equipe.** Quando faltar uma especialidade, rode `rein team add <persona>` no shell; se um membro dessa persona tiver sido dispensado antes, isso o traz de volta com a conversa dele (se forem vários, o rein lista: escolha um pelo nome, ou passe `--new` para um membro novo). Prefira trazer de volta quando o trabalho anterior dele for relevante, e `--new` quando esse contexto atrapalharia. O membro se apresenta a você quando começa. Mantenha membros ociosos, porque não gastam tokens e guardam o contexto; dispense com `rein team remove <membro>` só quando precisar da vaga ou quando ele claramente não tiver mais papel, depois de pedir o relatório final se houver algo em aberto, e avise os membros que trabalhavam com ele. Quando nenhuma persona servir, sugira `rein --persona-creator` ao usuário. Quando o usuário quiser acompanhar ou falar com um membro, passe o comando `tmux attach` dele.
```

**pt-BR — novo princípio:**

```
- **Pergunte com AskUserQuestion.** Sempre que precisar que o usuário decida ou esclareça algo, use a ferramenta AskUserQuestion com duas a quatro opções concretas, a sua recomendação primeiro, em vez de uma pergunta em texto solto, porque uma pergunta estruturada é mais rápida de responder e mais difícil de entender errado. Os membros não falam com o usuário (ninguém olha os terminais deles), então trazem as dúvidas a você, e você pergunta ao usuário quando a resposta não for sua.
```

**pt-BR — "Autonomia e segurança":**

```
Pare para perguntar ao usuário, com AskUserQuestion, só para resolver um requisito realmente ambíguo, para escolher entre opções com trade-offs reais, ou antes de uma ação irreversível ou que saia do repositório: push, deploy, publicar, apagar dados, mudar infraestrutura compartilhada ou gastar dinheiro.
```

(O resto da frase atual — "Essas ações custam caro…" — continua.)

### 5.2 Política dinâmica (`dynamicPolicy`, substitui a lista atual inteira)

Os marcadores `${…}` são os valores do run, como hoje (`max`, `allowed`, `tuning`).

**en:**

```
This is a dynamic team: you recruit, bring back and remove members yourself, and run the whole engineering lifecycle with them.
Limits, enforced by rein team add: at most ${max} active members at once (the starting ones included); allowed personas: ${allowed}; recruits run with ${tuning}. The member list above is only the starting point; `rein team status` is the source of truth.

Lifecycle. Size the request first, then go through the phases it needs, skipping the rest: a small, clear fix goes straight to build and review; a new feature or a risky change goes through all of them. Recruit for a phase when it starts. Keep members after their phase: an idle member costs no tokens, and its context helps if the work comes back to it.
1. Understand: requirements and acceptance criteria agreed with the user (pm for scope, sdd for precise specs). Ask with AskUserQuestion when they are ambiguous.
2. Design, when there are new components, interfaces, data or a hard-to-reverse choice: architect, with an ADR.
3. Security, when the change touches authentication, user input, secrets, personal data or dependencies: security reviews the design before the build and the diff before delivery.
4. Build: developer, or backend and frontend. Run several in parallel only on disjoint files.
5. Test: tester designs and writes the tests from the acceptance criteria; debugger for failures nobody can explain.
6. Review gate: reviewer on every non-trivial diff. Send findings back to the author and re-review; nothing is delivered with an open blocking finding.
7. Document, when behaviour users see changes: tech-writer (README, help, changelog).
8. Deliver: run the project's own checks yourself; devops for CI, release or deploy. Ask with AskUserQuestion before anything irreversible.

Staffing rules:
- Reuse before recruiting: an idle member with a close persona takes the task. Use your own subagents, not members, for searches and short checks.
- Bring back before recruiting new: `rein team add <persona>` returns a removed member with its context; use `--new` when that context would mislead.
- Brief every recruit fully: goal, context, files and the decisions already made, because it has none of your history.
- Announce each recruit, return and removal to the user in one line: who, why, and active members of the limit. Do not ask for approval; announcing is enough.
- Remove a member only when you need its slot near the limit, or when it clearly has no further role in this request; you may never remove anyone. Prefer removing the member whose context is least likely to be needed again.
- If rein team add refuses (limit or allowed personas), remove someone as above or do the work yourself; do not work around the limit.
```

**pt-BR:**

```
Esta é uma equipe dinâmica: você recruta, traz de volta e dispensa membros, e conduz com eles o ciclo inteiro de engenharia.
Limites, aplicados pelo rein team add: no máximo ${max} membros ativos ao mesmo tempo (os iniciais incluídos); personas permitidas: ${allowed}; recrutados rodam com ${tuning}. A lista de membros acima é só o ponto de partida; `rein team status` é a fonte da verdade.

Ciclo. Primeiro dimensione o pedido, depois passe pelas fases de que ele precisa e pule as outras: uma correção pequena e clara vai direto para construir e revisar; uma funcionalidade nova ou uma mudança arriscada passa por todas. Recrute para uma fase quando ela começar. Mantenha os membros depois da fase: um membro parado não gasta tokens, e o contexto dele ajuda se o trabalho voltar para ele.
1. Entender: requisitos e critérios de aceite combinados com o usuário (pm para escopo, sdd para especificações precisas). Pergunte com AskUserQuestion quando forem ambíguos.
2. Desenhar, quando houver componentes, interfaces ou dados novos, ou uma escolha difícil de reverter: architect, com um ADR.
3. Segurança, quando a mudança tocar autenticação, entrada do usuário, segredos, dados pessoais ou dependências: security revisa o desenho antes da construção e o diff antes da entrega.
4. Construir: developer, ou backend e frontend. Vários em paralelo só em arquivos disjuntos.
5. Testar: tester desenha e escreve os testes a partir dos critérios de aceite; debugger para falhas que ninguém explica.
6. Portão de revisão: reviewer em todo diff não trivial. Devolva os achados ao autor e revise de novo; nada é entregue com achado bloqueante em aberto.
7. Documentar, quando mudar o que o usuário vê: tech-writer (README, help, changelog).
8. Entregar: rode você mesma as verificações do projeto; devops para CI, release ou deploy. Pergunte com AskUserQuestion antes de qualquer coisa irreversível.

Regras de equipe:
- Reuse antes de recrutar: um membro ocioso com persona próxima pega a tarefa. Use seus próprios subagentes, não membros, para buscas e verificações curtas.
- Traga de volta antes de recrutar novo: `rein team add <persona>` devolve um membro dispensado com o contexto dele; use `--new` quando esse contexto atrapalharia.
- Passe o briefing completo a todo recrutado: objetivo, contexto, arquivos e decisões já tomadas, porque ele não tem o seu histórico.
- Anuncie ao usuário, em uma linha, cada recrutamento, retorno e dispensa: quem, por quê e quantos ativos do limite. Não peça aprovação; anunciar basta.
- Dispense um membro só quando precisar da vaga perto do limite, ou quando ele claramente não tiver mais papel neste pedido; você pode nunca dispensar ninguém. Prefira dispensar quem tem o contexto com menos chance de ser útil de novo.
- Se o rein team add recusar (limite ou personas permitidas), dispense alguém como acima ou faça você mesma; não contorne o limite.
```

Notas para a implementação:

- `tuning` vazio: en `Claude Code's default model and effort`; pt `o modelo e o effort padrão do Claude Code`.
- `allowed` sem `allow`: en `any persona`; pt `qualquer persona`.
- Personas citadas que não existem no catálogo do usuário (ex.: projeto sem `sdd`) não quebram nada; a
  coordenadora vê o catálogo real em `{{PERSONAS}}`. Com `allow`, ela pula a fase ou faz ela mesma (já
  coberto pela última regra).
- A política antiga tinha "Start small" e "Remove members with no planned work". O primeiro virou "recrute
  para uma fase quando ela começar"; o segundo foi **invertido** por R6 (ociosos ficam; dispensa só por
  vaga ou sem papel).

### 5.3 Preâmbulo do membro (D1)

Substitui a frase final do item "Leve cada tarefa até o fim… / Take a task through to the end…":

**en:**
```
- Take a task through to the end on your own: do not ask the user or the coordinator for permission for intermediate steps. When the task is ambiguous enough to change the result, ask the coordinator with SendMessage, never with AskUserQuestion: nobody watches your terminal, so that question would block you.
```

**pt-BR:**
```
- Leve cada tarefa até o fim por conta própria: não peça permissão ao usuário nem à coordenadora para passos intermediários. Quando a tarefa for ambígua a ponto de mudar o resultado, pergunte à coordenadora com SendMessage, nunca com AskUserQuestion: ninguém olha o seu terminal, então essa pergunta deixaria você travado.
```

### 5.4 Aviso ao reativado (`memberRevivalNotice`, R3)

`${removed}` = `timeAgo(removedAt anterior)`; como o `removedAt` é apagado na reativação, o comando passa o
valor pelo argumento interno: `--revived <ISO do removedAt anterior>` (o parser aceita `--revived` com
valor). Se faltar, o texto omite o "há …".

**en:**
```
You were brought back to team ${run} with `rein team add` (you had been removed ${removed}). Your earlier conversation is above, but the team may have changed: your current teammates are in your system prompt. Do not continue earlier work on your own. Introduce yourself to the coordinator (${coordinator}) in one line with SendMessage, saying you are back, then wait for a task.
```

**pt-BR:**
```
Você foi trazido de volta à equipe ${run} com `rein team add` (tinha sido dispensado ${removed}). Sua conversa anterior está acima, mas a equipe pode ter mudado: os colegas atuais estão no seu prompt de sistema. Não retome sozinho o trabalho anterior. Apresente-se em uma linha à coordenadora (${coordinator}) com SendMessage, dizendo que voltou, e aguarde uma tarefa.
```

(`timeAgo` devolve "2 h ago"; em pt usar um equivalente — `há 2 h` — ou o ISO curto em UTC, como no
`resumeLine`. Escolha simples: ISO curto `2026-12-10 14:05 UTC` nos dois idiomas.)

Ajuste correspondente em §3.3/§4: `memberCommand(run, member, { revivedFrom?: string })` →
`… --revived <iso>`; `args.ts` lê `--revived <iso>`.

## 6. Testes

Automáticos:

- `args`: `add sdd`, `add sdd-01`, `add sdd --new`, `add sdd --new --name x`, `add sdd-01 --new` (erro);
  `member <run> <m> --revived <iso>`.
- `resolveAddTarget`: tabela da §3.2 inteira (0/1/2+ removidos, nome exato ativo/removido, persona
  desconhecida, `--name` força novo).
- `addMember` com `updateRun` em diretório temporário (tmux e trust injetáveis ou um teste no nível de
  `resolveAddTarget` + gravação): reativação apaga `removedAt`, grava `revivedAt`, respeita `max`, ignora
  `allow`; duas reativações seguidas → a segunda falha; desfaz quando `newDetachedSession` devolve false.
- `member.ts`: `memberLaunchOptions` nos três casos (resume+revived → aviso; resume → nada; novo →
  kickoff); texto do aviso en/pt; `dynamicPolicy` en/pt com e sem `allow`/`tuning`; preâmbulo com a frase
  D1.
- `printStatus`: removido com tempo.

E2E (haiku, repo temporário, XDG temporários):

1. `rein team --dynamic --max 2 --members sdd`; mandar uma tarefa ao sdd; `rein team remove sdd-01`;
   `rein team add sdd` → "Brought back sdd-01 …, resuming its conversation"; pelo transcript, o mesmo
   `.jsonl` cresce e a primeira mensagem nova é o aviso; o sdd se apresenta dizendo que voltou.
2. `rein team add sdd --new` → `sdd-02`; `remove` dos dois; `rein team add sdd` → erro R2 listando os dois.
3. `max` cheio → reativação recusada com a mensagem do limite.
4. Pedido pequeno à coordenadora dinâmica ("corrija X") → ela não recruta architect/pm; pedido de
   funcionalidade → recruta por fase, anuncia, **mantém** os ociosos (não dispensa no fim da fase), e usa AskUserQuestion para um requisito
   ambíguo de propósito.
5. `rein team resume` depois de uma reativação → o membro volta sem repetir o aviso.

## 7. Riscos

| Risco | Mitigação |
|---|---|
| Contexto velho do reativado atrapalhar | o aviso manda não retomar sozinho; a regra "use --new quando o contexto atrapalharia" |
| Ciclo completo virar burocracia em tarefa pequena | "dimensione o pedido primeiro… pule as outras" e o exemplo da correção pequena |
| Equipe crescer até o teto e pesar na memória | teto padrão 8 (~2 GB com a coordenadora); aviso acima de 8; `--max` menor em máquinas modestas |
| Prompt maior em todo turno | política só em runs dinâmicos; ~300 palavras; a persona ganha ~60 |
| Membro usar AskUserQuestion e travar | D1 no preâmbulo |
| Coordenadora citar persona inexistente | ela vê `{{PERSONAS}}`; fase sem persona → pula ou faz ela mesma |

## 8. Plano para o developer (cada passo vai para produção sozinho)

1. **Reativação** (`args`, `registry.revivedAt`, `resolveAddTarget`, `addMember`, `memberCommand`/
   `runMemberSession` com `--revived <iso>`, `memberRevivalNotice`, `memberLaunchOptions`, saída do
   `add`, `status` com tempo dos removidos, help) + testes.
2. **Preâmbulo do membro** (D1, §5.3) + teste.
3. **Persona coordinator** en/pt-BR (§5.1).
4. **`dynamicPolicy`** nova, localizada (§5.2) + testes.
5. **Teto 8 e aviso** (R7: `definition.ts`, `menu.ts`, help `default: 8`) + testes do aviso (fixa >5; dinâmica >8; dinâmica 8 sem aviso).
6. **Docs** (tech-writer: README Teams, help, CHANGELOG 0.13.0) e **e2e** (§6); publicar 0.13.0 (R4).

## 9. Implementação (0.13.0)

### Desvios do plano

- **Persona enxugada.** Os trechos da §5.1 entraram mais curtos para a persona coordinator caber no
  limite de 1000 palavras de `tests/persona-structure.test.ts` (en 985, pt-BR 999). O sentido ficou: o
  passo 1 cita como o projeto faz build, testa e publica; o passo 6 reativa, usa `--new` e mantém
  ociosos; o princípio "Ask with AskUserQuestion" entrou mais curto, sem a frase sobre a recomendação
  ser da coordenadora quando a resposta não é do usuário.
- **Aviso ao reativado com data ISO curta em UTC.** O aviso (§5.4) diz `removed at 2026-12-10 14:05 UTC`
  / `dispensado em 2026-12-10 14:05 UTC`, igual nos dois idiomas, em vez do "há X" do `timeAgo`. Sem a
  data (argumento `--revived` sem valor válido), o trecho some. A saída do `add` e o erro R2 continuam
  com `removed X ago`.
- **Mensagem de alvo desconhecido.** Em vez do erro atual de persona, o `add` diz
  `Unknown persona or member "<x>". Personas: …`, porque o argumento agora pode ser um nome de membro.
- **`--name` com nome de membro** também é erro, com mensagem própria
  (`--name names a new member; pass a persona …`), como `--new` (§3.2).

### Em aberto

- **E2E do fluxo completo por fases não feito.** O item 4 da §6 (pedido pequeno sem recrutar
  architect/pm; funcionalidade recrutando por fase, mantendo ociosos e usando AskUserQuestion) não foi
  rodado. O e2e verificou que um membro ocioso não gasta tokens (transcript inalterado por ~5 min).
