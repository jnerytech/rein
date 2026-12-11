# Plano: retomar uma equipe (`rein team resume`)

> **Status:** implementado (0.11.0). Base: [teams.md](teams.md) e o código de `src/team/`. Premissas verificadas
> e desvios do plano em §9.8 e §12. Documentação para o usuário: [README](../../README.md#resuming-a-team).

## 1. Problema

Hoje o `rein team` sobe membros em tmux e transforma o terminal atual na coordenadora. Se esse terminal
morre (ou a máquina reinicia), não há como voltar com a equipe inteira:

- `claude --resume <run>-coordinator-01` traz a conversa, mas **sem** o `--append-system-prompt` (persona
  coordinator + `{{TEAM}}` + `{{REIN_MANUAL}}`), que o Claude Code não persiste, e **sem** `REIN_TEAM_RUN`.
- `rein --coordinator --last` procura `<pasta>-coordinator-NN` e não acha `<run>-coordinator-01`.
- Depois de um reboot as sessões tmux somem e nada as sobe de novo, embora
  `~/.local/state/rein/teams/<run>.json` continue lá.

Objetivo: **um comando que deixa a equipe como estava** — membros caídos de volta em tmux, retomando
cada um a própria conversa com o mesmo preâmbulo, e a coordenadora reaberta neste terminal com o mesmo
prompt de equipe e `REIN_TEAM_RUN` — sem duplicar nada que ainda esteja vivo.

## 2. Requisitos e atributos de qualidade

Funcionais:

1. `rein team resume [<run>] [--run <run>] [--print-cmd]`.
2. Membro caído → volta em tmux retomando a sessão Claude dele; membro vivo → intocado.
3. Coordenadora → reabre neste terminal com `--resume`, prompt de equipe atual e `REIN_TEAM_RUN`.
4. Menu `rein team` (e `rein` → Team) oferece as equipes desta pasta que dá para retomar.
5. `rein team list`/`status` deixam claro o que é retomável e mostram o comando.

Qualidade:

| Atributo | Meta |
|---|---|
| Correção | Nunca dois processos `claude` na mesma sessão; nunca retomar a conversa de outra equipe |
| Confiabilidade | Retomar duas vezes seguidas não muda nada na segunda (idempotente para membros vivos) |
| Compatibilidade | Funciona com registros `<run>.json` já existentes, sem migração |
| Manutenibilidade | Um só caminho de decisão "retomar ou começar" usado por start, add e resume |
| Custo | Nenhum turno de modelo gasto só por retomar (exceto membro que nunca falou — ver D4) |

Restrições: sem novas dependências; tmux continua o único supervisor; Claude Code 2.1.x
(`--resume [id|nome]`, `--session-id <uuid>`, `--name`).

## 3. Opções para identificar a sessão a retomar

O registro guarda só o **nome** da sessão. Três jeitos de chegar ao transcript:

| | A. Gravar o id (`--session-id <uuid>` no start) | **B. Resolver pelo nome (escolhida)** | C. `claude --resume <nome>` direto |
|---|---|---|---|
| Como | rein gera o UUID, passa `--session-id`, salva no registro | `scanSessions(run.cwd, nome)`: transcript cujo último `custom-title` é **exatamente** o nome, alterado depois de `run.startedAt`; o mais recente | deixa o Claude achar pelo nome |
| Registros antigos | precisam de fallback pelo nome de qualquer jeito | funcionam | funcionam |
| `/clear` dentro da sessão (novo id) | aponta para o transcript velho | segue o nome, se o Claude mantiver o nome após `/clear` (verificar no e2e) | idem B |
| Nome não encontrado | — | rein sabe e começa sessão nova | Claude abre o **seletor** interativo → membro em tmux fica travado |
| Colisão com equipe antiga de mesmo run id | impossível | filtrada por `startedAt` | possível |
| Mudança de esquema | sim (`sessionId` em cada membro) | não | não |

**Recomendação: B.** Não muda o registro, cobre os runs que já existem, e o filtro por `startedAt` +
nome exato elimina a colisão. C é descartada porque um nome não encontrado trava um membro em segundo
plano no seletor. A fica como evolução se o e2e mostrar que o nome some após `/clear` ou compactação
(é aditiva: `sessionId?` opcional, B continua de fallback).

## 4. Decisões (ADR enxuto)

### D1. Resolver a sessão pelo nome exato, não por id gravado
- **Status:** aceita e implementada (premissas em §9.8).
- **Contexto:** seção 3.
- **Decisão:** nova função `findSavedSession(cwd, name, since)` em `src/session-name.ts`; retoma com
  `--resume <id>` + `--name <nome>` (o `--name` garante que `sessions/*.json` e o `ListAgents` continuem
  com o nome da equipe).
- **Consequências:** sem migração; depende do formato `custom-title` que o rein já lê. Se o e2e mostrar
  que `--name` junto de `--resume` é rejeitado ou duplica algo, retomar sem `--name`.

### D2. A decisão "retomar ou começar" acontece dentro do processo do membro
- **Contexto:** o tmux roda `rein team member <run> <membro>`; depois de um reboot é ali que o estado real
  é conhecido.
- **Decisão:** `runMemberSession` (e o mesmo helper para a coordenadora) chama `findSavedSession`: achou →
  `session: 'resume'`; não achou → sessão nova com o mesmo nome, como hoje. `start` e `add` não mudam:
  num run novo não há transcript, então caem em "nova".
- **Consequências:** um único caminho para start/add/resume; o `--print-cmd` precisa calcular a mesma
  coisa (mesmo helper).

### D3. Coordenadora viva em outro terminal: não abrir outra; ainda assim reviver membros
- **Opções:** (a) recusar tudo; (b) reviver membros e não abrir a coordenadora; (c) abrir mesmo assim.
- **Decisão:** (b). Se `liveSessionState(coordenadora)` existe, o resume sobe só os membros caídos e
  termina com `Coordinator <sessão> is already open (<estado>); revived N member(s).`, código 0.
- **Por quê:** (c) põe dois processos na mesma conversa. (a) desperdiça o caso útil "o servidor tmux
  morreu mas a coordenadora não", em que a própria coordenadora pode rodar `rein team resume` pelo Bash.

### D4. Estados de membro → ação

| Estado (`memberState`) | Ação |
|---|---|
| ao vivo (`idle`, `busy`, …) | manter |
| `starting` (tmux vivo, pane vivo, Claude ainda sem `sessions/*.json`) | manter — pode estar subindo; evita duplicar |
| `exited` (pane morto, `remain-on-exit`) | `kill-session` + subir de novo (vale também para `/exit` deliberado: quem pede resume quer a equipe inteira) |
| `stopped` (sem tmux) | subir |

- Membro **retomado**: sem mensagem inicial (não gasta turno; fica ocioso esperando a coordenadora).
- Membro que **nunca falou** (sem transcript): sessão nova com o `memberKickoff` normal, para se apresentar.
- Corrida com outro `resume`: `tmux new-session` falha com "duplicate session" → tratar como "já subiu"
  (o nome tmux funciona como trava).

### D5. Equipes paradas com `rein team stop`
- **Decisão:** `resume` aceita um run parado **só quando nomeado** (`rein team resume <run>`), e então
  limpa `stoppedAt` (volta a ser ativa). Sem argumento, runs parados não são candidatos.
- **Por quê:** `stop` é intenção de encerrar; nomear o run é intenção clara de reabrir. E `stop` passa a
  ser a forma de tirar runs velhos da lista de retomáveis.

### D6. Resolver `<run>` sem argumento
Ordem: argumento posicional / `--run` → `$REIN_TEAM_RUN` → candidatos desta pasta.

- Candidato = run desta pasta (`sameProject`, como `resolveRun`), **não parado**, e **retomável**:
  coordenadora não está viva **ou** algum membro está `exited`/`stopped`.
- 1 candidato → ele. Vários → no terminal, `select` (mais recente primeiro, hint com o que está caído);
  fora do terminal, `AmbiguousRunError` com a lista. Nenhum → erro:
  `Nothing to resume here.` + (se houver runs parados nesta pasta) `Stopped teams: a, b — resume one with rein team resume <run>.`
- Implementação: reaproveitar `resolveRun(id, cwd, isResumable)`, com mensagens parametrizáveis
  (hoje dizem "running").

### D7. Prompt da coordenadora retomada
- **Decisão:** regenerar `{{TEAM}}` a partir do registro atual (inclui membros adicionados com `add`) e
  acrescentar ao `teamDescription` uma linha de retomada:
  `This session was resumed with rein team resume at <hora>. Restarted members: x, y (their in-flight work may have been interrupted; check with rein team status and re-send what is missing). Members that had never started: z.`
  Sem mensagem inicial — quem está no terminal é o usuário.
- **Por quê:** a coordenadora precisa saber que pode ter perdido relatórios; pôr isso no system prompt
  não custa turno.

### D8. Flags
- `--print-cmd`: imprime o plano (ação por membro, comando tmux, comando `claude` com `--resume <id>` ou
  sessão nova, e o comando da coordenadora) **sem efeitos**: não mata, não sobe, não grava registro.
- `--model`/`--effort`/`--mode`/`--lang`: **não aceitos** no resume (erro "Unknown option"). Usa-se o que
  está no registro por sessão/run. Troca de modelo dentro da sessão continua com `/model`. (YAGNI; dá para
  acrescentar depois sem quebrar nada.)

### D9. Diretório de trabalho
O transcript fica em `projects/<cwd codificado>`; `--resume <id>` procura no cwd atual. O resume faz
`process.chdir(run.cwd)` antes de abrir a coordenadora (o usuário pode estar numa subpasta — `sameProject`
permite). Membros já fazem `chdir` em `runMemberSession`.

## 5. Comportamento

```
rein team resume [<run>] [--run <run>] [--print-cmd]

1. run ← D6
2. plano ← para cada membro: memberState → manter | subir | reiniciar (D4)
          coordenadora: liveSessionState → já aberta | abrir
3. --print-cmd → imprime o plano e sai
4. se há membro para subir: requireTmux(); isFolderTrusted(run.cwd) (mesma mensagem do start)
5. run.stoppedAt = null; run.resumedAt = agora; writeRun
6. reiniciar: killSession; subir: newDetachedSession(tmux, cwd, memberCommand, forwardedEnv())
   (o processo do membro decide resume/novo — D2)
7. imprime: "Team <run>: kept a, b · resumed c · started fresh d" + attach de cada um
8. coordenadora viva → mensagem e sai 0 (D3)
   senão → chdir(run.cwd); launch(coordenadora com --resume <id> ou nova, prompt D7, REIN_TEAM_RUN)
```

Saída ao sair da coordenadora: a mesma do start (membros continuam; `status`/`stop`).

## 6. `list`, `status` e menu

**`status`**: linha da coordenadora continua `not running`; ao final, quando o run é retomável:
`Resume with: rein team resume <run>`. Run parado: `(stopped …)` como hoje + a mesma dica.

**`list`**: em *Running teams*, marcar `coordinator not running` quando for o caso. Nova seção
*Resumable here* (só desta pasta): runs não parados e não ativos (tudo caído, ex.: após reboot), com
`rein team resume <run>` e "started 3 d ago" (`timeAgo`).

**Menu** (`runTeamMenu`): se há candidatos (D6) nesta pasta, eles aparecem **primeiro** na lista *Team*:
`Resume <run>` com hint `coordinator not running · 2/3 members down · 3 h ago`; `initialValue` passa a ser
o mais recente deles. `MenuResult` vira união:
`{ kind: 'start'; def; name; confirmed } | { kind: 'resume'; run: string }`. Escolher retomar não pede
confirmação extra (nada novo é criado).

## 7. Mudanças por arquivo

| Arquivo | Mudança |
|---|---|
| `src/session-name.ts` | `findSavedSession(cwd, name, since?, claudeDir?, alive?)`: usa `scanSessions(claudeDir, cwd, name)`; filtra `saved` por `s.name === name`, `updatedAt >= since`, `!openIds.has(id)`; devolve o mais recente ou `undefined` |
| `src/team/registry.ts` | `resumedAt?: string` em `TeamRun` (opcional, sem migração); exportar `runsHere(cwd, dir)` (o filtro `sameProject`); `AmbiguousRunError` e `resolveRun` com mensagens parametrizáveis (`what: 'running' \| 'resumable'`) |
| `src/team/member.ts` | `memberLaunchOptions(run, member, resumeId?)` e `coordinatorLaunchOptions(run, resumeId?)`: com id → `session: 'resume'`, `resumeId`, `name`, `passthrough: []`; sem id → como hoje. `teamDescription(run, catalog, resume?)` com a linha de D7 |
| `src/team/launch.ts` | helper `sessionResumeId(run, session)` = `findSavedSession(run.cwd, session, new Date(run.startedAt))?.id`; `memberArgs`/`coordinatorArgs` passam a usá-lo; `planResume(run, stateOf)` puro (injeta `memberState`/`liveSessionState`) → `{ coordinator: 'open' \| 'alive', members: {member, state, action}[] }`; `resumeTeam(run, catalog, { printCmd })` executa §5; `newDetachedSession` "duplicate session" tratado |
| `src/team/commands.ts` | `isResumable(run)`; `resolveResumableRun(id, cwd)` (D6, inclui parado só quando nomeado); dica em `printStatus`; seção *Resumable here* e marca em `printList` |
| `src/team/args.ts` | `{ kind: 'resume'; run?: string; printCmd: boolean }`; `readSimple` aceita `--print-cmd` para este subcomando; `resume` em `RESERVED_TEAM_NAMES` (`definition.ts`) |
| `src/team/index.ts` | `case 'resume'` (com `select` em TTY para ambíguo, como `pickRun`); `menu` trata `MenuResult` união |
| `src/team/menu.ts` | opções *Resume* no topo (§6); resultado união |
| `src/cli.ts` | trata a união do `runTeamMenu` (resume → `resumeTeam`) |
| `src/team/help.ts` | linha `rein team resume [<run>]  Bring back a team: restart missing members, reopen the coordinator here`; parágrafo curto sobre retomada (entra também no `{{REIN_MANUAL}}`) |
| `personas/coordinator*` | nada obrigatório; o manual já traz o help |
| `README.md`, `.archive/plans/teams.md` | seção de retomada e nota de status (tech-writer) |

Não muda: `buildClaudeArgs` (já suporta `session: 'resume'` + `resumeId` + `--name`), `tmux.ts`
(exceto, opcionalmente, devolver erro tipado para "duplicate session").

## 8. Casos de borda

| Caso | Comportamento |
|---|---|
| Coordenadora viva | D3: só revive membros |
| Membro `starting` há muito tempo (pane vivo, Claude travado) | mantido; `status` mostra; o usuário usa `attach` ou `stop`+`resume`. Não adivinhar timeout |
| Sessão nunca salva (sem primeira mensagem) | sessão nova com o mesmo nome; membro recebe o kickoff |
| Transcript de run antigo com mesmo nome | ignorado pelo filtro `startedAt` |
| Persona removida/renomeada desde o start | erro do `prepare` (persona desconhecida) **antes** de subir qualquer coisa: validar todas as personas do run primeiro |
| tmux ausente e nada a subir | resume funciona (só abre a coordenadora) |
| Pasta não confiável | mesma mensagem do start, só se for subir membro |
| Registro corrompido | erro de `readRun`; `listRuns` já pula |
| `resume` dentro de uma sessão da equipe | `REIN_TEAM_RUN` resolve; coordenadora viva → D3 |
| Dois `resume` ao mesmo tempo | tmux impede membro duplicado; coordenadora: checa `liveSessionState` logo antes do `launch` (janela pequena, aceita) |
| `--resume <id>` falha (transcript apagado entre a busca e o launch) | erro do Claude no pane/terminal; `status` mostra `exited`; rodar `resume` de novo cai em "nova" |

## 9. Plano de testes

Automáticos (`npm test`, vitest, sem tmux/claude reais):

- `session-name`: `findSavedSession` com diretório Claude falso — nome exato vs. prefixo
  (`x-coordinator-01` não casa `x-coordinator-010`), filtro `since`, sessão aberta excluída, mais recente
  vence, último `custom-title` vence.
- `member`: `memberLaunchOptions`/`coordinatorLaunchOptions` com e sem `resumeId` (resume sem kickoff;
  nova com kickoff); `buildClaudeArgs` resultante contém `--resume <id> --name <nome>` e o
  `--append-system-prompt`; `teamDescription` com e sem a linha de retomada.
- `launch`: `planResume` com estados injetados — tabela de D4, coordenadora viva/não viva.
- `commands`/`registry`: `isResumable`; `resolveResumableRun` — nomeado parado limpa/aceita, sem
  argumento ignora parados, `REIN_TEAM_RUN` vence, ambíguo lança `AmbiguousRunError` com a mensagem de
  "resumable", nenhum → mensagem com runs parados.
- `args`: `resume`, `resume <run>`, `--run`, `--print-cmd`, `--model` rejeitado; `resume` reservado como
  nome de equipe.

E2E manual (haiku, repositório git temporário, como em teams.md §11):

1. `rein team --members tester,reviewer`; mandar uma tarefa curta ao tester; fechar o terminal da
   coordenadora (matar o processo). `rein team status` → coordenadora `not running` + dica.
2. `rein team resume --print-cmd` → membros "keep", coordenadora com `--resume <id>`.
3. `rein team resume` → coordenadora volta com a conversa anterior; `echo $REIN_TEAM_RUN` no Bash dela;
   ela vê os membros no `ListAgents` e responde ao "quem está na equipe?" com o `{{TEAM}}`.
4. `tmux kill-server` (simula reboot) → `rein team list` mostra *Resumable here*; `rein team resume` sobe
   os dois membros retomando a conversa (conferir pelo transcript: mesmo arquivo `.jsonl` cresce).
5. Membro que nunca falou (adicionar com `add`, matar antes de responder) → volta como sessão nova e se
   apresenta.
6. Rodar `rein team resume` de novo com tudo vivo → nada muda (D3, "kept").
7. `rein team stop` → `rein team resume` sem argumento diz "Nothing to resume" e lista o parado;
   `rein team resume <run>` reabre e limpa `stoppedAt`.
8. **Verificações de premissa** (registrar o resultado aqui): `--resume <id>` mantém o mesmo session id;
   `--resume` + `--name` é aceito e o nome aparece em `sessions/*.json`; o nome sobrevive a `/clear` e à
   compactação automática (se não sobreviver, adotar a opção A da seção 3).

   **Resultado** (developer-01, Claude Code 2.1.341):
   - `claude --resume <id> --name <nome>` é aceito; a sessão mantém o mesmo session id e o mesmo
     arquivo `.jsonl` cresce. D1 fica como está (retomar com `--name`).
   - Depois de `/clear` o session id muda, mas o `custom-title` continua o mesmo nome; como
     `findSavedSession` pega o transcript mais recente com aquele nome, a retomada segue a conversa nova.
     A opção A (gravar o id) não foi necessária.
   - Compactação automática: **não verificada**.

## 10. Riscos

| Risco | Mitigação |
|---|---|
| Claude Code mudar o formato `custom-title`/`sessions/*.json` | já é dependência do rein (`suggestSessionName`, `status`); testes com fixtures; falha cai em "sessão nova", não em travamento |
| `/clear` trocar id e nome | verificação 8 do e2e; opção A como plano B aditivo |
| Membro retomado ocioso sem saber que a coordenadora voltou | a coordenadora sabe (D7) e redistribui; mensagens acordam sessões ociosas |
| Runs velhos acumulando como "retomáveis" | candidatos só desta pasta; `select` mais recente primeiro; `stop` tira da lista. Limpeza (`rein team forget`/`prune`) fica em aberto |

## 11. Ordem de implementação (cada passo vai para produção sozinho)

1. `findSavedSession` + testes.
2. `member.ts` com `resumeId` + `runMemberSession` decide resume/novo (D2). Já resolve o reboot via
   `tmux` manual e não muda start/add.
3. `registry`/`commands`: `isResumable`, `resolveResumableRun`, dicas em `status`/`list` + testes.
4. `args` + `index` + `launch.resumeTeam` + `--print-cmd` + help.
5. Menu (`MenuResult` união) + `cli.ts`.
6. README e nota em teams.md; e2e §9 e registro das verificações de premissa.

## 12. Desvios do plano na implementação

- **`resolveResumableRun` separado** em `src/team/registry.ts`, em vez de parametrizar `resolveRun`
  (D6). Só `AmbiguousRunError` ganhou o parâmetro (`'running' | 'resumable'`). O filtro "retomável"
  (`isResumable`) fica em `src/team/commands.ts` e é passado como função.
- **`--print-cmd` do resume abrevia o prompt da coordenadora** (`<coordinator> persona + team`), como já
  fazia com os membros, em vez de imprimir o texto inteiro.
- **Hora da linha de retomada (D7) em UTC**: `... rein team resume at AAAA-MM-DD HH:MM UTC.`
- **Correção no alvo tmux**: `set-option` e `display-message` passaram a usar `=nome:` em vez de
  `=nome`. No tmux 3.4, `=nome` era lido como nome de janela e falhava ("no such window"); por isso o
  `remain-on-exit` nunca era ligado e `isPaneDead` sempre devolvia `true`. Esse bug existia desde 0.4.0.

### Ajustes depois da revisão

- **PID reaproveitado.** Depois de um crash ou reboot, o `~/.claude/sessions/<pid>.json` fica para trás e
  o pid pode ser de outro processo. `isSessionAlive` (`src/session-name.ts`) compara o `procStart` do
  arquivo com o início real do processo (campo 22 de `/proc/<pid>/stat`); se forem diferentes, a sessão
  não conta como aberta. Vale para `status`, `list`, menu e `resume`. Sem `/proc`, só o pid é checado.
- **Sem TTY.** Fora de um terminal interativo (por exemplo, no Bash de um membro ou da coordenadora),
  `resume` só revive os membros e imprime `Open it in a terminal with: rein team resume <run>`, com
  código 0 (`coordinatorStep` → `'tell'`). Abrir a coordenadora ali deixaria um `claude` interativo
  sem terminal.
- **Coordenadora já aberta:** a mensagem lista os nomes (`resumed: x, y · started fresh: z` ou
  `no member needed reviving`) em vez de uma contagem.
- **Nova checagem antes do restart.** Antes do `kill-session` de um membro `exited`, `stillExited`
  confere de novo o pane. Se outro `resume` já o subiu, o membro é mantido. Isso fecha a corrida de
  dois `resume` ao mesmo tempo, em que o segundo mataria o membro que o primeiro acabou de subir.
- **`$REIN_TEAM_RUN` não reabre equipe parada.** D5 vale também para a variável: só `<run>` ou `--run`
  explícitos reabrem. Com a equipe da variável parada, o erro é `Nothing to resume here. Stopped teams:
  <run> …` (código 2) (`resolveResumableRun`, parâmetro `fromEnv`).

## 13. Em aberto

- Compactação automática preservar o nome da sessão (§9 item 8): não verificada.
- **`nextRunId` pode reaproveitar um id de run.** O número do run vem dos registros em
  `~/.local/state/rein/teams/`. Se esse state for apagado, uma equipe nova pode receber o id de uma
  antiga, e os transcripts antigos com o mesmo nome só ficam de fora pelo filtro `startedAt`.
- **Sem proteção contra pid reaproveitado sem `/proc`** (macOS): lá `isSessionAlive` só confere se o
  pid existe, então um arquivo de sessão velho com pid reaproveitado ainda conta como sessão aberta.
- Limpeza de runs antigos (`rein team prune`/`forget`) — decisão de escopo (pm/coordenadora).
- `rein --coordinator --last` ou `rein` → *Persona* reconhecer sessões `<run>-coordinator-NN` e sugerir
  `rein team resume` — fora deste escopo; dá para acrescentar uma dica depois.
