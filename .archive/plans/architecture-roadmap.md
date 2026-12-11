# Roteiro de arquitetura: passos 3 a 8

- **Data:** 2026-12-10 · **Base:** v0.14.0 (`15917d3`)
- **Decisões:** [ADR 0001](../../docs/adr/0001-versioned-run-record.md) (registro versionado e código compartilhado com o hub) e [ADR 0002](../../docs/adr/0002-session-host.md) (`SessionHost`)
- **Fora de escopo, mas sem fechar a porta:** passo 9 (worktree por membro, Termix, quadro MCP, print/CI). Cada ponto de extensão está marcado com **→9**.

## Objetivo

Reestruturar o código de equipes em portas testáveis (Claude, host de sessão, registro), com um registro versionado que o hub lê pelo mesmo código, e textos fora do código. Tudo isso sem mudar o que o usuário vê, exceto o `--print-cmd`, que passa a mostrar o comando real.

## Invariantes (valem para todos os passos)

| # | Invariante | Como verificar |
|---|---|---|
| I1 | Um registro escrito pela 0.14.x (sem `schemaVersion`, com `tmux`, sem `host` e sem `<run>/sessions/`) continua listável e funciona com `status`, `attach`, `add`, `remove`, `stop` e `resume`. | Fixtures `tests/fixtures/runs/v0-*.json`, copiadas de registros reais da 0.12, 0.13 e 0.14, usadas nos testes de cada comando. |
| I2 | O `resume` de um run antigo retoma as mesmas conversas, pelo nome da sessão, e reinicia os mesmos membros. | Teste de cenário com a fixture v0 e o `FakeClaudeStore` (passo 5). Antes disso, os testes de `tests/team/resume.test.ts` sem mudança. |
| I3 | Os textos enviados ao Claude (preâmbulo, `{{TEAM}}`, kickoff, aviso de volta) ficam idênticos byte a byte, até o passo 7. | Testes *golden* criados no passo 8 **antes** de mover os textos. |
| I4 | Nomes de sessão, nomes de sessão tmux, ids de run e o layout de `~/.local/state/rein/teams/*.json` não mudam. | Testes existentes de `names` e `registry`. |
| I5 | O rein antigo (0.14) consegue ler e parar runs criados pelo novo. | O campo `tmux` continua sendo escrito (ADR 0002). O `listRuns` antigo ignora a pasta `<run>/` (só lê `*.json`). |
| I6 | `npm run typecheck`, `npm test` e `claude plugin test mods/rein-hub` passam no fim de cada tarefa. | Checklist de PR. |

Regra prática: **nenhum teste existente muda de asserção** nos passos 3, 4, 5 e 8. Um teste só pode mudar onde importa um módulo. Quem precisar mudar uma asserção fala com a coordenadora.

## Ordem e paralelismo

```mermaid
flowchart LR
  subgraph O1[Onda 1: paralela]
    T3[3 ClaudeStore]
    T8[8 Textos em blocks/]
    T4a[4a Registro versionado]
  end
  subgraph O2[Onda 2: paralela]
    T4b[4b Hub + arquivos por sessão]
    T7a[7a Porta SessionHost + TmuxHost]
  end
  O3[Onda 3: 5 Dividir team/launch.ts com portas]
  subgraph O4[Onda 4: paralela]
    T6[6 Plano de execução + --print-cmd fiel]
    T7b[7b host no registro + attachHint]
  end
  O1 --> O2 --> O3 --> O4
```

A intuição da coordenadora era 3 ∥ 8 e depois 4, 5, 6 e 7. Ajustei em três pontos:

- **O 4 divide-se em 4a e 4b.** A metade só de registro (4a) não toca em `team/launch.ts` nem no hub e entra na onda 1. A metade que mexe em `recordSessionAutocompact` (4b) precisa ir antes do 5, que reescreve o `launch.ts`.
- **O 7 divide-se em 7a e 7b.** A porta e o `TmuxHost` (7a) são arquivos novos, sem quem os chame ainda. Assim o 5 já injeta um `SessionHost` em vez de injetar o tmux e trocar depois.
- **O 6 vem depois do 5.** O plano de execução é o formato de saída das funções que o 5 cria; fazê-lo antes seria editar o `launch.ts` duas vezes.

