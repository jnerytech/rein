# Plano: modelo e effort padrão por persona (frontmatter)

> **Status:** proposto (desenho; ainda não implementado). Base: árvore `dc3d7fd` (passos 1 e 2 da revisão
> de arquitetura, ainda não commitados). Precedência e defaults das built-ins: decididos pelo usuário
> (U1, U2). As demais decisões (P1–P7) são de design.
>
> **Atualização (ADR 0004):** `coordinator` virou `lead`, em nome de persona, campos e flags. backend,
> frontend e refactorer foram fundidas no developer, e sdd no pm. A lista de U2 já mostra as 12
> personas. O resto do documento guarda os nomes da época.

## 1. Objetivo

Uma persona pode declarar `model:` e `effort:` no frontmatter. Toda sessão que usa essa persona (solo
ou em time) roda nesse modelo e effort, a menos que alguém tenha escolhido outro. Com isso o time roda
cada papel no modelo certo sem configurar membro a membro.

Hoje só `description:` é lido (`parsePersonaFile`, `src/personas.ts:57-64`). Modelo e effort vêm só de
flags e de arquivos de time; na ausência deles, vale o padrão do Claude Code.

## 2. Requisitos e restrições

- **R1** Precedência por campo, com o que foi digitado vencendo (U1). Model e effort se resolvem de
  forma independente.
- **R2** O hub mostra exatamente o que rodou (lição do achado A3 da revisão).
- **R3** Registros de runs antigos continuam legíveis e funcionando. Sem `schemaVersion` e sem campo
  obrigatório novo.
- **R4** Um frontmatter inválido não impede o rein de rodar.
- **R5** Sem dependência nova; o parser de frontmatter continua sendo o de linhas `chave: valor`.

## 3. Decisões (ADR)

### U1. Precedência: o explícito vence a persona, e a persona vence o padrão do Claude Code
- **Status:** aceita (usuário).
- **Decisão:** para cada campo (model e effort, separadamente), vale o primeiro valor definido nesta
  ordem:

  | Sessão | 1. explícito | 2. persona | 3. nada (Claude Code decide) |
  |---|---|---|---|
  | solo (`rein --x`) | `--model`/`--effort` no argv (repassados ao claude) ou a escolha no menu | frontmatter | sem flag |
  | coordenadora | `coordinator.model` no arquivo do time → `--model` do time (`def.model`) | frontmatter | sem flag |
  | membro inicial | `members[i].model` no arquivo → `def.model` | frontmatter | sem flag |
  | recrutado (`team add`) | `--recruit-model` (`dynamic.model`) → `--model` do time | frontmatter | sem flag |

  Assim `rein team --model opus` põe todo mundo em opus, e `--model opus` com uma persona effort high
  dá opus/high.

### U2. Defaults das personas built-in
- **Status:** aceita (usuário).
- **Decisão:** `model: opus` + `effort: medium` para lead, architect, security, reviewer,
  debugger, pm, researcher e persona-creator. `model: sonnet` + `effort: high` para developer,
  tester, devops e tech-writer. Os valores são iguais em `en` e `pt-BR`, e um
  teste garante isso.

### P1. Onde resolver: ao criar a sessão do time, gravando o valor efetivo no registro
- **Status:** proposta.
- **Contexto:** há duas alternativas. Resolver a cada lançamento, lendo a persona, exige que o hub,
  que roda dentro do Claude Code e não carrega personas nem camadas, repita a resolução. Isso
  reintroduz a classe de bug do A3. Também faria um resume trocar o modelo de um membro em silêncio
  quando alguém edita o frontmatter. A outra é resolver uma vez e gravar.
