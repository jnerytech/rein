# rein

[![npm](https://img.shields.io/npm/v/@jnerytech/rein)](https://www.npmjs.com/package/@jnerytech/rein)
[![license](https://img.shields.io/npm/l/@jnerytech/rein)](../../LICENSE)
[![coverage](https://sonarcloud.io/api/project_badges/measure?project=jnerytech_rein&metric=coverage)](https://sonarcloud.io/project/overview?id=jnerytech_rein)

[English](../../README.md) · Português (Brasil)

Inicie uma equipe de sessões do [Claude Code](https://claude.com/claude-code) que trabalham juntas: uma **líder** com
quem você conversa, que planeja e delega, e **membros** em segundo plano, cada um com uma persona: instruções escritas para um papel, como
developer ou reviewer. Um developer trabalha na própria git worktree, então ninguém mexe nos arquivos do outro. Ou inicie uma
sessão só, com uma persona.

![A líder delegou uma tarefa ao developer: uma linha acima do prompt conta os membros da equipe, os ocupados e o custo](../images/team-delegated.pt-BR.svg)

A linha acima do prompt da líder é o [hub do rein](hub.md); o `/team` alterna entre esta linha e uma tabela com todas as sessões. As imagens desta página são o programa de verdade num
projeto de demonstração, com um modelo roteirizado; por isso os números de tokens e de custo são exemplos.

```sh
rein --architect          # persona architect, sem pedidos de permissão, chamada <folder>-architect-01
rein --reviewer --pt      # o reviewer, respondendo a você em português do Brasil
rein --architect --last   # retoma a última sessão de architect desta pasta
rein                      # menu interativo: uma sessão de persona ou uma equipe
rein team --members architect,reviewer   # uma líder aqui, dois membros em segundo plano
```

> **Yolo por padrão.** O rein inicia o Claude Code com `--dangerously-skip-permissions`, então o Claude roda
> comandos e edita arquivos sem perguntar. Use `--safe` ou `--mode <mode>` (ou escolha outro modo no
> menu) quando quiser pedidos de aprovação, e prefira o yolo em repositórios em que você confia. `--mode auto` pergunta pouco e mantém uma checagem: veja [Modos de permissão](usage.md#modos-de-permissão).
> Um `--permission-mode <mode>` ou `--dangerously-skip-permissions` que você repassa ao claude substitui a escolha do próprio rein.
> Na primeira vez numa máquina, o Claude Code pede que você aceite esse modo. Aceite numa sessão sozinha, como
> `rein --developer`, antes da primeira equipe: os membros rodam em segundo plano e não têm como responder a essa pergunta.

## Instalação

Exige Node.js 26.15+ e a [CLI `claude`](https://docs.claude.com/en/docs/claude-code/setup) v2.1.221 ou mais nova
no seu `PATH`, com o login feito: o rein passa `--autocompact`, que precisa dessa versão. Com um Claude Code mais antigo, defina
`REIN_AUTOCOMPACT=off` (veja [Uso](usage.md#janela-de-contexto-compactação-em-400k)). No Windows nativo, uma sessão
guiada precisa da v2.1.295 ou mais nova (veja [Editar e gerenciar os arquivos](project-context.md#editar-e-gerenciar-os-arquivos)).

```sh
npm install -g @jnerytech/rein
rein --version
```

- **Windows nativo:** o rein procura os programas dele só no seu `PATH`, nunca na pasta em que é iniciado. Um
  passo vem antes do rein: no `cmd.exe`, o lançador do npm procura o `node` primeiro na pasta atual. No Windows
  PowerShell, não. Numa pasta em que você não confia, use o PowerShell, ou defina
  `NoDefaultCurrentDirectoryInExePath=1` para a sua conta do Windows.
- **Atualizar:** `npm install -g @jnerytech/rein@latest`. Isso sempre leva à versão mais recente, inclusive
  entre versões menores `0.x` (`0.1` → `0.2`), que o `npm update -g` pode pular. O rein avisa quando há uma [versão nova](usage.md#versões-novas).
- **Remover:** pare as suas equipes, rode `rein memory uninstall` nos projetos e então `npm uninstall -g @jnerytech/rein`
  ([Remover o rein](usage.md#remover-o-rein)).
- **nvm:** os pacotes globais pertencem à versão ativa do Node. Instale de novo depois de trocar de versão.

## Primeiros passos

1. Vá para um projeto e rode `rein`. O menu pergunta o que iniciar: uma sessão de persona, uma equipe ou as configurações do projeto.
   Sem `--pt`, o menu sai em inglês: use `--pt` nos comandos (`rein --pt`) ou defina `REIN_LANG=pt-BR`. Na primeira vez,
   o Claude Code pode perguntar se você confia na pasta e se aceita o yolo: nas duas, vá de **No, exit** até **Yes**.

   ![O menu inicial do rein, perguntando o que iniciar](../images/menu.pt-BR.svg)

   Num repositório git, a primeira sessão também instala no projeto a memória do rein: um hook em
   `.claude/settings.local.json`, duas skills em `.claude/skills/` e uma pasta `.rein/`, tudo escondido do git. O
   `rein memory uninstall` tira o hook e as skills (veja [Notas de equipe](team-notes.md#os-arquivos-da-memória-no-seu-repositório)).
2. Ou pule o menu: `rein --developer` inicia uma sessão de developer, e `rein --list` lista todas as personas.
3. Para trabalhar com várias personas ao mesmo tempo, instale o [tmux](https://github.com/tmux/tmux/wiki) e rode
   `rein team --members developer,reviewer`. O terminal vira a líder, e os membros rodam em segundo
   plano. `/leave` na líder, `Ctrl+B` e depois `D`, ou fechar o terminal, deixa a líder rodando: `rein team attach lead` volta para
   ela. O `/exit` encerra só a líder; o `rein team stop` encerra a equipe. Depois de parar ou de reiniciar a máquina,
   `rein team resume <name>` a traz de volta (`rein team list` mostra os nomes). Mais em [Equipes](teams.md#onde-a-líder-roda).
4. Qualquer outra coisa que você digitar vai para o `claude`: `rein --debugger --model opus "why does the build fail?"`.
5. Para deixar a sua configuração fora de um projeto, acrescente `--repo-only` ([o que faz e não faz](repo-only.md)).

## Como uma equipe funciona

Você diz à líder o que quer. Ela manda a tarefa a um membro, pede a outro que confira o resultado e conta como ficou.

Num repositório git, quem junta o trabalho à sua branch é um membro devops. Sem ele, como na equipe acima, a mudança fica na branch do
membro até você rodar `git merge rein/<run>/<member>` (ou adicione um com `rein team add devops`). Um membro começa
com os arquivos que o git acompanha: sem `.env` e sem dependências instaladas. Liste em [`.worktreeinclude`](worktrees.md) o que falta.

![Animação: a equipe inicia, você pede um cupom de desconto, a líder delega e relata a mudança verificada](../images/team-session.pt-BR.svg)

![Diagrama: a líder manda uma tarefa ao developer, o reviewer confere o commit e o devops faz o merge](../images/how-a-team-works.pt-BR.svg)

A qualquer momento, de outro terminal, `rein team status` lista as sessões e como abrir cada uma, e
`rein team attach developer-01` coloca você no terminal de um membro.

![rein team status, com a líder, o developer-01 e o reviewer-01](../images/team-status.pt-BR.svg)

## Personas

As personas são escritas em inglês, porque orientam um modelo. O Claude responde no idioma em que você escreve; `--pt` (ou `--lang <tag>`) faz com que responda nesse idioma e põe nele os menus, a ajuda e a maioria das mensagens do rein; uma cópia de uma persona para ler no seu idioma é feita sob pedido (veja [Personas](personas.md)).

| Flag | O que faz |
| --- | --- |
| `--architect` | Desenha antes de codar: um design recomendado com trade-offs, registrado como um registro de decisão de arquitetura |
| `--reviewer` | Revisa código atrás de bugs reais, falhas de segurança e regressões, cada um com evidência `file:line` |
| `--debugger` | Acha primeiro a causa raiz e depois prova a correção com um teste de regressão |
| `--pm` | Transforma um pedido em escopo, critérios de aceite e tarefas pequenas; mantém o board e as specs de uma equipe |
| `--researcher` | Responde a uma pergunta com evidência citada do código, de docs e da web; nunca muda código |
| `--developer` | Implementa funcionalidades e correções de ponta a ponta, com testes |
| `--tester` | Escreve e roda testes que pegam bugs reais |
| `--devops` | Build, CI/CD e infraestrutura; o integrador de uma equipe (commit, push, release) |
| `--tech-writer` | READMEs, guias, docs de API e changelogs, conferidos rodando cada exemplo |
| `--security` | Encontra vulnerabilidades exploráveis com evidência e as corrige com testes |
| `--game-designer` | Desenha regras, loop, balanceamento e fases de um jogo; mantém o documento de design |
| `--gameplay-developer` | Mecânicas, física, controle do jogador, câmera e cenas de gameplay, em qualquer engine |
| `--technical-artist` | Shaders, efeitos, animação, interface do jogo e pipeline de assets |
| `--3d-artist` | Modelos 3D, cenas, renders, peças CAD e arquivos de impressão, medidos antes da entrega |
| `--audio-designer` | Efeitos sonoros, música adaptativa, mixagem e integração de áudio |
| `--persona-creator` | Entrevista você e escreve um novo arquivo de persona |
| `--lead` | Lidera uma equipe: planeja, delega e decide, deixa o código do produto aos membros |

Modelos, efforts, suas próprias personas e o método por trás delas estão em [Personas](personas.md).

## Documentação

| Documento | O que cobre |
| --- | --- |
| [Uso](usage.md) | Opções, modelo e effort, tiers de custo, Remote Control, compactação, o menu, nomes de sessão, variáveis de ambiente |
| [Contas e gateways](accounts.md) | Que conta cada sessão usa, gateways, chaves, proxies e certificados |
| [Só o repositório](repo-only.md) | `--repo-only`: sessões e equipes que tiram o contexto só do repositório |
| [Personas](personas.md) | A lista completa, suas próprias personas, por que `--append-system-prompt` |
| [Contexto do projeto](project-context.md) | Arquivos de contexto que contam a toda persona sobre o seu projeto |
| [Arquivos do projeto](project-files.md) | Onde o rein guarda os seus arquivos, o `.rein/` no git, specs e o board de tarefas |
| [Ler e ouvir](read.md) | `rein read`: os documentos do projeto numa página, para ler, ouvir e treinar |
| [Equipes](teams.md) | Iniciar uma equipe, a líder, como o trabalho flui, opções e arquivos de equipe |
| [Limites](limits.md) | Quanto da sua cota uma equipe pode usar, e como uma sessão em loop é parada |
| [Membros no opencode](opencode.md) | Um membro em outro agente de programação e provedor: como adicionar, o que ele recebe, o que não faz |
| [Worktrees](worktrees.md) | Onde os membros da equipe trabalham, e como o rein limpa as branches deles |
| [Ciclo de vida da equipe](team-lifecycle.md) | Equipes dinâmicas, adicionar, remover, trazer de volta, retomar e apagar runs; [migrar uma equipe antiga](migrate-team.md) para esta versão |
| [Notas da equipe](team-notes.md) | O que uma sessão aprende chega às outras e fica depois que a equipe termina |
| [O hub do rein](hub.md) | A tabela acima do prompt com o estado, o contexto e o custo de cada sessão |
| [Logs e relatos de problema](logs.md) | Os dois logs que o rein guarda, como desligar, e o `rein report` |
| [Desenvolvimento](development.md) | Clone, verificação, CI e release |
| [Método das personas](../persona-methodology.md) (em inglês) | Como as personas embutidas são escritas |
| [Decisões](../adr) (em inglês) | Registros de decisão de arquitetura |

## Avançado

Você não precisa deles para usar uma equipe.

| Documento | O que cobre |
| --- | --- |
| [Perfis de gateway](profiles.md) | Um gateway de modelos da empresa em arquivos `REIN_*`, um perfil por sessão ou por membro da equipe |
| [O rein em outro programa de IA](mcp.md) | O servidor MCP (Model Context Protocol): o Claude Desktop ou o Claude Code consulta as suas equipes e usa as suas personas |