### Quem toca em qual arquivo

Cada arquivo tem um único dono por onda. ✎ = edita, ＋ = cria.

| Arquivo | Onda 1 | Onda 2 | Onda 3 | Onda 4 |
|---|---|---|---|---|
| `src/claude-store.ts` | ＋ 3 | | | |
| `src/session-name.ts`, `src/team/trust.ts` | ✎ 3 | | | |
| `src/shared/claude-paths.ts` | ＋ 3 | | | |
| `blocks/{en,pt-BR}/team-*.md` | ＋ 8 | | | |
| `src/team/member.ts` | ✎ 8 | | | ✎ 7b |
| `src/team/texts.ts` | ＋ 8 | | | |
| `src/shared/run-record.ts` | ＋ 4a | | | ✎ 7b |
| `src/team/registry.ts` | ✎ 4a | | | ✎ 7b |
| `src/shared/session-record.ts`, `src/shared/member-state.ts` | | ＋ 4b | | |
| `mods/rein-hub/**`, `scripts/sync-hub-shared.mjs`, `package.json` | | ✎ 4b | | |
| `src/team/session-record.ts` | | ＋ 4b | | |
| `src/team/host.ts`, `src/team/tmux-host.ts` | | ＋ 7a | | |
| `src/team/tmux.ts` | | ✎ 7a | | |
| `src/team/launch.ts` | | ✎ 4b (só `recordSessionAutocompact`) | ✎ 5 (vira fachada) | |
| `src/team/{ports,run-factory,session-args,start,add,resume}.ts` | | | ＋ 5 | ✎ 6 (`start`, `add`, `resume`) |
| `src/team/plan.ts` | | | | ＋ 6 |
| `src/team/commands.ts` | | | ✎ 5 | ✎ 7b |
| `src/team/index.ts` | | | ✎ 5 | ✎ 6 (`--print-cmd`) |
| `src/manual.ts` | | | | ✎ 7b |
| `src/team/run-factory.ts` | | | ＋ 5 | ✎ 7b (grava `host`) |

**Conflitos que restam:**

- Na onda 4, `run-factory.ts` é só do 7b. O 6 não pode tocar nele: o 6 consome o `TeamRun` pronto.
- Ainda na onda 4, `index.ts` é só do 6. O 7b não muda a CLI.

Os testes seguem a mesma divisão. Cada tarefa cria seus arquivos de teste. Os testes existentes só mudam o caminho de import, e só na tarefa que move o código.

## Passo 3: `ClaudeStore` (onda 1, OWNER: developer)

**Por quê:** hoje quatro módulos leem arquivos internos do Claude Code direto do disco:

- `~/.claude/sessions/*.json`;
- `projects/<cwd codificado>/*.jsonl` (`custom-title`);
- `~/.claude.json` (`hasTrustDialogAccepted`);
- `/proc/<pid>/stat`.

Se o formato mudar numa versão do Claude Code, o conserto fica espalhado por esses quatro módulos. Também não há como testar um cenário sem montar uma árvore de arquivos.

**Interface** (`src/claude-store.ts`):

```ts
export interface LiveSession { id: string; name?: string; pid: number; cwd: string; status?: string }
export interface ClaudeStore {
  /** Sessões abertas agora (processo vivo, procStart conferido). */
  liveSessions(): LiveSession[];
  /** Transcrições salvas de `cwd` que têm nome (último custom-title). */
  savedSessions(cwd: string): SavedSession[];
  /** A conversa salva com exatamente este nome, alterada desde `since`. */
  findSaved(cwd: string, name: string, since?: Date): SavedSession | undefined;
  /** Estado ao vivo de uma sessão pelo nome: o que `liveSessionState` devolve hoje. */
  liveState(name: string): string | undefined;
  isTrusted(cwd: string): boolean;
}
export function fsClaudeStore(env?: NodeJS.ProcessEnv): ClaudeStore;   // a implementação real
```

`src/shared/claude-paths.ts` (puro, sem Node; o hub passa a usar no 4b) recebe:

- `encodeProjectDir(cwd)`;
- `parseProcStart(stat)`;
- `lastCustomTitle(jsonlText)`, o parse de uma linha.