- **Decisão:**
  - **Time.** `createRun` (coordenadora e membros iniciais) e `newMember` (recrutados e `add` em time
    fixo) aplicam U1 e gravam o **valor efetivo** nos campos que já existem, `model`/`effort` de
    `RunMember` e de `TeamRun.coordinator`. Não há campo novo. `run.options.model/effort` continua
    guardando só o explícito do time. `memberLaunchOptions`, `coordinatorLaunchOptions` e o hub
    continuam lendo `m.model ?? run.options.model`, que agora já é o valor final.
  - **Resume e reativação** usam o que está gravado e não releem a persona. O run é um retrato da
    partida, como já acontece com idioma e permissão (README, "Model, effort, permission mode and
    language come from the run").
  - **Runs anteriores** a esta versão não têm o valor gravado e continuam como antes, sem defaults de
    persona, inclusive no resume. Um `rein team add` num run antigo já cria o membro com o default da
    persona.
  - **`--save`** grava a definição como foi digitada, sem os defaults da persona; a resolução acontece
    só no `createRun`.
  - **Solo:** resolve a cada lançamento em `prepare()`, porque não há registro nem hub. Isso vale
    também para `--continue`, `--resume` e `--last`: `claude --resume <id> --model x` aplica o modelo à
    sessão retomada.
- **Consequências:** (+) o hub não muda de lógica e mostra o que rodou; o resume é previsível; nada
  novo no esquema. (−) Editar o frontmatter não afeta runs já criados; para isso é preciso iniciar um
  time novo (ou usar `/model` na sessão). O registro não distingue mais "explícito" de "veio da
  persona"; nenhum consumidor precisa disso.

### P2. Frontmatter por variante de idioma e por camada
- **Status:** proposta.
- **Decisão:** cada campo é resolvido separadamente, a partir das variantes que **venceram** as
  camadas (como hoje, um arquivo de camada superior substitui o arquivo inteiro do mesmo idioma, e o
  arquivo substituído não é consultado):
  1. a variante usada pela sessão (`resolveVariant(persona, lang)`);
  2. senão, a variante `en`;
  3. senão, nenhum default.
- `model: default` / `effort: default` declaram explicitamente "sem default" e interrompem o fallback.
  Esse é o jeito de uma sobrescrita de usuário ou de projeto tirar o opus de uma built-in.
- **Por quê:** quem traduz uma persona para pt-BR na camada de usuário e não repete o frontmatter
  continua com o modelo que a persona `en` declara. Divergência entre idiomas é configuração
  intencional e vale a do idioma usado. Não há merge entre camadas campo a campo, porque o modelo
  atual de "o arquivo de cima substitui o de baixo" é mais simples de explicar.

### P3. Validação: tolerante para model, lista fechada para effort, aviso e ignorar
- **Status:** proposta.
- **Decisão:**
  - `model`: qualquer valor em `^[A-Za-z0-9][A-Za-z0-9._\-\[\]]*$`. Isso aceita aliases (`opus`,
    `sonnet`, `haiku`, `opusplan`), ids completos (`claude-opus-5-5`) e o sufixo `[1m]`. Quem valida o
    modelo de fato é o Claude Code, e o rein não mantém uma lista de modelos.
  - `effort`: `low | medium | high | xhigh | max`. A lista vira a constante `EFFORT_LEVELS` em
    `src/options.ts`, e `EFFORT_CHOICES` do menu passa a derivar dela.
  - Qualquer um dos dois aceita `default` (P2). Aspas simples ou duplas são removidas, como já acontece
    em `description`.
  - **Valor inválido:** o campo é ignorado (vale como ausente) e o rein avisa no stderr, com
    `rein: <path>: invalid effort "x" (expected low, medium, high, xhigh, max); ignoring it`. O aviso
    sai quando aquela variante é usada para lançar uma sessão ou criar um membro, e aparece como `⚠`
    no `rein --list`. Nunca é erro, porque um arquivo de usuário com defeito não pode impedir as outras
    personas de rodar (R4). Effort desconhecido não é repassado porque o `claude` recusaria e mataria o
    painel do membro.

### P4. O explícito no solo inclui o argv repassado
- **Status:** proposta.
- **Decisão:** no solo, `--model` e `--effort` não são flags do rein; vão em `passthrough` para o
  claude (`src/args.ts`). `prepare()` só aplica o default da persona quando `options.model` está vazio
  **e** o `passthrough` não traz `--model`/`--model=…` antes de `--`. O mesmo vale para effort. A
  checagem reaproveita `forwardsFlag` (`src/command.ts:52`, a mesma usada para `--autocompact`), que
  passa a ser exportado. Assim o claude nunca recebe a flag duas vezes.

### P5. O que o usuário vê
- **Status:** proposta.
- **Decisão:**
  - `rein --list`: `--architect  [en, pt-BR]  opus·medium  Architect - …`. Um campo sem default aparece
    como `-`, e a coluna some quando nenhuma persona declara nada.
  - `{{PERSONAS}}`: cada linha ganha `(opus, medium)` depois dos idiomas, resolvido com o idioma da
    sessão (P2). `PersonaContext` ganha `lang`. Assim a coordenadora sabe com que modelo cada recrutado
    roda.
  - Política dinâmica (`dynamicPolicy`, `src/team/member.ts:80-86`): a frase "recrutados rodam com…"
    passa a ser montada por campo. Um campo explícito (`dynamic.x ?? run.options.x`) aparece com o
    valor; os que faltam aparecem como "o padrão de cada persona (lista de personas acima), ou o do
    Claude Code". Exemplos: en, "recruits run with model sonnet and each persona's default effort";
    sem nada explícito, "recruits run with each persona's default model and effort (see the personas
    list)". Há texto pt-BR equivalente.
  - `rein team status`: uma coluna nova `model·effort` com o valor gravado do membro e da coordenadora
    (`-` quando nada foi gravado, por exemplo em runs antigos ou quando vale o padrão do Claude Code).
  - **Hub:** nenhuma mudança de lógica. Ele já mostra `m.model ?? run.options.model`, que agora é o
    efetivo (P1). Só o comentário em `data.ts` é atualizado.
  - **Menus** (`src/interactive.ts`, `src/team/menu.ts`): a opção "default" mostra o default da
    persona, por exemplo `default (persona: opus)`. Escolher "default" mantém o campo vazio e a persona
    vale. O resumo do time (`menu.ts:105-106, 145`) mostra `persona default` em vez de
    `default model` quando a persona declara.

