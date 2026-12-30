# Isolamento: as sessões começam com a configuração do projeto

[← rein](README.md) · [English](../en/isolation.md)

Uma sessão ou equipe que o rein inicia recebe **a configuração do projeto**: o que o repositório traz e o que você guarda
no rein para este projeto. As suas skills, agentes, comandos, plugins, servidores MCP e o seu `CLAUDE.md` ficam de fora até
você trazê-los. Esta página chama uma sessão assim de **isolada**.

**Não é um sandbox de segurança.** O isolamento não protege contra código malicioso: não limita o que uma sessão pode
fazer. Leia [o que ele não protege](#o-que-ele-não-protege) antes de confiar nele.

## Achar uma coisa sua que sumiu

| O que você quer | O que fazer |
|---|---|
| Ver o que você tem e o que entra | Rode `rein bring` no projeto |
| Trazer uma coisa, para este projeto | `rein bring add <kind> <name>` ([Trazer as suas coisas](#trazer-as-suas-coisas)) |
| Usar tudo o que é seu, num início só | Acrescente `--with-my-setup` |
| Nunca isolar este projeto | No menu, abra **Configurações do projeto** e selecione **Isolado da sua configuração pessoal: sim**. Passa a **não** |
| Usar um conector do claude.ai, ou o servidor de um plugin | [Acrescente ao projeto](#usar-um-conector-ou-o-servidor-de-um-plugin) |

`rein --plain` é o Claude Code como você o tem, sem nada do rein, então não é isolado.

Uma conversa que começou com a sua configuração pessoal continua com ela. Uma equipe de antes do isolamento
[passa a ser isolada quando você a retoma](#equipes-de-antes-do-isolamento). Se você usava `--repo-only`, tire a opção: todo
início é assim agora.

## O que uma sessão recebe

| Entra sozinho | Fica de fora até você trazer |
|---|---|
| O `CLAUDE.md`, as regras, skills, comandos, agentes, hooks e a pasta `.rein/` do repositório | As suas skills, agentes e comandos |
| Os plugins que as configurações do repositório ligam, sem os servidores MCP deles | Os seus plugins, hooks e servidores MCP |
| O que você guarda no rein para este projeto: arquivos de contexto, preferências, fatos e notas, mesmo só na sua máquina | O seu `CLAUDE.md` e as suas regras |
| Uma persona sua que você nomeia, ou que a sua equipe nomeia | Os seus arquivos de contexto do rein para todos os projetos |
| As suas [proteções](#as-suas-proteções) | As skills, plugins e conectores da sua conta do claude.ai |
| O seu login, e [algumas das suas configurações](#o-que-passa-das-suas-configurações) | |

Um `CLAUDE.md`, um `AGENTS.md` ou regras numa pasta acima do projeto também ficam de fora, e o início diz quais são.

As personas que vêm com o rein, o hub e as ferramentas de equipe funcionam como sempre. O quadro, as specs, as pesquisas e
os registros de decisão do projeto também, mesmo quando o projeto os guarda fora do repositório.

## O que o Claude Code acrescenta por conta própria

O isolamento é sobre a sua própria configuração. O Claude Code ainda acrescenta dois servidores dele, que não são os seus
conectores nem os seus plugins, então uma sessão isolada os recebe:

| Servidor | Quando entra | O que ele pode fazer | Desligue com |
|---|---|---|---|
| `claude-artifacts` | Você está logado no claude.ai | Ler, publicar e apagar os artifacts da sua conta | `"enableArtifact": false` nas suas configurações, ou `CLAUDE_CODE_DISABLE_ARTIFACT=1` |
| `ide` | Você roda no terminal do VS Code ou do JetBrains | Rodar código e ler diagnósticos no editor | `CLAUDE_CODE_AUTO_CONNECT_IDE=false`, ou `"deniedMcpServers": [{ "serverName": "ide" }]` |

- Os valores acima só desligam um recurso, então o rein os repassa das suas configurações para uma sessão isolada, como faz
  com as suas proteções. Um valor que liga um recurso não é repassado: um repositório não consegue ligá-lo de volta.
- `--strict-mcp-config` não tira o `claude-artifacts`, e `disableClaudeAiConnectors` também não; as chaves acima tiram.

## Responder ao primeiro início num projeto

No primeiro início de uma sessão ou equipe num projeto, num terminal, o rein mostra uma tela: as suas proteções, o que os
textos do projeto citam (`CLAUDE.md`, o README, as instruções dele) e quanto fica de fora. Ele pergunta o que trazer, só
para você.

| Resposta | O que faz |
|---|---|
| **Só as minhas proteções** | As suas proteções entram, e nada mais. O Enter sozinho escolhe esta. Sem proteção, ela é **Só a configuração do projeto** |
| **As proteções e …** | Traz também o que os textos do projeto citam |
| **Escolher um por um** | Você marca o que entra. Uma proteção desmarcada deixa de proteger você neste projeto |
| **Usar tudo o que é meu, sem isolamento** | A sua configuração inteira, neste projeto daqui para a frente |

- Um repositório pode escrever qualquer nome nos textos dele, então leia a tela antes de trazer o que ele cita.
- **O Esc não decide nada:** as suas proteções continuam ligadas e o próximo início pergunta de novo, no máximo três vezes.
- Sem nada seu para trazer, o rein não pergunta. Um início sem terminal, com `-p` ou de dentro de uma equipe também não
  pergunta: as suas proteções entram.
- **Com [Configurar este projeto com o Claude](usage.md#modo-interativo), ou `/rein:setup`,** a tela não vem antes. O plano
  lista o que seu entra, com o motivo do Claude para cada item, e o seu sim ao plano responde a ela.
- Para mudar a resposta depois, use `rein bring`.

## Ler o que um início diz

O primeiro início de um projeto diz o que fica de fora, quais proteções suas estão ligadas e quais não funcionam (os
exemplos desta página estão em inglês):

```
! Your own setup is left out.

  Left out: your skills, commands, agents, plugins, MCP servers and CLAUDE.md
  files, and the skills, plugins and connectors of your claude.ai account.
  Left out of your settings: 1 other hook.
  Yours, and on, since they can stop an action: check.sh (before each command).
  If something you need is missing: rein bring chooses what comes into this
  project, and --with-my-setup starts with all of your setup.
  This does not protect against malicious code: it does not limit what the
  sessions can do.
```

Daí em diante, um início num terminal diz uma linha sobre a sessão, e só o que mudou:

```
rein: developer, 2 context files, isolated; what stays out: rein bring.
```

- O que é novo desde o seu último início neste projeto vem abaixo dessa linha. Uma proteção que ele citava e que sumiu é
  dita uma vez.
- **Uma proteção sua que não funciona é dita a cada início**, até você consertá-la ou tirá-la da lista com `rein bring`.
- `rein bring` mostra a lista inteira, com as proteções e o motivo de cada uma que falha.
- Sem terminal, com `-p` e com `--print-cmd`, o início diz tudo, todas as vezes.

Se não há nada seu para ficar de fora, e nada pede a sua atenção, o início diz só a sua linha.

## Trazer as suas coisas

`rein bring` lista o que entra da sua configuração pessoal e o que fica de fora. O menu tem a mesma lista, como
**O que entra de fora**, nas configurações do projeto.

```sh
rein bring                                      # o que entra, e o que fica de fora
rein bring add server postgres                  # trazer um, só para você
rein bring add skill release-notes --everyone   # pôr uma cópia no repositório
rein bring edit skill release-notes             # editar a cópia
rein bring remove skill release-notes           # tirar
```

| Tipo | O que é | Só para você | Com `--everyone` |
|---|---|---|---|
| `skill`, `agent`, `command` | Um seu | Uma cópia que o rein guarda | Uma cópia no `.claude/` do repositório |
| `account-skill` | Uma skill da sua conta do claude.ai | Uma cópia que o rein guarda | Uma cópia em `.claude/skills/` |
| `claude-md` | O seu `CLAUDE.md`, ou um arquivo da sua pasta `rules/` | Somado ao seu [arquivo de contexto](project-context.md) deste projeto | Somado ao `.rein/personas/<lang>/all.md` do repositório, só onde o git guarda o `.rein/` |
| `server` | Um servidor MCP seu | Lido das suas configurações a cada início | Escrito no `.mcp.json` |
| `plugin`, `hook` | Um seu | Lido das suas configurações a cada início | Não há |
| `instructions` | Os seus arquivos de contexto do rein para todos os projetos | Lidos a cada início | Não há |

- **Você vê o que o rein vai escrever antes,** e escolhe entre escrever, editar antes ou não escrever. Enter quer
  dizer não escrever com `--everyone`, e quando escrever apagaria arquivos que você acrescentou à sua cópia. O `edit` e a opção de editar abrem o seu editor.
- **Para todos,** faça commit do que o rein escreveu: um membro na própria [worktree](worktrees.md) recebe só o que está em
  commit. O rein recusa um arquivo que tenha uma chave ou um valor do seu `.env`, mas não reconhece toda senha: leia o que
  ele mostra.
- **Um `CLAUDE.md` para todos precisa que o git guarde o `.rein/`,** o que por padrão ele não faz. O rein então
  não escreve nada e avisa. Rode `rein project store repo --no-gitignore`
  ([Onde o rein guarda os arquivos do projeto](project-files.md)) e adicione de novo.
- **Uma cópia sua tem um nome próprio:** `/mine:<nome>`. `/<nome>` também funciona enquanto nada mais tiver esse nome.
- **O rein não atualiza uma cópia.** Quando o seu original muda, a lista avisa. Rode o `add` de novo para ver o que difere e quais
  arquivos da sua cópia ele apaga. Um `claude-md` você edita onde está.
- **O `remove` tira a cópia de uma skill, um agente ou um comando que o rein guarda para você.** Ele apaga a cópia, a não
  ser que ela esteja diferente do seu original: aí o rein a move para fora do que as sessões carregam e diz onde ela está.
  Desmarcá-la na tela do primeiro início faz o mesmo.
- **Uma cópia no repositório, ou um texto num arquivo de contexto, fica** depois do `remove`: apague no arquivo. Até lá,
  as sessões continuam recebendo, e o `rein bring` mostra o item à parte, em **Fora da sua lista, mas as sessões ainda
  recebem estes**, com o arquivo ou a pasta de onde tirar.
- `add`, `edit` e `remove` só funcionam num terminal seu, não de dentro de uma sessão.
- A mudança vale para as sessões que começam depois dela. Numa equipe que está rodando, digite `/restart` na líder, ou rode
  `rein team refresh` para um membro.
- A lista é de um projeto na sua máquina. Nada num repositório consegue acrescentar a ela. Quando outro repositório ocupa o
  mesmo caminho, o rein recomeça e pergunta de novo.
- Um nome com espaços, como o de um hook, vai entre aspas.
- Com um hook ou um plugin seu, passam junto as variáveis do `env` das suas configurações, e qualquer comando da sessão pode
  lê-las. A lista diz os nomes.
- **Um membro no [opencode](opencode.md)** recebe os arquivos de contexto deste projeto e as instruções que você traz,
  então o provedor dele as lê. Não recebe nenhuma preferência sua nem servidor MCP do repositório.

## As suas proteções

Uma proteção é um hook seu que pode barrar ou mudar uma ação, ou um plugin com um hook assim. As suas proteções continuam
ligadas, e o início diz quais são.

- **Até você responder num projeto, as suas proteções ficam ligadas.** Depois, vale o que você escolheu. Uma proteção que
  você criar depois entra e é nomeada, até você tirá-la com `rein bring remove`.
- **Como cada uma é nomeada:** pelo script ou programa que ela roda, sem os argumentos, e por quando roda. Os hooks que
  rodam o mesmo comando dividem uma linha. **Escolher um por um** e o menu do `rein bring` listam cada um.
- **Quais hooks contam:** os de todo evento menos os que só observam, como `SessionStart` e `Notification`. Um plugin
  cujos hooks o rein não consegue ler também conta. Ele entra inteiro, com as skills, sem os servidores MCP dele. O
  início também nomeia os seus plugins em que o rein não achou proteção, que ficam de fora: olhe essa lista uma vez.
- **O que vem junto:** as variáveis do `env` das suas configurações, porque uma proteção pode ler alguma. Qualquer comando
  da sessão também consegue lê-las. Não as que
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

## Usar um conector ou o servidor de um plugin

**Os conectores da sua conta do claude.ai e os servidores MCP dentro de um plugin nunca entram numa sessão isolada** (os
servidores `claude-artifacts` e `ide` do próprio Claude Code não são esses; veja [O que o Claude Code acrescenta por conta própria](#o-que-o-claude-code-acrescenta-por-conta-própria)). Um
plugin que você traz continua com as skills, os agentes e os hooks dele. Quando uma sessão precisa de um desses serviços:

| Do que você precisa | O que fazer |
|---|---|
| Um conector do claude.ai, ou o servidor de um plugin | Acrescente o mesmo serviço como servidor MCP do projeto, no `.mcp.json`, quando ele tiver um. O rein [pergunta uma vez](#aprovar-os-servidores-mcp-do-repositório) |
| O mesmo, só para você | No projeto, acrescente o servidor ao seu Claude Code com `claude mcp add` e rode `rein bring add server <name>` |
| Tudo, uma vez | Inicie com `--with-my-setup` |

Escreva cada segredo do `.mcp.json` como `${NAME}` e defina essa variável no seu terminal.

## Iniciar com a sua própria configuração

```sh
rein --with-my-setup --developer               # uma sessão
rein team <name> --with-my-setup               # uma equipe
```

- `--with-my-setup` vale para aquele início. Numa equipe, dura enquanto ela roda: `resume`, `refresh` e `add` o seguem.
- **Isolado da sua configuração pessoal: não**, nas **Configurações do projeto** do menu, vale para todo início do projeto
  na sua máquina. Selecione a linha para mudar, só a partir do seu próprio terminal. Um arquivo de equipe não consegue
  desligar o isolamento.
- **A retomada de uma conversa avulsa continua como ela começou,** com `--last`, `--continue`, `--resume <id>` ou o menu. Uma
  conversa que começou isolada não pode ser retomada com `--with-my-setup`: comece uma nova.
- **Uma conversa que você escolhe na lista do próprio Claude Code** (`rein --resume` sem id) é retomada **com** a sua
  configuração, porque o rein não sabe qual você vai escolher. Ele avisa. Para retomá-la como começou, diga qual é:
  `rein --resume <id>`.
- O campo `"repoOnly"` num [arquivo de equipe](teams.md#o-arquivo-da-equipe) não faz mais nada. Com `false`, o rein avisa
  que ele não traz mais a sua configuração.
- **Onde o isolamento não cabe:** numa pasta cujo `.claude/` é a sua própria pasta do Claude Code, como a sua pasta pessoal,
  a sessão começa com a sua configuração e avisa.

### Equipes de antes do isolamento

Uma equipe que o rein 0.66.0 ou mais antigo iniciou com a sua configuração pessoal não tem resposta sobre isso no
registro. O primeiro `rein team resume` de uma equipe assim decide pela líder e por todos os membros juntos, e eles
continuam as suas conversas:

| Na retomada | O que acontece |
|---|---|
| Ninguém da equipe está de pé | A equipe inteira passa a ser isolada. O rein avisa e, num terminal, espera um Enter |
| Alguém dela está de pé | Nada muda. O rein nomeia os dois comandos que a isolam |
| Com `--with-my-setup` | A equipe fica com a sua configuração, e o rein registra |
| O projeto está em **Isolado da sua configuração pessoal: não** | A equipe fica com a sua configuração, e o rein registra |
| O `.claude/` da pasta é a sua própria pasta do Claude Code | A equipe fica com a sua configuração, e o rein diz por quê |

**Uma equipe que você iniciou com `--with-my-setup` no rein 0.66.0 também é convertida assim, uma vez.** Para devolver a sua
configuração a uma equipe convertida:

```sh
rein team stop <run>
rein team resume <run> --with-my-setup
```

O rein registra essa resposta e não converte a equipe de novo. `--with-my-setup` numa retomada funciona só num terminal seu,
não a partir de uma sessão. Uma equipe que já começou isolada não pode receber a sua configuração: comece uma nova.

- **O que as sessões leram da sua configuração antes continua nas conversas delas,** e vai ao modelo a cada pedido até o
  Claude Code compactá-las. Para não ter nada disso, comece uma equipe nova.
- As personas suas que os membros têm ficam com a equipe. Uma persona sua que a equipe só pode recrutar não entra sozinha:
  rode `rein team add <persona>` no seu terminal.
- Só `rein team resume`, e **Retomar uma equipe** no menu, decidem isso. `add`, `refresh`, `set`, `/restart` e a retomada
  automática deixam a equipe como está.

## O que passa das suas configurações

Passam porque uma sessão precisa deles, ou porque só servem para segurar:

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

## O que nada consegue impedir

- As políticas da sua empresa, com o `CLAUDE.md` e os plugins obrigatórios delas. Onde a empresa tem o próprio arquivo de
  servidores MCP, é ele que decide quais iniciam.
- Fatos que o Claude Code acrescenta sozinho, como o seu nome de usuário do git, o e-mail da conta e uma descrição do
  sistema.
- Uma mensagem de outra sessão sua do Claude.
- **O que você digita** para a sessão: `--mcp-config`, `--plugin-dir`, `--plugin-url`, `--add-dir`, `--settings`,
  `--agents` e `--chrome`. O início de uma sessão avulsa os lista.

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
rein --developer --bg --safe
```

Uma sessão avulsa iniciada com `--bg` é isolada como qualquer outra, com as suas proteções e a verificação das senhas do
`.env`. O Claude Code a mantém rodando sozinho; abra com a linha `claude attach <id>` que ele imprime.

- **As verificações de permissão ficam ligadas.** Inicie com `--safe` ou `--mode acceptEdits`. Uma persona pula as
  verificações por padrão, e o Claude Code só aceita o seu sim para isso nas suas próprias configurações, que uma sessão
  isolada não lê. O rein recusa o início e mostra os comandos para usar no lugar. No Windows nativo, essa recusa fica
  por conta do Claude Code. Quando uma sessão dessas pergunta algo, ela espera até você abri-la.
- **Os arquivos privados ficam depois do início.** O que o rein passa das suas configurações e dos servidores MCP do
  repositório fica em arquivos da pasta de estado do rein (`~/.local/state/rein/background/`), que só você lê e que podem
  ter chaves. O Claude Code os lê cada vez que inicia a sessão de novo. Um início posterior do rein os apaga quando a
  sessão não está mais no Claude Code, por exemplo depois de `claude rm <id>`. Enquanto o rein não rodar de novo, eles
  ficam.
- **Uma sessão nunca inicia sem eles.** Se um arquivo sumir, o Claude Code se recusa a iniciar a sessão de novo.
- **Retomar mantém o isolamento.** O rein encontra a sessão nova no Claude Code e a registra como isolada. Quando não
  consegue, ele diz.

Uma sessão que recebeu um arquivo desses, e não começou com `--bg`, não usa `--tmux` nem vai para o segundo plano com
`/bg`. No Windows nativo, isso vale para toda sessão isolada: inicie com `--bg`.

## O que ele não protege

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
- **O repositório.** As instruções, os hooks e as configurações dele valem por inteiro. O isolamento deixa a sua
  configuração fora de um projeto. Ele não torna seguro abrir um repositório em que você não confia.
- **Um link para outro arquivo seu.** Um `CLAUDE.md` do repositório que é um link para um arquivo de fora dele é lido. O
  rein só [recusa](#quando-o-rein-recusa) um link para a sua própria pasta do Claude Code ou do rein, e não vê um link dentro de um
  submódulo do git, nem um acrescentado depois do início.

Esta página foi testada no Linux, com o Claude Code 2.1.358. macOS, Windows nativo, políticas de empresa e provedor de
nuvem não foram testados.

## Quando o rein recusa

| A mensagem fala de | O que fazer |
|---|---|
| Uma regra ou um caminho das suas configurações que o rein não sabe o que quer dizer | Corrija no arquivo que o rein nomeia, ou inicie com `--with-my-setup` |
| Uma persona sua que a equipe do repositório nomeia, ou que uma sessão pede | Inicie uma equipe sua com ela, ou rode a linha de `rein team add` que o rein mostra. Ou copie o arquivo para `.rein/personas/<lang>/` |
| `--interactive` ou `--setting-sources` | Tire essa opção |
| Um link no projeto que leva para a sua própria pasta do Claude Code ou do rein, a partir de `.claude/`, `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md` ou `.mcp.json` | Tire o link, ou inicie uma sessão ou equipe nova com `--with-my-setup` |
| Mais arquivos do que o rein consegue conferir em busca desses links | Diminua a pasta, ou inicie uma sessão ou equipe nova com `--with-my-setup` |
| `--bg` ou `--background` sem as verificações de permissão | Inicie com `--safe` ou `--mode acceptEdits`, ou acrescente `--with-my-setup`. Veja [Em segundo plano](#em-segundo-plano) |
| `--tmux` | Tire a opção. Isso acontece quando o rein passa um servidor, ou um texto das suas configurações, num arquivo temporário que ele apaga quando a sessão termina |

Se você guarda as suas configurações como links para uma pasta de dotfiles, o que eles alcançam também conta como seu.

Dois outros casos não impedem o início:

- Uma regra `allow` que conta a partir de uma pasta cujo caminho tem `[`, `]`, `*` ou `?` (ou `\` no macOS e no Linux)
  fica de fora e é nomeada.
- Quando um `claudeMdExcludes` do repositório, ou do seu `--settings`, tem um padrão que começa com `!`, nenhum
  `CLAUDE.md` é lido. O início avisa.