**Arquivos:**

- ＋ `src/claude-store.ts`, `src/shared/claude-paths.ts`, `tests/claude-store.test.ts`;
- ✎ `src/session-name.ts`, `src/team/trust.ts`.

**Restrição de paralelismo:** as funções exportadas hoje continuam existindo com a mesma assinatura: `findSavedSession`, `liveSessionState`, `scanSessions`, `isFolderTrusted`, `encodeProjectDir` e `parseProcStart`. Elas passam a delegar ao `fsClaudeStore()` ou a reexportar de `shared/`. **Nenhum chamador muda neste passo.** Os chamadores trocam no passo 5.

**Critérios de aceite:**

1. `tests/session-name.test.ts` e `tests/team/trust.test.ts` passam sem mudar asserções.
2. `tests/claude-store.test.ts` cobre, sobre um diretório temporário:
   - sessão viva;
   - pid reutilizado (procStart diferente);
   - transcrição sem nome;
   - dois `custom-title` (vale o último);
   - `since` exclui uma transcrição antiga;
   - `.claude.json` ausente ou corrompido dá `true`: config ilegível conta como confiável, como no `isFolderTrusted` de hoje, porque o painel do membro mostra o prompt de confiança de qualquer jeito.
3. `grep -rn "\.claude\.json\|/proc/\|sessions/\*" src --include=*.ts` só encontra resultados em `claude-store.ts` e `shared/claude-paths.ts`.
4. `src/shared/claude-paths.ts` não importa nada (verificado por um teste: o texto do arquivo não contém `from '` fora de `./`).

## Passo 8: textos de equipe em `blocks/` (onda 1, OWNER: developer)

**Por quê:** a lógica e os textos estão misturados em `member.ts` com `isPt()`, então uma terceira língua exige editar código. Os blocos `blocks/<lang>/*.md` e o `readBlock` (`src/personas.ts:55`) já existem e já caem para `en`.

**Desenho:**

- **Um arquivo por texto e por língua:**
  - `blocks/<lang>/team-preamble.md`;
  - `team-dynamic-policy.md`;
  - `team-kickoff.md`, `team-kickoff-late.md`;
  - `team-revival.md`;
  - `team-description.md`;
  - `team-resume.md`;
  - `team-recruit-tuning-{both,model,effort,none}.md`.
- **Variáveis:** usam `{{NOME}}` em maiúsculas, o mesmo estilo das personas. Exemplos: `{{COORDINATOR}}`, `{{RUN}}`, `{{MAX}}`, `{{ALLOWED}}`, `{{TUNING}}`, `{{REMOVED_AT}}`, `{{MEMBERS}}`, `{{ATTACH}}`.
- **Partes condicionais e listas** (membros, reiniciados, "nunca iniciados") são montadas no código e entram já prontas numa variável. Isso evita uma linguagem de template.
- **Limites:** `max`, `allow` e o modelo e effort dos recrutados **ficam no código** (`registry`/`launch`). O texto só os mostra.
- **Interface** (`src/team/texts.ts`):

  ```ts
  /** Um bloco de equipe em `lang` (cai para en), com as variáveis trocadas. Falha nos testes se faltar variável. */
  export function teamText(name: TeamTextName, lang: string, vars: Record<string, string>, dir?: string): string;
  export type TeamTextName = 'team-preamble' | 'team-dynamic-policy' | /* … */ 'team-resume';
  ```

  Uma variável sem valor fica literal no texto, e um teste (abaixo) garante que nenhum bloco sai com `{{` sobrando.
- **Escopo das camadas:** só blocos *built-in*. Camadas de usuário e de projeto para textos de equipe ficam para depois, porque não há pedido (YAGNI). A assinatura com `dir?` deixa a porta aberta.
- **A linha de attach** (`attachCommand(m.tmux)`) entra como a variável `{{ATTACH}}`, montada no código. Assim o 7b troca só o valor, sem tocar nos `.md`.

**Arquivos:**

- ＋ `blocks/en/team-*.md`, `blocks/pt-BR/team-*.md`, `src/team/texts.ts`;
- ＋ `tests/team/texts.test.ts`, `tests/team/member-golden.test.ts` e seus snapshots;
- ✎ `src/team/member.ts`.