### P6. Sem novo esquema de registro
- **Status:** proposta.
- **Decisão:** nenhum campo novo e nenhum `schemaVersion`, porque os campos `model`/`effort` opcionais
  já existentes bastam (P1). Leitores antigos de registros novos veem valores comuns em campos que já
  conheciam.

### P7. Onde mora a regra
- **Status:** proposta.
- **Decisão:** uma única função pura, `personaTuning(persona, lang): { model?: string; effort?: string; warnings: string[] }`
  em `src/personas.ts` (aplica P2 e P3). E uma única função de precedência,
  `pickTuning(...candidates: { model?: string; effort?: string }[]): { model?: string; effort?: string }`,
  que pega por campo o primeiro definido e trata `default` como "definido e vazio". Ela é usada por
  `prepare`, `createRun` e `newMember`, para que o solo e o time não divirjam.

## 4. Critérios de aceite (testáveis)

1. Uma persona com `model: opus` e `effort: medium`, lançada com `rein --x`, gera um argv com
   `--model opus --effort medium`.
2. `rein --x --model sonnet` gera `--model sonnet` uma vez só e `--effort medium` (da persona). O mesmo
   vale com `--model=sonnet`, e um `--model` depois de `--` não conta como explícito.
3. No menu solo, escolher o modelo `haiku` gera `--model haiku`; escolher "default" gera o modelo da
   persona.
4. `rein --x --last` e `--continue` também levam os defaults da persona. `rein --plain` não leva
   nenhum.
5. Uma persona sem frontmatter de modelo ou effort não gera `--model`/`--effort`, igual a hoje.
6. Effort inválido (`effort: turbo`): o campo é ignorado, sai um aviso no stderr com o caminho do
   arquivo, a sessão inicia e o `rein --list` marca `⚠`.
7. Uma variante `pt-BR` sem `model:` com a `en` declarando `opus`: a sessão pt-BR usa opus. Uma `pt-BR`
   com `model: default`: nenhum `--model`.
8. Um arquivo de usuário `architect.md` (en) sem frontmatter de modelo substitui o built-in: o modelo
   cai para o padrão do Claude Code (a variante vencedora é a do usuário; não há fallback para o
   arquivo substituído).
9. Time: `createRun` grava na coordenadora e em cada membro o efetivo, por campo, conforme a tabela de
   U1. Isso inclui o caso `def.model = opus` com persona `effort: high`, que grava `opus` e `high`.
10. Recrutado: `dynamic.model` vence `run.options.model`, que vence a persona; effort independente.
    `team add` em time fixo também aplica a persona.
11. Reativação e resume reutilizam o valor gravado, mesmo depois de o frontmatter mudar.
12. Um run sem `model`/`effort` gravados (anterior à feature) lança como hoje
    (`member.model ?? run.options.model`), sem defaults de persona.
