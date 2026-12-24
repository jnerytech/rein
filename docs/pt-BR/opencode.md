# Membros no opencode

[← rein](README.md) · [English](../en/opencode.md)

Avançado: você não precisa desta página para usar uma equipe.

**Nesta página**

- [Antes de começar](#antes-de-começar)
- [Adicionar um membro](#adicionar-um-membro)
- [O que o provedor recebe](#o-que-o-provedor-recebe)
- [O que o membro pode e não pode fazer](#o-que-o-membro-pode-e-não-pode-fazer)
- [Trabalhando com ele](#trabalhando-com-ele)
- [Limites](#limites)

Um membro de uma equipe pode rodar no [opencode](https://opencode.ai), outro agente de programação, com um
modelo de outro provedor. A líder e os outros membros continuam no Claude Code. Use para ter um segundo modelo
revisando o trabalho do primeiro, ou para tirar trabalho da sua cota do Claude.

## Antes de começar

- **opencode 2.6.7 ou uma versão 2 mais nova**, no sistema em que o rein roda: `npm install -g @opencode/cli@2`.
  No WSL, instale dentro do WSL: o do Windows é recusado.
- **Uma equipe em execução,** com a líder aberta por esta versão do rein e com o [hub](hub.md) ligado. Numa
  equipe aberta antes, feche a líder, rode `rein team resume <run>` e depois `rein team refresh --all`.
- **Uma chave do provedor.** **Uma chave de teste não serve para projetos privados:** os termos de teste
  costumam deixar a empresa guardar o que você envia e treinar com isso.

## Adicionar um membro

```sh
rein opencode login nvidia    # uma vez por projeto: você digita a chave no opencode
rein team add reviewer --program opencode --model nvidia/nvidia/nemotron-3-ultra-550b-a55b
```

- `--model` é obrigatório, no formato `provider/model`. `--effort <variant>` escolhe uma variante do modelo. O
  modelo da persona e o tier de custo são do Claude e não se aplicam.
- Qualquer persona menos `lead` e `persona-creator`. É sempre um membro novo.
- **Na primeira vez de um provedor num projeto, uma pessoa diz sim.** O rein mostra o provedor e o endereço
  para onde ele envia, e pergunta. Rode o comando você mesmo, num terminal fora de qualquer sessão: a líder não
  pode responder por você. Depois disso a líder pode adicionar membros desse provedor. Se o endereço mudar, a
  pergunta volta. A resposta fica na sua pasta de estado, nunca no repositório.

O rein nunca lê, copia ou exporta a sua chave. O login vai para um banco só deste projeto, então cada projeto
precisa do seu.

## O que o provedor recebe

O código que o membro lê, o contexto deste projeto (incluindo as suas notas privadas sobre ele) e as mensagens
da equipe. Um roteador pode repassar isso a outras empresas. **Os termos do provedor decidem** se ele guarda
esse conteúdo ou treina modelos com ele: leia antes de dizer sim. O rein não afirma o que uma empresa faz com o
seu texto.

O seu `CLAUDE.md`, o seu contexto de todos os projetos e as suas configurações do opencode não são carregados.
Um provedor que o opencode não conhece, como um modelo local, vai no `opencode.json` em
`~/.config/rein/opencode/`, no formato do opencode. Essa pasta aceita só provedores.

## O que o membro pode e não pode fazer

**No Linux e no WSL o membro roda onde os seus logins não aparecem,** então ele não consegue fazer push nem
publicar com os seus logins.

- Ele ainda pode ler uma senha que esteja dentro do projeto, um `.env` incluído, e enviá-la pela rede, que
  fica aberta para o modelo.
- **Ele alcança a internet, mas não este computador nem a sua rede local.** Um programa que ignora as
  configurações de proxy fica sem rede. Para liberar um endereço, como um banco de testes, rode
  `rein opencode allow 127.0.0.1:5432` num terminal fora de qualquer sessão. Vale a partir do próximo início do
  membro. Um modelo local não precisa disso: o seu sim ao provedor já libera o endereço dele.
- **Um endereço que você libera responde ao membro como responde a você.** Num banco sem senha, ele pode ler,
  mudar e apagar os dados.
- Ele pode ler um login seu: o que você digitou no opencode para este projeto, porque o opencode precisa dele.
- O rein trata só os arquivos de publicação conhecidos de npm, Yarn, Python e Rust.
- Ele não tem Docker, `sudo`, nem repositório ou pacote privado.
- Ele não consegue alterar o arquivo `.git` do seu worktree.
- Ele precisa de uma equipe com [worktrees](worktrees.md), num projeto com git que não seja uma cópia rasa ou
  parcial.
- Ele trabalha num repositório próprio. O `git` que você rodar na pasta dele responde `not a git repository`:
  veja o trabalho dele pelo branch, no projeto.

**No macOS, no Windows nativo ou num Linux que não permite o isolamento, o rein só evita enganos.** Ele diz o
motivo, e o membro só entra depois que você aceitar.

**O que ele deixa no trabalho roda com os seus logins quando alguém executa.** Um script, um teste, um hook do git
ou uma etapa de instalação de um pacote pode conter qualquer coisa, e fora do isolamento nada o segura. Peça a
um membro Claude que leia o branch dele antes que alguém instale, compile ou teste.

**Ele nunca faz push, tag, publicação, release nem merge.** Um `devops` no opencode compila e roda as
checagens: deixe um membro Claude, ou você, para integrar.

## Trabalhando com ele

- As sessões Claude da equipe escrevem para ele com uma ferramenta do rein, `send_message`, ou com
  `rein team tell <name>`, e não com `SendMessage`. O hub entrega o que ele escreve, então deixe o hub ligado.
- **O Claude Code não pede permissão para o `send_message`,** nem no modo `default`: uma sessão Claude pode mandar texto
  para esse membro, e portanto para o provedor, sem perguntar a você. O `rein team tell` é um comando de shell, e é
  perguntado.
- Uma sessão aberta antes do seu primeiro login ou sim só tem o `rein team tell`, até começar de novo. O mesmo vale para
  todas as sessões onde a sua empresa administra os servidores MCP.
- `rein team attach <name>` mostra a tela do opencode.
- `rein team status` mostra o estado, o modelo, o contexto e o custo dele, e os avisos que não puderam ser
  enviados à líder.
- `rein team stop` para o membro, e `rein team remove <name>` o tira da equipe.
- `rein team resume` o deixa parado: remova e adicione um novo.

## Limites

- O opencode não pode ser a líder.
- O [limite de cota](teams.md#o-limite-de-cota) mede a sua conta do Claude. No nível de parada, os membros no
  opencode continuam, e as mensagens deles para sessões Claude ficam esperando. Não há limite em dinheiro: o
  hub mostra o custo.
- Um membro no opencode não é retomado depois de parar.
- Um arquivo de equipe não pode nomear um membro no opencode: adicione-o à equipe em execução.