**Ordem interna obrigatória:**

1. Criar `member-golden.test.ts` com a saída **atual**, em `en` e `pt-BR`, das funções `memberPreamble`, `teamDescription` (com e sem dinâmico, com e sem `ResumeNote`), `memberKickoff` (inicial e tardio) e `memberRevivalNotice` (com e sem data válida). Esse commit vem primeiro.
2. Só então mover os textos.

**Critérios de aceite:**

1. Os snapshots golden não mudam (I3).
2. `grep -n "isPt\|'pt-BR'" src/team/member.ts` não encontra nada.
3. Para toda língua em `blocks/`, todo `team-*.md` existe; o teste falha se faltar arquivo em `pt-BR`.
4. Nenhum texto renderizado contém `{{`.
5. Uma língua sem blocos (`es`, por exemplo) gera o texto em inglês.

## Passo 4a: registro versionado (onda 1, OWNER: developer)

**Interface** (`src/shared/run-record.ts`, puro):

```ts
export const RUN_SCHEMA_VERSION = 1;
export interface TeamRun { schemaVersion: number; /* …campos de hoje… */ }
export interface RunMember { /* …campos de hoje… */ }
export class NewerRunError extends Error { constructor(readonly run: string, readonly version: number) }
/** Lê qualquer versão conhecida: v0 = sem schemaVersion. Mais nova que a conhecida: lê os campos conhecidos e marca. */
export function migrateRun(raw: unknown): TeamRun & { readonly newer?: true };
export function activeMembers(run: TeamRun): RunMember[];   // movido de registry.ts
```

**Mudanças em `src/team/registry.ts`:**

- reexporta os tipos (os imports `from './registry.js'` no resto do código continuam válidos);
- `readRun` e `listRuns` passam por `migrateRun`;
- `writeRun` e `claimRun` gravam `schemaVersion: 1`;
- `updateRun` lança `NewerRunError` (`UsageError` com a mensagem do ADR) se o registro for mais novo, sem gravar.

**Arquivos:**

- ＋ `src/shared/run-record.ts`;
- ＋ `tests/fixtures/runs/v0-0.12-static.json`, `v0-0.13-dynamic.json`, `v0-0.14-removed-revived.json`;
- ＋ `tests/team/run-record.test.ts`;
- ✎ `src/team/registry.ts`.

**Critérios de aceite:**

1. Cada fixture v0 passa por `migrateRun` e produz um `TeamRun` com `schemaVersion: 1` em memória, sem perder nenhum campo.
2. `readRun` de uma fixture v0 **não regrava** o arquivo: o mtime e o conteúdo ficam iguais.
3. `updateRun` sobre uma fixture v0 grava `schemaVersion: 1` e mantém os demais campos iguais (deep-equal, exceto a versão).
4. Um registro com `schemaVersion: 99` aparece em `listRuns`, e `updateRun` falha com a mensagem "written by a newer rein" sem tocar no arquivo.
5. JSON inválido em `listRuns` continua sendo ignorado, como hoje.

## Passo 4b: hub com o código compartilhado e arquivos por sessão (onda 2, OWNER: developer)

**Desenho (ADR 0001, itens 3 a 5):**

- **`src/shared/session-record.ts`:** `interface SessionRecord { schemaVersion: 1; session: string; startedAt: string; autocompact: string }` e `sessionRecordPath(stateDir, run, session)`, que devolve `<stateDir>/<run>/sessions/<session>.json`.
- **`src/shared/member-state.ts`:** a derivação de estado que hoje existe em três lugares (`commands.ts:memberState`, `planResume`, `hub data.ts:liveOf`). Fica como função pura de entradas já lidas:

  ```ts
  export type HostProbe = 'running' | 'exited' | 'absent';
  export function deriveMemberState(input: { removed: boolean; probe: HostProbe; live?: string }): string;
  ```

  `HostProbe` vive aqui, e o 7a o reexporta.
- **`src/team/session-record.ts` (Node):**
  - `writeSessionRecord(run, session, env)`, atômico e sem lock;
  - `readSessionRecord(...)`.
