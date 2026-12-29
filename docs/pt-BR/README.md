# rein

[![npm](https://img.shields.io/npm/v/@jnerytech/rein)](https://www.npmjs.com/package/@jnerytech/rein)
[![license](https://img.shields.io/npm/l/@jnerytech/rein)](../../LICENSE)
[![coverage](https://sonarcloud.io/api/project_badges/measure?project=jnerytech_rein&metric=coverage)](https://sonarcloud.io/project/overview?id=jnerytech_rein)

[English](../../README.md) · Português (Brasil)

Inicie uma equipe de sessões do [Claude Code](https://claude.com/claude-code) que trabalham juntas: uma **líder** com
quem você conversa, que planeja e delega, e **membros** em segundo plano, cada um com uma persona: instruções escritas para um papel, como
developer ou reviewer. Um developer trabalha na própria git worktree, então ninguém mexe nos arquivos do outro. Ou inicie uma
sessão só, com uma persona.

## Comece aqui

Com o [Claude Code](https://docs.claude.com/en/docs/claude-code/setup) 2.1.275 ou mais novo, com o login feito, abra-o no seu projeto e digite:

```text
/plugin install rein --marketplace jnerytech/rein
/rein:setup
```

A primeira linha pergunta se deve adicionar a origem do plugin (`y`) e onde instalar (Enter instala para você). Depois o Claude:

1. olha o que a sua máquina tem e oferece instalar o que falta, com um sim para cada coisa;
2. lê o projeto e o histórico dele, e faz algumas perguntas, cada uma com uma sugestão;
3. escreve com você o rascunho da configuração. Digite `/exit`, depois `rein`: ele mostra o plano, e nada muda até você confirmar.

Com o npm, se preferir, rode `rein`: ele oferece uma vez adicionar o `/rein:setup` ao Claude Code, e num projeto ainda sem instruções a primeira linha do menu o configura.

```sh
npm install -g @jnerytech/rein
rein
```

![A líder delegou uma tarefa ao developer: uma linha acima do prompt conta os membros da equipe, os ocupados e o custo](../images/team-delegated.pt-BR.svg)

A linha acima do prompt da líder é o [hub do rein](hub.md); o `/team` alterna entre esta linha e uma tabela com todas as sessões. As imagens desta página são o programa de verdade num
projeto de demonstração, com um modelo roteirizado; por isso os números de tokens e de custo são exemplos.

> **Yolo por padrão.** O rein inicia o Claude Code com `--dangerously-skip-permissions`, então o Claude roda comandos e
> edita arquivos sem perguntar. Para pedidos de aprovação, use `--safe` ou `--mode <mode>`, ou o seu `--permission-mode`
> ([Modos de permissão](usage.md#modos-de-permissão); o `auto` pergunta pouco e mantém uma checagem). Prefira o yolo em
> repositórios em que você confia. Na primeira vez, o Claude Code pergunta se você confia na pasta e pede que aceite esse modo, e as
> duas perguntas começam em **No, exit**. Os membros de uma equipe não têm como responder, então antes da primeira equipe o rein abre o Claude Code para você responder, e depois continua.

## Requisitos e atualização

O rein precisa do Node.js 26.15+ e do `claude` v2.1.221 ou mais novo no seu `PATH`, com o login feito: ele passa
`--autocompact`. Com um Claude Code mais antigo, defina `REIN_AUTOCOMPACT=off` (veja [Uso](usage.md#janela-de-contexto-compactação-em-400k)).
No Windows nativo, uma sessão guiada precisa da v2.1.295 ou mais nova (veja [Editar e gerenciar os arquivos](project-context.md#editar-e-gerenciar-os-arquivos)).

- **Atualizar:** `npm install -g @jnerytech/rein@latest`. Isso sempre leva à versão mais recente, inclusive
  entre versões menores `0.x` (`0.1` → `0.2`), que o `npm update -g` pode pular. O rein avisa quando há uma [versão nova](usage.md#versões-novas). Com nvm, instale de novo depois de trocar de versão do Node.
- **Remover:** pare as suas equipes, rode `rein memory uninstall` nos projetos e então `npm uninstall -g @jnerytech/rein` e tire o plugin, se você o instalou ([Remover o rein](usage.md#remover-o-rein)).
- **Windows nativo:** o rein procura os programas dele só no seu `PATH`, nunca na pasta em que é iniciado. Antes do
  rein, no `cmd.exe`, o lançador do npm procura o `node` na pasta atual; o PowerShell não. Numa pasta em que você não confia, use o PowerShell, ou defina `NoDefaultCurrentDirectoryInExePath=1` para a sua conta do Windows.

## Primeiros passos

```sh
rein                      # menu; em português com --pt ou REIN_LANG=pt-BR
rein --architect          # o architect, chamado <folder>-architect-01
rein --reviewer --pt      # o reviewer, respondendo a você em português do Brasil
rein team --members developer,reviewer   # uma líder aqui, dois membros em segundo plano
```

![O menu inicial do rein, com a linha que configura o projeto com o Claude selecionada](../images/menu.pt-BR.svg)

- Num repositório git, a primeira sessão também instala no projeto a memória do rein, escondida do git: um hook, duas
  skills e o `.rein/`. O `rein memory uninstall` tira ([Notas de equipe](team-notes.md#os-arquivos-da-memória-no-seu-repositório)).
- Uma equipe precisa do [tmux](https://github.com/tmux/tmux/wiki). O `/leave` na líder a deixa rodando e o `rein team attach` volta.
  O `/exit` encerra só a líder, o `rein team stop` a equipe, o `rein team resume <name>` a traz de volta ([Equipes](teams.md#onde-a-líder-roda)).
- Qualquer outra coisa que você digitar vai para o `claude`: `rein --debugger --model opus "why does the build fail?"`.
- Para deixar a sua configuração fora de um projeto, acrescente `--repo-only`, que a isola ([o que isso faz e não faz](repo-only.md)).
- As sessões são impedidas de ler por acidente as senhas do seu `.env` ([o que isso não impede](secrets.md)).

## Como uma equipe funciona

Você diz à líder o que quer. Ela manda a tarefa a um membro, pede a outro que confira o resultado e conta como ficou.

Num repositório git, quem junta o trabalho à sua branch é um membro devops. Sem ele, como na equipe acima, a mudança fica na branch do
membro até você rodar `git merge rein/<run>/<member>` (ou adicione um com `rein team add devops`). Um membro começa
com os arquivos que o git acompanha: sem `.env` e sem dependências instaladas. Liste em [`.worktreeinclude`](worktrees.md) o que falta.

![Animação: a equipe inicia, você pede um cupom de desconto, a líder delega e relata a mudança verificada](../images/team-session.pt-BR.svg)

![Diagrama: a líder manda uma tarefa ao developer, o reviewer confere o commit e o devops faz o merge](../images/how-a-team-works.pt-BR.svg)

A qualquer momento, de outro terminal, `rein team status` lista as sessões e como abrir cada uma, e `rein team attach developer-01` coloca você no terminal de um membro.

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
| [Sessões isoladas](repo-only.md) | `--repo-only`: sessões e equipes que tiram o contexto só do repositório |
| [Senhas do .env](secrets.md) | Uma sessão usa uma senha sem lê-la, e o que isso não impede |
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
