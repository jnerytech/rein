# Isolada: usar só o que o repositório traz

[← rein](README.md) · [English](../en/repo-only.md)

`--repo-only` torna uma sessão, ou uma equipe, **isolada**: ela usa o contexto de um repositório só. As suas instruções,
skills, agentes, plugins e servidores MCP ficam de fora. Use quando as sessões precisam agir igual para todos que trabalham no
repositório, ou quando a sua própria configuração atrapalha o projeto.

O que você guarda no rein para este projeto entra, mesmo quando está só na sua máquina: os arquivos de contexto, as
preferências aceitas e as personas dele. Uma persona sua que você nomeia também entra.

**Não é um sandbox de segurança.** A opção não protege contra código malicioso: não limita o que uma sessão pode fazer.
Leia [o que ela não protege](#o-que-ela-não-protege) antes de confiar nela.

## Iniciar uma sessão ou uma equipe

```sh
rein --repo-only --developer                           # uma sessão, com uma persona
rein --repo-only --plain                               # uma sessão, sem persona
rein team --members developer,reviewer --repo-only     # uma equipe nova
rein team <name> --repo-only                           # uma equipe salva
```

- **Uma equipe:** toda sessão da equipe tem a opção, e `resume`, `refresh` e `add` a seguem. Não dá para mudá-la depois
  do início. O `rein team status` diz que a sua configuração pessoal fica de fora; num pipe, `contexto: só este repositório (--repo-only)`. Uma sessão da líder ou de um
  membro que você retoma sozinha, fora da equipe, mantém a opção como uma sessão avulsa (abaixo).
- **No menu da equipe:** **Isolada**, no resumo de uma equipe nova e na tela de uma equipe salva, ligada ou desligada.
  O resumo diz o que fica de fora nos dois casos. Ligar ali vale como digitar a opção.
- **Com o `/rein:setup`:** o Claude sugere a opção para uma equipe nova. O plano do
  rein tem uma linha, **Isolada**, e diz acima das respostas o que fica de fora. Aplicar o plano inicia a equipe sem outra
  pergunta; os próximos inícios perguntam, como [abaixo](#a-partir-de-uma-equipe-salva).
- **Uma sessão avulsa** não tem item no menu: digite `--repo-only`. A retomada o mantém: o rein registra, fora do
  repositório, quais sessões foram abertas com ele, e `--last`, `--continue`, `--resume <id>` e o menu o ligam de novo e
  avisam. Uma sessão que um `/clear` ou um fork começou a partir de uma delas também o mantém. Para trabalhar sem ele,
  comece uma sessão nova.
- **Onde o rein não tem como saber**, digite `--repo-only` de novo: quando você escolhe a sessão na lista do próprio
  Claude, quando o rein avisa que não conseguiu registrar ou ler, e numa sessão aberta antes de o rein guardar esse
  registro. De um jeito ou de outro, o que entrou na conversa vindo de fora numa sessão anterior continua nela.

### A partir de uma equipe salva

Um [arquivo de equipe](teams.md#o-arquivo-da-equipe) pode pedir a opção com `"repoOnly": true`.

Quando o arquivo é do repositório, em `.rein/teams`, o rein pergunta a cada início, porque a opção também deixa de
fora a sua configuração pessoal (os exemplos desta página estão em inglês):

```
! The repository asks to start this team without your own setup (--repo-only, in
  /home/ana/code/my-shop/.rein/teams/t.json).

  Your own hooks, plugins and skills are left out. What you have that can stop
  an action stays on.
  Of yours, this does NOT work there: PreToolUse (Bash), policy.
Start the team that way?
  Type y and press Enter. Enter alone means no.
```

O Enter sozinho é um não, e então nada começa. Sem um terminal para perguntar, o rein recusa. Para iniciar sem a
pergunta, digite você a opção: `rein team <name> --repo-only`.

## Ler o que ficou de fora

No início, e quando você retoma uma equipe, o rein diz o que fica de fora:

```
! Your own setup is left out (--repo-only).

  Left out: your skills, commands, agents, plugins, MCP servers and CLAUDE.md
  files, and the skills, plugins and connectors of your claude.ai account.
  Left out of your settings: outputStyle, permissions.additionalDirectories,
  2 other hooks.
  Yours, and on, since they can stop an action: PreToolUse (Write),
  guard@market.
  Guards of yours that do NOT work here: PreToolUse (Bash), policy. The reason:
  the MCP server it calls stays out.
  MCP servers of the repository that start, as you approved them: "repo-server".
  This does not protect against malicious code: it does not limit what the
  sessions can do.
```

## O que fica de fora

| De onde | O que fica de fora |
|---|---|
| A sua pasta do Claude Code | `CLAUDE.md`, regras, skills, comandos, agentes, plugins, estilo de saída, hooks, a memória do próprio Claude Code. Não as suas [proteções](#as-suas-proteções) |
| `~/.claude.json` | Os seus servidores MCP |
| Pastas acima do repositório | `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, regras, `.mcp.json` |
| Os arquivos locais da pasta do repositório | `CLAUDE.local.md`, e `.claude/settings.local.json` menos o que está abaixo |
| Arquivos fora do repositório que o `CLAUDE.md` dele importa | O texto importado, mesmo que você já tenha aprovado a importação |
| A sua conta do claude.ai | Skills, plugins e conectores, e o Claude no Chrome |
| O que você guarda no rein para todos os projetos | Os seus [arquivos de contexto](project-context.md) para todos os projetos, e as personas suas que você não nomeou |

## As suas proteções

Uma proteção é um hook seu que pode barrar ou mudar uma ação, ou um plugin com um hook assim. As suas proteções continuam
ligadas, e o início diz quais são.

- **Quais hooks contam:** os de todo evento menos os que só observam, como `SessionStart` e `Notification`. Um plugin
  cujos hooks o rein não consegue ler também conta. Ele entra inteiro, com as skills, sem os servidores MCP dele. O
  início também nomeia os seus plugins em que o rein não achou proteção, que ficam de fora: olhe essa lista uma vez.
- **O que vem junto:** as variáveis do `env` das suas configurações, porque uma proteção pode ler alguma. Não as que
  começam com `CLAUDE_`, `ANTHROPIC_` ou `REIN_`, nem uma que o repositório também define: vale a dele, e o início avisa.
- **Uma proteção que não consegue funcionar é nomeada, com o motivo:** ela chama um servidor MCP seu, o programa dela não
  existe, é um plugin da sua pasta de skills com opções, ou o rein não tem como saber se o plugin vem da origem em
  que você confiou. Neste último caso, rode `claude plugin marketplace add <endereço>` com o seu endereço, fora do projeto,
  e inicie de novo.
- **Um repositório não consegue desligá-las** com `disableAllHooks` ou `enabledPlugins`. Você consegue, nos seus arquivos
  de configurações. Onde o arquivo do repositório desliga os hooks e uma proteção sua está ligada, os hooks do próprio
  repositório também rodam.
- **O que o rein não vê:** uma proteção que depende de algo que um hook `SessionStart` seu fez, e um hook num
  `settings.local.json` que o rein não sabe se é seu. Esses ficam de fora, e o início diz quantos são. Onde as suas
  configurações não dizem de onde vem um marketplace, o rein usa a origem que o Claude Code tem para ele; `claude
  plugin marketplace add <endereço>` põe a sua.

## Usar uma coisa sua num projeto

O `rein bring` lista o que você tem fora do projeto, e o que as sessões isoladas dele recebem:

```sh
rein bring                           # a lista: o que entra e o que fica de fora
rein bring add server postgres       # traz um, pelo nome
rein bring remove server postgres    # tira de novo
```

O menu tem a mesma lista em **Configurações do projeto**, em **O que entra de fora**.

- **Pelo nome:** um hook, um plugin, um servidor MCP seu e um arquivo das suas instruções ao rein para todos os
  projetos. O rein lê o seu a cada início, então uma atualização não se perde.
- **Os conectores da sua conta do claude.ai** aparecem na lista e ficam de fora. Uma sessão aberta sem o `--repo-only`
  os tem; ou acrescente o mesmo serviço como servidor MCP, quando ele tiver um.
- **Uma mudança vale para as sessões que abrirem depois dela.** Uma proteção sobre a qual você não decidiu já está dentro.
- **Com um hook ou um plugin** passam junto as variáveis do `env` das suas configurações, como com uma proteção. A lista
  diz os nomes.
- **Um membro no [opencode](opencode.md)** recebe as suas instruções também, e o provedor dele junto. Quando o projeto tem
  um, a lista avisa.
- **Só você muda a lista,** no seu próprio terminal. Uma sessão pode lê-la.

Um texto ainda não entra pelo nome. Ponha-o no projeto:

| Do que você precisa | O que fazer |
|---|---|
| Uma skill, um agente ou um comando | Copie para `.claude/skills/`, `.claude/agents/` ou `.claude/commands/` do repositório |
| Instruções do seu `CLAUDE.md` | Copie a parte necessária para os [arquivos de contexto](project-context.md) do projeto, que podem ficar só na sua máquina |

- **Faça commit do que você pôs no repositório** quando uma equipe trabalha nele: membros nas próprias
  [worktrees](worktrees.md) recebem só o que está em commit. Todos que usam o repositório passam a ter aquilo, então
  procure antes chaves e dados pessoais.
- **Um servidor MCP para todos** vai no `.mcp.json` da raiz do repositório, com cada segredo como `${NAME}`. O rein
  [pergunta uma vez a cada pessoa](#aprovar-os-servidores-mcp-do-repositório).

## O que ainda entra

**Do repositório:** o `CLAUDE.md`, as regras, skills, comandos, agentes, hooks e a pasta `.rein/` dele, e os plugins que
as configurações dele ligam, sem os servidores MCP deles. As personas que vêm com o rein, o hub e as ferramentas de
equipe funcionam como sempre. O quadro, as specs, as notas, os fatos, as pesquisas e os registros de decisão do projeto
também, mesmo quando o projeto os guarda fora do repositório.

**De você,** porque a sessão precisa, ou porque só serve para segurar:

| O quê | De onde |
|---|---|
| O seu login | como sempre |
| O endereço, as chaves, o programa que dá a chave, o provedor de nuvem, os proxies e os certificados | o seu `settings.json` |
| Os nomes de modelo em `env` | o seu `settings.json`, quando o repositório não define nenhum |
| `model`, `cleanupPeriodDays` | o seu `settings.json`, quando o repositório não define, e o seu `settings.local.json`. Um `model` de lá fica de fora quando um arquivo desses define uma conta ou uma chave |
| Regras de permissão `allow`, `deny` e `ask` | os seus dois arquivos de configurações |
| `sandbox` | os seus dois arquivos de configurações. Um valor único do seu `settings.json` não afrouxa um do repositório |
| Configurações que só restringem, como `deniedMcpServers` ou `disableBypassPermissionsMode` | os seus dois arquivos de configurações |
| O que só você vê, como `theme`, `statusLine`, `editorMode` e as notificações, e `attribution` | o seu `settings.json`, quando o repositório não define |
| As suas [proteções](#as-suas-proteções), com o `env` que elas podem ler | os seus dois arquivos de configurações e os seus plugins |
| A sua resposta ao aviso sobre pular as checagens de permissão | os seus dois arquivos de configurações. O rein a repete e nunca a dá por você |
| Variáveis que só impedem o Claude Code de enviar dados, como `DISABLE_TELEMETRY` | os seus dois arquivos de configurações |

Os dois arquivos são o `settings.json` da sua pasta do Claude Code e o `.claude/settings.local.json` do projeto. Mais
nada das suas configurações passa, `additionalDirectories` e os seus outros hooks inclusive. Os seus atalhos de teclado
funcionam: o próprio Claude Code os lê.

O rein trata um `settings.local.json` como seu quando a pasta está num repositório git, o git não acompanha o arquivo e
nenhum link leva a ele. Senão, aproveita só o que restringe: nenhuma regra `allow` e nenhuma resposta ao aviso. Uma conta
ou uma chave nesse arquivo nunca é usada: a sessão usa a sua própria conta, e o início avisa.

Um membro no [opencode](opencode.md) recebe os arquivos de contexto deste projeto, nenhuma preferência sua e nenhum
servidor MCP do repositório.

**O que você digita** para a sessão passa, e o início de uma sessão avulsa lista: `--mcp-config`, `--plugin-dir`,
`--plugin-url`, `--add-dir`, `--settings`, `--agents` e `--chrome`.

**O que nada consegue impedir:**

- As políticas da sua empresa, com o `CLAUDE.md` e os plugins obrigatórios delas. Onde a empresa tem o próprio arquivo de
  servidores MCP, é ele que decide quais iniciam.
- Fatos que o Claude Code acrescenta sozinho, como o seu nome de usuário do git, o e-mail da conta e uma descrição do
  sistema.
- Uma mensagem de outra sessão sua do Claude.

## Aprovar os servidores MCP do repositório

Nenhum servidor do `.mcp.json` do repositório inicia até você dizer sim a ele no rein. Uma aprovação que você deu no
Claude Code, ou uma nas configurações do repositório, não conta.

O rein pergunta quando você inicia uma sessão ou uma equipe, ou roda `rein team resume`, `add` ou `refresh`, num terminal
e fora de qualquer sessão do Claude Code. Ele mostra a definição inteira de cada servidor:

```
rein: the repository's .mcp.json has an MCP server you have not said yes to: "repo-server". Its definition, 7
      lines:
  {
    "command": "/opt/node/bin/node",
    "args": [
      "./tools/server.mjs",
      "repo-server"
    ]
  }
rein: What it runs can read what the session can, your account's key or token included.
rein: A yes covers this definition, not what its command runs or what its address answers: a change there asks
      nothing.
Let the sessions of this project start "repo-server" (the 7 lines above)?
  Type y and press Enter. Enter alone means no.
```

1. Leia a definição. Ela diz o que vai rodar. Num servidor em um endereço, o rein também diz quais variáveis envia para
   lá, e aponta valores que parecem segredos.
2. Leia o script ou o pacote que o comando roda. A pergunta não o mostra.
3. Digite `s` para iniciá-lo (`y` quando o rein está em inglês, como no exemplo), ou aperte Enter para deixá-lo de fora.

- O rein guarda só o sim, para aquela definição exata naquele projeto. Pergunta de novo quando a definição muda, e depois
  de um não. Uma definição que volta a ser uma que você já aprovou não pergunta nada.
- Para recusar um servidor de vez, ou retirar um sim, ponha o nome dele em `disabledMcpjsonServers` nas suas
  configurações. Vale também o nome como o Claude Code o escreve nos nomes das ferramentas: `my_server` recusa também
  `my server`.
- Sem ninguém para perguntar, como num membro que a líder acrescenta, um servidor sem o seu sim fica de fora, e o início o
  nomeia.
- O rein pergunta sobre o `.mcp.json` da pasta em que você inicia, e o das pastas acima dela até a raiz do repositório.
  Vale o mais próximo. Depois, cada sessão confere os arquivos da própria pasta contra o seu sim. Uma
  definição que a branch de um membro mudou ou acrescentou fica de fora e é nomeada, e o membro inicia.
- O rein pergunta sobre no máximo 20 servidores por início. Os outros ficam de fora.
- Ficam de fora sem pergunta: uma definição que usa uma variável da sua conta ou do modelo, uma grande demais para mostrar
  inteira (mais de 100 linhas ou 8 KB) e um servidor com nome igual ao do próprio rein.
- O `--print-cmd` mostra só os nomes dos servidores.

## Em segundo plano

```sh
rein --repo-only --developer --bg --safe
```

Uma sessão avulsa iniciada com `--bg` é isolada como qualquer outra, com as suas proteções e a verificação das senhas do
`.env`. O Claude Code a mantém rodando sozinho; abra com a linha `claude attach <id>` que ele imprime.

- **As verificações de permissão ficam ligadas.** Inicie com `--safe` ou `--mode acceptEdits`. Uma persona pula as
  verificações por padrão, e o Claude Code só aceita o seu sim para isso nas suas próprias configurações, que uma sessão
  isolada não lê. O rein recusa o início e mostra os comandos para usar no lugar. Quando uma sessão dessas pergunta
  algo, ela espera até você abri-la.
- **Os arquivos privados ficam depois do início.** O que o rein passa das suas configurações e dos servidores MCP do
  repositório fica em arquivos da pasta de estado do rein (`~/.local/state/rein/background/`), que só você lê e que podem
  ter chaves. O Claude Code os lê cada vez que inicia a sessão de novo. Um início posterior do rein os apaga quando a
  sessão não está mais no Claude Code, por exemplo depois de `claude rm <id>`. Enquanto o rein não rodar de novo, eles
  ficam.
- **Uma sessão nunca inicia sem eles.** Se um arquivo sumir, o Claude Code se recusa a iniciar a sessão de novo.
- **Retomar mantém o isolamento.** O rein encontra a sessão nova no Claude Code e a registra como isolada. Quando não
  consegue, ele diz.

`--tmux` e `/bg` não funcionam com esses arquivos.

## O que ela não protege

- **O script por trás de um servidor que você aprovou.** O sim vale para a definição, como `node ./tools/server.mjs`, não
  para o que está no arquivo. Mude o arquivo, e o próximo início roda o texto novo sem pergunta. Vale também nos modos de
  permissão que perguntam antes de rodar um comando: um membro que consegue editar o script consegue fazê-lo rodar no
  próximo início, sem o pedido de permissão para o comando.
- **A cópia de cada membro.** Um caminho relativo numa definição conta a partir da pasta da sessão. Um membro na própria
  [worktree](worktrees.md) roda o arquivo que a branch dele tem lá.
- **Uma proteção sua que o início diz que não funciona.** Veja [As suas proteções](#as-suas-proteções). As suas regras
  `deny` e `ask` valem do mesmo jeito. Um hook de que o projeto precisa deve ficar no repositório.
- **A própria sessão.** Ela pode ler qualquer arquivo, rodar programas e acessar a rede, conforme as permissões. O seu
  `~/.claude/CLAUDE.md` não é carregado, mas a sessão ainda consegue ler o arquivo.
- **O repositório.** As instruções, os hooks e as configurações dele valem por inteiro. Use a opção para deixar a sua
  configuração fora de um projeto, não para abrir um repositório em que você não confia.
- **Um link no repositório.** Um `CLAUDE.md` que é um link para um arquivo de fora é lido.

Esta página foi testada no Linux, com o Claude Code 2.1.358. macOS, Windows nativo, políticas de empresa e provedor de
nuvem não foram testados.

## Quando o rein recusa

| A mensagem fala de | O que fazer |
|---|---|
| A sua própria pasta do Claude Code (você está na sua pasta pessoal) | Inicie num repositório |
| Uma regra ou um caminho das suas configurações que o rein não sabe o que quer dizer | Corrija no arquivo que o rein nomeia |
| Uma persona sua que a equipe do repositório nomeia, ou que uma sessão pede | Inicie uma equipe sua com ela, ou rode a linha de `rein team add` que o rein mostra. Ou copie o arquivo para `.rein/personas/<lang>/` |
| `--interactive` ou `--setting-sources` | Tire essa opção |
| `--bg` ou `--background` sem as verificações de permissão | Inicie com `--safe` ou `--mode acceptEdits`, ou tire o `--repo-only`. Veja [Em segundo plano](#em-segundo-plano) |
| `--tmux` | Tire a opção. Isso acontece quando o rein passa um servidor, ou um texto das suas configurações, num arquivo temporário que ele apaga quando a sessão termina |

Dois outros casos não impedem o início:

- Uma regra `allow` que conta a partir de uma pasta cujo caminho tem `[`, `]`, `*` ou `?` (ou `\` no macOS e no Linux)
  fica de fora e é nomeada.
- Quando um `claudeMdExcludes` do repositório, ou do seu `--settings`, tem um padrão que começa com `!`, nenhum
  `CLAUDE.md` é lido. O início avisa.