- **`launch.ts`:** `recordSessionAutocompact` passa a chamar `writeSessionRecord` e deixa de usar `updateRun`. É a única edição deste passo no `launch.ts`.
- **`scripts/sync-hub-shared.mjs`:**
  - copia `src/shared/*.ts` para `mods/rein-hub/shared/`, com o cabeçalho `// Generated from src/shared by npm run sync:hub. Do not edit.`;
  - apaga cópias órfãs.
- **`package.json`:**
  - `"sync:hub"`;
  - `build` = `npm run sync:hub && tsc …`;
  - o `prepublishOnly` já roda o build.
- **`mods/rein-hub/hooks/data.ts`:**
  - troca os tipos locais (`data.ts:10-40`), `encodeProjectDir`, `parseProcStart` e o estado pelos de `../shared/*.js`;
  - lê `sessions/<session>.json` primeiro e cai para `member.autocompact` e depois para `options.autocompact`.

**Arquivos:**

- ＋ `src/shared/session-record.ts`, `src/shared/member-state.ts`, `src/team/session-record.ts`;
- ＋ `scripts/sync-hub-shared.mjs`, `mods/rein-hub/shared/*` (gerado);
- ＋ `tests/shared-sync.test.ts`, `tests/team/session-record.test.ts`;
- ✎ `package.json`, `mods/rein-hub/hooks/data.ts`, `mods/rein-hub/types/index.d.ts` (se os tipos do hub mudarem), `mods/rein-hub/tests/hub.test.tsx`;
- ✎ `src/team/launch.ts`, só em `recordSessionAutocompact`.

`commands.ts` e `planResume` continuam com a derivação própria até o passo 5, que troca as duas para `deriveMemberState`.

**Critérios de aceite:**

1. `tests/shared-sync.test.ts`:
   - falha se uma cópia em `mods/rein-hub/shared/` difere da fonte (cabeçalho ignorado);
   - falha se existe cópia sem fonte;
   - falha se um arquivo de `src/shared/` importa algo que não seja `./*.js`.
2. `claude plugin validate mods/rein-hub` e `claude plugin test mods/rein-hub` passam.
3. O hub mostra o mesmo `autocompact` para:
   - um run v0 (sem pasta `sessions/`): vale o campo do registro;
   - um run novo: vale o arquivo de sessão.

   Os dois casos são testes no `hub.test.tsx`.
4. Iniciar uma sessão de membro não cria `<run>.json.lock`: teste com spy em `withRunLock`.
5. `listRuns` ignora a pasta `<run>/` (já é assim; o teste fixa o comportamento).
6. `stop` e a remoção de um run não precisam apagar `sessions/`; é lixo pequeno, aceito. **→9:** é ali que o estado de worktree e do quadro se registraria por sessão.

## Passo 7a: porta `SessionHost` e `TmuxHost` (onda 2, OWNER: developer)

**Interface:** a do ADR 0002, em `src/team/host.ts`, com `HostProbe` reexportado de `src/shared/host-probe.ts` (arquivo puro criado aqui; o `shared/member-state.ts` do 4b importa de lá). Inclui:

```ts
export interface HostSpec { cwd: string; argv: string[]; env: Record<string, string> }
export function hostFor(kind: string): SessionHost;   // só 'tmux' hoje; outro valor → UsageError clara
```

**`src/team/tmux-host.ts`:** `class TmuxHost implements SessionHost`, montada sobre as funções de `tmux.ts`:

| Método | Funções de `tmux.ts` |
|---|---|
| `start` | `newDetachedSession` |
| `probe` | `hasSession` + `isPaneDead` |
| `stop` | `killSession` |
| `attach` | `attachSession` |
| `attachHint` | `attachCommand` |
| `describeStart` | `string[][]`, um argv por comando que `start` executa: o `new-session` (`-x 200 -y 50`, `-e`) e o `set-option … remain-on-exit on`, gerados por `newSessionArgs()` e `remainOnExitArgs()`, as mesmas funções que `newDetachedSession` usa |

`requireTmux()` vira `TmuxHost.check()`. Como é opcional no contrato, fica `check?(): void`.

**Arquivos:**

- ＋ `src/team/host.ts`, `src/team/tmux-host.ts`, `src/shared/host-probe.ts`, `tests/team/tmux-host.test.ts`, `tests/fakes/fake-host.ts`;
- ✎ `src/team/tmux.ts` (só extrair `newSessionArgs`).