13. `--save` não grava os defaults da persona no arquivo do time.
14. O hub mostra, para membros iniciais e recrutados, os mesmos model e effort que o argv do
    membro contém.
15. `rein team status` mostra `model·effort` gravado de cada sessão.
16. O texto da política dinâmica reflete o que é explícito e o que vem da persona (en e pt-BR).
17. Toda built-in declara model e effort conforme U2, com valores iguais em en e pt-BR.

## 5. Arquivos a mudar

| Arquivo | Mudança |
|---|---|
| `src/options.ts` | `EFFORT_LEVELS`, `isEffort()` |
| `src/personas.ts` | `parsePersonaFile` lê `model`/`effort` (com aspas, `default`, validação P3); `PersonaVariant` ganha `model?`, `effort?`, `warnings`; `personaTuning()`; `pickTuning()`; `renderPersona` mostra o tuning no `{{PERSONAS}}`; `PersonaContext.lang` |
| `src/command.ts` | exporta `forwardsFlag` |
| `src/launch.ts` | `prepare()` aplica P4 (explícito → argv repassado → persona) e imprime os avisos da variante usada |
| `src/cli.ts` | `printList` com a coluna `model·effort` e `⚠` |
| `src/interactive.ts` | `EFFORT_CHOICES` deriva de `EFFORT_LEVELS`; rótulo "default (persona: …)" |
| `src/team/launch.ts` | `createRun` recebe o catálogo (ou um `tuningOf(persona)`) e grava o efetivo; `newMember`/`recordAdd` idem; `startTeam`/`addMember` passam o catálogo; JSDoc de `newMember` |
| `src/team/member.ts` | `dynamicPolicy` monta a frase por campo (en/pt-BR); os launch options não mudam |
| `src/team/commands.ts` | `printStatus` com a coluna `model·effort` |
| `src/team/menu.ts` | rótulos de default e resumo do time |
| `mods/rein-hub/hooks/data.ts` | só o comentário (o valor gravado já é o efetivo) |
| `personas/en/*.md`, `personas/pt-BR/*.md` (30) | `model:` e `effort:` conforme U2 |
| `README.md` | formato da persona (frontmatter), precedência, defaults das built-ins, `rein --list`, status |
| `docs/persona-methodology.md` | quando declarar model/effort numa persona nova |
| `personas/*/persona-creator.md` | orientar a persona-creator a escrever `model:`/`effort:` |
| `dist/` | rebuild (`npm run build`), porque o `dist` é versionado |

## 6. Testes a escrever

- `tests/personas.test.ts`: o parse de `model`/`effort` (com e sem aspas, `default`, inválidos com
  aviso); o fallback `en` de P2; uma camada de usuário substituindo uma variante inteira; `pickTuning`
  por campo; `{{PERSONAS}}` com o tuning.
- `tests/persona-structure.test.ts`: cada built-in declara model e effort válidos, iguais entre en e
  pt-BR e conforme a tabela U2.
- `tests/command.test.ts` (ou um novo `tests/launch.test.ts` para `prepare`): os critérios 1 a 5, com
  `--model=x`, `--` e `--plain`.
- `tests/team/start.test.ts`: a matriz de precedência de `createRun` (critério 9) e o `--save` sem
  defaults (13).
- `tests/team/remove.test.ts` / `resume.test.ts`: recrutado e `add` fixo (10), reativação e resume
  usando o valor gravado (11), run antigo (12).
- `tests/team/member.test.ts`: as frases da política dinâmica (16), en e pt-BR.
- `mods/rein-hub/tests/hub.test.tsx`: o hub mostra o valor gravado de membros iniciais e recrutados
  (14).
- Status: um teste do `printStatus` com a coluna (15), capturando o `console.log` como em
  `remove.test.ts`.

## 7. Riscos

- **Custo:** as built-ins de decisão passam a rodar em opus por padrão, inclusive no solo. É
  intencional (U2), mas muda a conta de quem usava o padrão do Claude Code. Precisa de nota no
  changelog e no README.
- **Alias que deixar de existir:** se o Claude Code aposentar um alias, a sessão falha ao iniciar. A
  mitigação é que o usuário sobrescreve na camada de usuário ou usa `--model`.
- **Membros iniciais em runs antigos** seguem sem defaults até um time novo. Está documentado em P1.
