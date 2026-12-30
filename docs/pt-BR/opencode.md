# Membros no opencode

[← rein](README.md) · [English](../en/opencode.md)

Avançado: você não precisa desta página para usar uma equipe.

**Nesta página**

- [Antes de começar](#antes-de-começar)
- [Adicionar um membro](#adicionar-um-membro)
- [Iniciar uma equipe com um](#iniciar-uma-equipe-com-um)
- [O que o provedor recebe](#o-que-o-provedor-recebe)
- [O que o membro pode e não pode fazer](#o-que-o-membro-pode-e-não-pode-fazer)
- [A rede dele](#a-rede-dele)
- [Trabalhando com ele](#trabalhando-com-ele)
- [Limites](#limites)

Um membro de uma equipe pode rodar no [opencode](https://opencode.ai), outro agente de programação, com um
modelo de outro provedor. A líder e os outros membros continuam no Claude Code. Use para ter um segundo modelo
revisando o trabalho do primeiro, ou para tirar trabalho da sua cota do Claude.

## Antes de começar

- **opencode 2.6.7 ou uma versão 2 mais nova**, no sistema em que o rein roda: `npm install -g @opencode/cli@2`.
  No WSL, instale dentro do WSL: o do Windows é recusado.
- **Para adicionar um membro: uma equipe em execução,** com a líder aberta por esta versão do rein e com o [hub](hub.md) ligado. Numa
  equipe aberta antes, feche a líder, rode `rein team resume <run>` e depois `rein team refresh --all`.
- **Uma chave do provedor.** **Uma chave de teste não serve para projetos privados:** os termos de teste
  costumam deixar a empresa guardar o que você envia e treinar com isso.

## Adicionar um membro

```sh
rein opencode login nvidia    # uma vez por projeto e provedor: você digita a chave no opencode
rein team add reviewer --program opencode --model nvidia/nvidia/nemotron-3-ultra-550b-a55b
```

- `--model` é obrigatório, no formato `provedor/modelo`. `--effort <variant>` escolhe uma variante do modelo. O
  modelo da persona e o tier de custo são do Claude e não se aplicam. Sem `--effort`, o rein não escolhe variante:
  vale o padrão do provedor, que em alguns modelos é o nível mais alto, o mais caro.
- Qualquer persona menos `lead` e `persona-creator`. É sempre um membro novo.
- **Na primeira vez de um provedor num projeto, uma pessoa diz sim.** O rein mostra o provedor e o endereço
  para onde ele envia, e pergunta. Rode o comando você mesmo, num terminal fora de qualquer sessão: a líder não
  pode responder por você. Depois disso a líder pode adicionar membros desse provedor. Se o endereço mudar, a
  pergunta volta. A resposta fica na sua pasta de estado, nunca no repositório.

O rein nunca lê, copia ou exporta a sua chave. O login vai para um banco só deste projeto e deste provedor,
então cada projeto precisa do seu, e um membro em um provedor não vê a chave de outro.

Para retirar uma chave:

```sh
rein opencode logout nvidia    # pergunta e então apaga; sem um terminal para perguntar, acrescente --yes
```

Apaga o login salvo e as conversas dos membros deste projeto nesse provedor, inclusive as de membros removidos:
`db/nvidia/` e `data/nvidia/` em `~/.local/state/rein/opencode/<key>/` (`<key>` é o nome da pasta do projeto e
um código). Antes, remova os membros desse provedor ou pare a equipe deles. Rode você mesmo, fora de qualquer
sessão. A chave em si continua valendo: revogue no provedor se outra pessoa pode tê-la.

## Iniciar uma equipe com um

Uma equipe salva pode ter membros no opencode, para você não os adicionar a cada vez. Depois do seu primeiro login ou
sim no projeto, o [menu da equipe](teams.md#o-menu-da-equipe) oferece isso: monte uma equipe nova, abra as **Opções
avançadas**, escolha o membro, depois **opencode** como o programa dele, e digite o modelo e, se quiser, uma variante.

Num [arquivo de equipe](teams.md#o-arquivo-da-equipe), ele é escrito assim:

```json
{
  "members": [
    { "name": "developer-01", "persona": "developer" },
    { "name": "reviewer-01", "persona": "reviewer", "program": "opencode", "model": "nvidia/nvidia/nemotron-3-ultra-550b-a55b" }
  ]
}
```

- **O que ele pode dizer:** `name`, `persona`, `program`, `model` (obrigatório) e `effort`. Qualquer outro campo impede o
  início, e o rein diz qual é. O `model`, o `effort`, o `tier` e o `autocompact` da equipe são dos membros Claude dela.
- **O arquivo só pede: quem diz sim é você.** Antes de criar qualquer coisa da equipe, o rein diz qual membro o arquivo
  põe no opencode, com o modelo, e pergunta sobre cada provedor que você ainda não autorizou neste projeto. É assim para
  um arquivo que veio com o repositório e para um seu.
- **O modelo não é perguntado.** Num provedor que você já autorizou, quem pode mudar o arquivo pode escolher outro
  modelo, um mais caro também, ou mais membros. O início mostra o modelo de cada membro: leia essas linhas quando o
  arquivo não é seu.
- **Um não, ou a falta do login, para o início inteiro.** Nenhuma sessão, branch ou pasta é criada. Um sim que você deu
  a outro provedor antes desse não continua valendo.
- **O primeiro sim precisa de um terminal seu,** como no `rein team add`: dentro de uma sessão o início é recusado, com
  o comando a rodar.
- A equipe precisa de [worktrees](worktrees.md). O `rein team <name> --print-cmd` não inicia o opencode, e diz o que não
  conferiu.

## O que o provedor recebe

O código que o membro lê, o contexto deste projeto (incluindo as suas notas privadas sobre ele) e as mensagens
da equipe. Um roteador pode repassar isso a outras empresas. **Os termos do provedor decidem** se ele guarda
esse conteúdo ou treina modelos com ele: leia antes de dizer sim. O rein não afirma o que uma empresa faz com o
seu texto.

O seu `CLAUDE.md`, o seu contexto de todos os projetos e as suas configurações do opencode não são carregados.
Um provedor que o opencode não conhece, como um modelo local, vai no `opencode.json` em
`~/.config/rein/opencode/`, no formato do opencode. Essa pasta aceita só provedores. A pergunta também mostra
todo `baseURL` escrito ali para o provedor, inclusive um que você ponha num provedor que o opencode conhece.

## O que o membro pode e não pode fazer

![Um membro no opencode alcança a internet por um proxy do rein, e não este computador, a sua rede local ou os seus logins; o trabalho volta como uma branch](../images/opencode-member.pt-BR.svg)

**No Linux e no WSL o membro roda onde os seus logins não aparecem,** então ele não consegue fazer push nem
publicar com os seus logins. Isso precisa do `ip` (do iproute2) e do `perl`, num processador x86-64 ou ARM 64.

- Ele ainda pode ler uma senha que esteja dentro do projeto, um `.env` incluído, e enviá-la para qualquer
  lugar da internet.
- Ele alcança a internet, mas não este computador nem a sua rede local: veja [a rede dele](#a-rede-dele).
- Ele pode ler um login seu: o que você digitou no opencode para o provedor dele neste projeto,
  porque o opencode precisa dele.
- O rein trata só os arquivos de publicação conhecidos de npm, Yarn, Python e Rust.
- Ele não tem Docker, `sudo`, nem repositório ou pacote privado.
- Ele não consegue alterar o arquivo `.git` da sua worktree.
- Ele precisa de uma equipe com [worktrees](worktrees.md), num projeto com git que não seja uma cópia rasa ou
  parcial.
- Ele trabalha num repositório próprio. O `git` que você rodar na pasta dele responde `not a git repository`:
  veja o trabalho dele pela branch, no projeto.

**No macOS, no Windows nativo ou num Linux que não permite o isolamento, o rein só evita enganos.** Ele diz o
motivo, e o membro só entra depois que você aceitar.

O rein testa o isolamento a cada início. Se esse teste não termina em 15 segundos, o rein não pede que você
trabalhe sem ele: nada do opencode inicia, e o rein diz como tentar de novo.

**O que ele deixa no trabalho roda com os seus logins quando alguém executa.** Um script, um teste, um hook do git
ou uma etapa de instalação de um pacote pode conter qualquer coisa, e fora do isolamento nada o segura. Peça a
um membro Claude que leia a branch dele antes que alguém instale, compile ou teste.

**Ele não pede permissão, qualquer que seja o [modo de permissão](usage.md#modos-de-permissão) da equipe.** `--safe` e
`--mode` valem para as sessões do Claude Code. Este membro só é contido pelo que esta seção diz.

**Ele nunca faz push, tag, publicação, release nem merge.** Um `devops` no opencode compila e roda as
checagens: deixe um membro Claude, ou você, para integrar.

## A rede dele

No Linux e no WSL o membro tem uma rede própria, com uma única saída: um proxy do rein.

- **Ele alcança a internet inteira**, em qualquer porta. O que vem abaixo protege o seu computador e a sua rede
  local, não o conteúdo do projeto.
- **Este computador e a sua rede local são recusados:** o seu roteador e as suas outras máquinas também.
- **Só saem os programas que usam um proxy HTTP.** O rein o define para o membro: o `git` por HTTPS e o `npm`
  o usam, o `ssh` não. Se você tem um proxy seu, o do rein passa por ele. O rein não inicia um membro quando o
  endereço do seu proxy contém um login.

Para deixar os membros usarem um endereço, como um banco de testes, rode isto no projeto, num terminal fora de
qualquer sessão:

```sh
rein opencode allow 127.0.0.1:5432             # pergunta e então abre este host e esta porta
rein opencode allow                            # lista o que está aberto
rein opencode allow --remove 127.0.0.1:5432    # fecha
```

- **O que ele abre:** um host e uma porta. Não há faixas nem `*`. Escreva um serviço deste computador como
  `127.0.0.1:<porta>` ou `localhost:<porta>`: qualquer programa do membro o alcança, um driver de banco também.
  Um endereço em outro lugar da sua rede só é alcançado por HTTP e HTTPS, ou por programas que abrem um túnel
  pelo proxy. O membro precisa usar o nome ou o endereço que você escreveu.
- **Para quem:** todos os membros opencode deste projeto, em qualquer provedor. Os seus membros Claude não mudam.
  A lista fica na sua pasta de estado, então um projeto que você baixa não consegue abrir nada.
- **Um modelo no seu computador ou na sua rede** não precisa de `allow`: o seu sim ao provedor dele libera o
  endereço desse provedor, só para os membros que o usam.
- **Quando vale:** quando um membro inicia. Um membro em execução continua com o que tinha, também depois do
  `--remove`: para mudar o que um alcança, rode `rein team refresh <name>`.

O que ele não protege:

- **Um endereço que você libera responde ao membro como responde a você.** Num banco sem senha, ele pode ler,
  mudar e apagar os dados.
- **Um nome que você libera é seguido para onde apontar,** para este computador ou a sua rede também. Libere só
  nomes em que você confia.
- Endereços link-local e de metadados de nuvem, como `169.254.169.254`, nunca são abertos.
- Sem o isolamento (macOS, Windows nativo ou um Linux que não o permite) não há rede separada: o membro alcança o
  que você alcança, e o `allow` não muda nada.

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
- Quando fechar a sessão não o encerra, porque o processo que o mantém travou, o rein encerra o servidor do opencode
  dele, os comandos que rodam abaixo do servidor e esse processo. O `stop`, o `remove` e o freio de
  [um limite](limits.md) fazem o mesmo. Sem isolamento, um comando que foi para o segundo plano como daemon pode
  continuar depois do membro.
- Quando ele não inicia, a líder é avisada do motivo em poucas palavras: sem login, algo não permitido, ou outro
  erro. A tela dele, `rein team attach <name>`, diz o resto.
- `rein team resume` o traz de volta, com a conversa e o trabalho. Ele confere de novo o que este sistema consegue
  esconder e para onde o provedor envia, e pergunta a você quando isso mudou. O membro que não passa numa checagem
  continua parado, com o motivo, e os outros iniciam. Nada dele é apagado.
- O turno que a parada interrompeu não é executado de novo: o membro volta parado, e a líder é avisada.
- O `rein team refresh <name>` o inicia de novo, com o prompt atual e a conversa dele, depois das mesmas checagens.
  O que não conseguiria iniciar de novo continua rodando.
- O `rein team add <name>` de um membro removido o traz de volta, com a conversa dele, depois das mesmas checagens.

## Limites

- O opencode não pode ser a líder.
- Nada impede um membro no opencode de ler o `.env`: ele é orientado a usar o `rein secret`, e nenhum hook recusa
  ([Senhas do .env](secrets.md)).
- O [limite de cota](limits.md#o-limite-de-cota) mede a sua conta do Claude. No nível de parada, os membros no
  opencode continuam, e as mensagens deles para sessões Claude ficam esperando. Um
  [limite em dólares](limits.md#um-limite-em-dólares) conta também o que eles custam, e para-os com o resto da equipe.
- Depois de um limite de cota, a retomada automática só traz de volta um membro no opencode quando nada precisa
  ser perguntado. Senão ele continua parado: a líder é avisada do motivo, o `rein team status` o mostra, e o
  `rein team resume` pergunta.
- **O seu próximo `rein opencode login` abre o banco em que um membro escreveu.** Linhas que um membro hostil
  poderia deixar lá foram testadas no Linux com o isolamento, e nada rodou. Sem o isolamento isso não foi testado, e
  lá nada segura um membro. Para começar limpo, antes remova os membros desse provedor e rode
  `rein opencode logout <provider>`; isso também apaga o login salvo e as conversas deles.