**Critérios de aceite:**

1. `describeStart(id, spec)` é igual, comando a comando e elemento a elemento, às chamadas que `start` faz ao tmux (teste com o exec injetado).
2. A matriz de `probe` dá `absent`, `running` ou `exited` conforme `hasSession` e `isPaneDead`.
3. Os testes do `FakeHost` cobrem o contrato de exclusividade: um segundo `start` do mesmo id devolve `'exists'`. O mesmo teste de contrato roda contra o `TmuxHost` quando o tmux existe (`it.skipIf(!tmux)`).
4. Nenhum chamador muda neste passo.

## Passo 5: dividir `team/launch.ts` com portas injetadas (onda 3, OWNER: refactorer)

**Por quê:** hoje são 706 linhas, com IO direto (tmux, fs, `findSavedSession`, `console`, `process.chdir`, `launch`) misturado à regra de negócio. Os testes de start, add e resume dependem de mocks de módulo ou de tmux real.

**Portas** (`src/team/ports.ts`):

```ts
export interface RunStore {
  claim(run: TeamRun): boolean;
  read(id: string): TeamRun;
  update<T>(id: string, change: (run: TeamRun) => T): { run: TeamRun; result: T };
  remove(id: string): void;
  list(): TeamRun[];
}
export interface TeamPorts {
  runs: RunStore;            // fsRunStore(dir) em registry.ts
  claude: ClaudeStore;       // passo 3
  host: SessionHost;         // passo 7a
  sessions: { record(run: string, session: string): void };   // passo 4b
  /** Roda o claude neste terminal (o coordenador, ou o processo do membro). */
  exec(bin: string, args: string[], hooks?: LaunchHooks): void;
  out: { info(line: string): void; warn(line: string): void };
  now(): Date;
  env: NodeJS.ProcessEnv;
}
export function realPorts(): TeamPorts;
```

**Novos módulos** (fatias por caso de uso; o critério é que cada um caiba numa leitura):

| Módulo | Conteúdo hoje em `launch.ts` |
|---|---|
| `run-factory.ts` | `createRun`, `claimNewRun`, `newMember`, `catalogTuning`/`TuningOf`, `tuningFields`, e a escolha do id que pula sessões de host ocupadas (usa `host.probe`) |
| `session-args.ts` | `memberArgs`, `coordinatorArgs`, `memberCommand`, `forwardedEnv`, `RUN_ENV`, `sessionResumeId` (usa `claude.findSaved`) |
| `start.ts` | `startTeam`, `undoStart`, `requireTrusted`, `printMembers`, `launchCoordinator` |
| `add.ts` | `resolveAddTarget`, `recordAdd`, `addMember`, `limitError` |
| `resume.ts` | `planResume`, `coordinatorStep`, `stillExited`, `alreadyUp`, `resumeTeam`, `checkPersonas` |
| `launch.ts` | fachada: reexporta os nomes públicos de hoje, para que `index.ts` e os testes não quebrem. Mantém `runMemberSession` e `recordSessionAutocompact`. |

**Regras:**

- Cada função pública ganha `ports: TeamPorts = realPorts()` como **último** parâmetro opcional. As assinaturas atuais continuam valendo.
- `commands.ts` (`memberState`, `isRunActive`, `stopRun`, `attachMember`, `removeMember`) passa a usar `ports.host` e `deriveMemberState`.
- `planResume` passa a usar `deriveMemberState`. Fim da derivação tripla.
- `findSavedSession`, `liveSessionState` e `isFolderTrusted` passam a ser chamados via `ports.claude`.

**Arquivos:**

- ＋ `src/team/{ports,run-factory,session-args,start,add,resume}.ts`;
- ＋ `tests/fakes/{fake-claude-store,fake-run-store,ports}.ts`;
- ＋ `tests/team/scenarios.test.ts`;
- ✎ `src/team/launch.ts`, `src/team/commands.ts`, `src/team/index.ts` (só imports, se necessário).

**Critérios de aceite:**

1. Todos os testes atuais de `tests/team/*` passam **sem mudar asserções** (podem mudar imports).
2. `src/team/launch.ts` fica com menos de 150 linhas, e nenhum módulo novo passa de 300.
3. `grep -n "from './tmux.js'" src/team` só encontra `tmux-host.ts`. `grep -n "session-name.js\|trust.js" src/team` não encontra uso de `findSavedSession`, `liveSessionState` nem `isFolderTrusted`.
   - **Pendente, fecha no 7b:** `src/team/member.ts` ainda importa `attachCommand` de `./tmux.js` para o texto da equipe (a linha de `tmux attach` de cada membro). O `member.ts` é do 7b, que passa a usar `host.attachHint`. A parte de `findSavedSession`, `liveSessionState` e `isFolderTrusted` já está cumprida.
4. `tests/team/scenarios.test.ts`, só com fakes, sem tmux e sem `$HOME` real, cobre:
   - start estático com 2 membros;
   - start em que o segundo membro dá `'exists'` (rollback: o primeiro é parado e o registro é apagado);
   - add com limite atingido;
   - add que traz de volta um removido;
   - remove;
   - stop;
   - resume com um membro vivo, um que saiu e um que nunca iniciou;
   - **resume da fixture v0 da 0.13** (I2).
5. `scenarios.test.ts` roda em menos de 1 s.

## Passo 6: plano de execução como dado e `--print-cmd` fiel (onda 4, OWNER: developer)

**Por quê:** o `--print-cmd` de hoje (`launch.ts:249-258`) monta o comando à mão e diverge do real:

- não mostra `-e` com o env encaminhado;
- não mostra `remain-on-exit`;
- não mostra `--revived`;
- não existe para `add` e `resume`.

**Interface** (`src/team/plan.ts`):

```ts
export type Step =
  | { kind: 'claim'; run: TeamRun }
  | { kind: 'start-session'; member: string; hostId: string; spec: HostSpec }
  | { kind: 'stop-session'; hostId: string }
  | { kind: 'update-run'; describe: string; change: (run: TeamRun) => void }
  | { kind: 'exec-coordinator'; bin: string; args: string[]; env: Record<string, string> };
export interface Plan { steps: Step[]; summary: string[] }
/** Executa na ordem; se um start-session der 'exists' ou lançar, desfaz os já iniciados e o claim. */
export function runPlan(plan: Plan, ports: TeamPorts): void;
/** O que runPlan faria, como comandos de shell: usa host.describeStart e formatCommand. */
export function describePlan(plan: Plan, ports: TeamPorts): string[];
```

- **Planejadores:** `start.ts`, `add.ts` e `resume.ts` passam a ter uma função pura `plan*()` e uma `*Team()` = `runPlan(plan*())`.
- **CLI:** `--print-cmd` = `describePlan`, e passa a valer também para `team add` e `team resume`.
- **→9:** o plano é o lugar natural para um passo `create-worktree` e para um host headless.

**Arquivos:**

- ＋ `src/team/plan.ts`, `tests/team/plan.test.ts`;
- ✎ `src/team/{start,add,resume}.ts`, `src/team/index.ts` (flag em `add`/`resume`), `src/team/help.ts` (texto da flag).

**Critérios de aceite:**

1. Para `start`, `add` e `resume` com o `FakeHost`, cada `start-session` executado por `runPlan` tem argv igual à linha correspondente de `describePlan`. A igualdade é testada, não lida a olho.
2. `rein team --print-cmd` mostra `-e REIN_…` e `remain-on-exit`, igual ao que o `TmuxHost.start` executa.
3. `--print-cmd` não grava nada: o diretório de estado fica igual (sem claim, sem lock).
4. Os cenários do passo 5 continuam passando.
5. **Mudança de comportamento intencional:** a saída de `--print-cmd` muda. Isso entra no CHANGELOG.

## Passo 7b: `host` no registro e `attachHint` nos textos (onda 4, OWNER: refactorer)

**Desenho (ADR 0002, itens 4 a 6):**

- **`shared/run-record.ts`:**
  - `RunMember.host?: { kind: string; id: string }`;
  - `hostOf(member)` = `member.host ?? { kind: 'tmux', id: member.tmux }`;
  - `schemaVersion` continua 1, porque o campo é aditivo.
- **`run-factory.ts`:** grava `host` **e** `tmux` (espelho, I5).
- **Leitura:** todo uso de `member.tmux` em `src/` passa a `hostOf(member).id`, e o host vem de `hostFor(hostOf(member).kind)`.
- **Textos:** os textos com a linha de attach passam a usar `host.attachHint(id)`:
  - `teamDescription`, via a variável `{{ATTACH}}` do passo 8;
  - `printStatus`;
  - o resumo do start;
  - `src/manual.ts`.
- **Manual:** as linhas tmux de `reinManual` (`manual.ts`) ficam como estão enquanto o único host for tmux. Elas são documentação do host, e a frase passa a citar "the session host (tmux)".

**Arquivos:** ✎ `src/shared/run-record.ts`, `src/team/registry.ts`, `src/team/run-factory.ts`, `src/team/commands.ts`, `src/team/member.ts`, `src/manual.ts`, mais os testes correspondentes. A cópia do hub é regenerada com `npm run sync:hub`.

**Critérios de aceite:**

1. `grep -n "\.tmux\b" src --include=*.ts` só encontra `run-record.ts` (`hostOf`) e `run-factory.ts` (o espelho).
2. Um registro novo tem `host: { kind: 'tmux', id }` e `tmux` com o mesmo id.
3. As fixtures v0 (sem `host`) passam em status, attach, stop e resume (I1, I2).
4. Os golden do passo 8 não mudam, porque `attachHint` do tmux = `attachCommand` atual.
5. Um registro com `host.kind: 'termix'` dá, em `attach`, `UsageError` "session host termix is not available in this rein", e não um crash.

## Riscos e mitigações

| Risco | Mitigação |
|---|---|
| O passo 5 é grande e quebra comportamento sutil (rollback, corrida de ids). | Fachada em `launch.ts`, testes atuais intocados, cenários com fakes antes de remover código e PRs por módulo (`run-factory` → `session-args` → `start` → `add` → `resume`), cada um verde. |
| Esquecer o `sync:hub` e publicar um hub divergente. | Teste de igualdade no `npm test`, `build` roda o sync e o `prepublishOnly` roda os dois. |
| O loader de mods mudar a regra de import. | O teste do 4b roda `claude plugin validate`. O ADR 0001 registra a evidência e a versão (2.1.345). |
| Textos golden divergirem por espaço ou quebra de linha ao migrar para `.md`. | `readBlock` faz `trim()`. O golden compara strings exatas, e os blocos são escritos a partir da saída atual. |
| Registro gravado pelo rein novo ser lido pelo antigo. | Só campos aditivos, `tmux` espelhado, `sessions/` numa pasta que o antigo ignora (I5). |

## Primeiras tarefas para distribuir (onda 1)

1. **developer A, passo 3:** `ClaudeStore` + `shared/claude-paths.ts`, sem mudar chamadores.
2. **developer B, passo 8:** primeiro o commit dos golden, depois os blocos `team-*.md` e o `texts.ts`.
3. **developer C, passo 4a:** fixtures v0 reais (copiar de `~/.local/state/rein/teams/` de runs da 0.12 a 0.14, anonimizando o `cwd`), depois `run-record.ts` e `migrateRun`.

As três não compartilham arquivo. O `src/shared/` é uma pasta compartilhada, mas cada tarefa cria arquivos distintos, e nenhum arquivo nela é criado por duas tarefas.

## Dúvidas em aberto (do usuário)

1. **`--print-cmd` muda de saída (passo 6).** O comando passa a mostrar `-e` e `remain-on-exit` e passa a existir em `add` e `resume`. Alguém pode depender do formato atual. Recomendo aceitar, porque hoje ele mostra algo que não é o que roda.
2. **Cópia gerada e versionada em `mods/rein-hub/shared/`.** O loader recusa as outras opções (evidência no ADR 0001), mas isso acrescenta um passo de build e arquivos gerados no git, como já acontece com `dist/`. Recomendo aceitar.
3. **`schemaVersion` e o espelho `tmux` são decisões de mão única.** Toda versão futura terá de ler v0. O espelho só sai numa v2 deliberada.
4. **Lixo em `<run>/sessions/`.** Hoje nada apaga registros de runs antigos. Uma limpeza (`rein team prune`?) seria escopo novo, para o pm.
