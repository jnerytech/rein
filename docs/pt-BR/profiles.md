# Perfis de gateway

[← rein](README.md) · [English](../en/profiles.md)

Avançado: você não precisa desta página para usar uma equipe.

**Nesta página**

- [Crie um perfil](#crie-um-perfil)
- [Onde um perfil fica](#onde-um-perfil-fica)
- [Os nomes que um perfil pode definir](#os-nomes-que-um-perfil-pode-definir)
- [Qual perfil uma sessão usa](#qual-perfil-uma-sessão-usa)
- [Use um gateway que fala a API da OpenAI](#use-um-gateway-que-fala-a-api-da-openai)
- [Confira se o gateway aceita os modelos](#confira-se-o-gateway-aceita-os-modelos)
- [Perfis numa equipe](#perfis-numa-equipe)
- [O que o rein faz para proteger a chave](#o-que-o-rein-faz-para-proteger-a-chave)
- [Use o menu](#use-o-menu)
- [Comandos](#comandos)

Um **perfil** é o endereço de um gateway de modelos (um servidor que a sua empresa mantém na frente dos modelos), a chave dele e os nomes que o gateway dá a cada modelo. Você o escreve num arquivo de texto com nomes `REIN_`. Uma sessão iniciada com o perfil manda o trabalho para esse gateway, e não para o seu login do claude.ai.

Use perfis quando você trabalha com um gateway da empresa, ou com mais de um. Para um só gateway definido na sua pasta do Claude Code, veja [Contas e gateways](accounts.md#uma-sessão-avulsa).

## Crie um perfil

Você pode digitar o perfil num terminal, escrever o arquivo você mesmo ou copiar um arquivo que recebeu.

**Com perguntas.** Num terminal, rode:

```sh
rein profile add
```

O rein pergunta o nome, o endereço do gateway, os nomes dos modelos, o modelo padrão, como a chave chega ao Claude Code e onde salvar. A chave vem por último, num campo que não mostra nada enquanto você digita. No fim ele imprime o comando equivalente, sem a chave, e oferece testar os modelos.

**À mão.** Acrescente as linhas a `~/.config/rein/profiles.env`, que só você deve poder ler (`chmod 600`; [no Windows nativo](#no-windows-nativo) quem protege é a pasta). A chave fica no arquivo e em nenhum outro lugar:

```sh
REIN_EMPRESA_A_GATEWAY_URL=https://gateway.example.com
REIN_EMPRESA_A_GATEWAY_KEY=sk-FAKE-do-not-use
REIN_EMPRESA_A_MODEL_SONNET=sonnet-of-the-gateway
REIN_EMPRESA_A_MODEL_DEFAULT=sonnet
```

**De um arquivo que você recebeu.** `rein profile import` copia os perfis de um `.env`, ou de um `settings.json` do Claude Code, para o seu arquivo de usuário. Ele mostra o endereço de cada perfil e pergunta antes de copiar. Para um `.env`, depois oferece limpar a origem: apaga
o arquivo quando tudo foi copiado; senão, tira só os perfis copiados e diz o que fica:

```sh
rein profile import ./gateway.env --as empresa-a
```

Depois use o perfil:

```sh
rein --developer --profile empresa-a
```

A primeira mensagem da sessão nomeia o perfil e o host do gateway, e diz que o seu login do claude.ai não é usado.

## Onde um perfil fica

O rein lê três arquivos. Para um nome de perfil, o último arquivo que define o `REIN_..._GATEWAY_URL` dele dá o perfil inteiro, a chave também. Uma linha de mesmo nome num arquivo anterior é ignorada, e o rein avisa. Um perfil nunca pega a chave de outro arquivo.

| Arquivo | Para quem | Lido quando |
| --- | --- | --- |
| `~/.config/rein/profiles.env` | Você, em todo projeto | Sempre. É o lugar padrão de `rein profile add` e `import`, com modo 600 (não no Windows nativo) |
| `.env` na raiz do repositório | Este projeto | Você roda o `rein` nesse repositório |
| `.env.local` na raiz do repositório | Você, neste projeto | Igual, e vale mais que o `.env` |

O rein não lê outra pasta nem outro nome `.env.*`. A raiz é a pasta de cima da árvore de trabalho do git, ou a pasta atual fora do git. Nomes que não estão na tabela seguinte nunca são lidos de um arquivo, então o `.env` da sua aplicação fica em paz.

Ponha o perfil no seu arquivo de usuário quando puder. Uma chave que é de um só projeto vai no `.env.local` dele, que o git deve ignorar.

## Os nomes que um perfil pode definir

O perfil chamado `empresa-a` usa nomes que começam com `REIN_EMPRESA_A_`. Linhas sem nome no meio (`REIN_GATEWAY_URL`) formam o perfil `env`. Um nome tem letras minúsculas, dígitos e hífens, e no nome da variável vai em maiúsculas, com sublinhados. `env`, `default`, `gateway`, `model`, `tool`, `config` e `profile` já estão em uso.

| Nome | Significado |
| --- | --- |
| `REIN_GATEWAY_URL` | O endereço do gateway. `https`, ou `http` só para `localhost`, `127.0.0.1` e `::1`. Sem usuário, senha, query nem fragmento |
| `REIN_GATEWAY_KEY` | A chave. Caracteres imprimíveis, sem espaço |
| `REIN_MODEL_OPUS`, `_SONNET`, `_HAIKU`, `_FABLE` | O nome que o gateway dá a cada família de modelo. Vazio ou ausente: o gateway não a oferece |
| `REIN_MODEL_DEFAULT` | A família do modelo padrão: `opus`, `sonnet`, `haiku` ou `fable`, uma que tenha nome |
| `REIN_TOOL_SEARCH` | `on` ou `off`. Ausente: a escolha do Claude Code |
| `REIN_KEY_MODE` | `helper` (o padrão) ou `token`: como a chave chega ao Claude Code, veja [abaixo](#o-que-o-rein-faz-para-proteger-a-chave). Não vale com `openai`: o rein o recusa |
| `REIN_GATEWAY_API` | `anthropic` (o padrão) ou `openai`: a API que o gateway fala, veja [abaixo](#use-um-gateway-que-fala-a-api-da-openai) |
| `REIN_THINKING` | `on` ou `off`, só com `openai`: pede ao modelo que raciocine antes, ou que não raciocine. Sem a linha, o rein não diz nada sobre isso e o servidor decide. O raciocínio deixa as respostas mais lentas |
| `REIN_CONFIG_DIR` | A pasta do Claude Code do perfil, para uma sessão avulsa. Lido só do seu arquivo de usuário. O seu `~/.claude/CLAUDE.md` não é lido ali: veja [como mantê-lo](accounts.md#a-conta-de-uma-equipe) |
| `REIN_PROFILE` | O perfil que os arquivos escolhem por padrão. Sem ele, `env` quando os arquivos têm `REIN_GATEWAY_URL` |

O `REIN_GATEWAY_URL` ou o `REIN_GATEWAY_KEY` do próprio terminal não é uma fonte: o rein o ignora e avisa. Um valor ruim faz parar a sessão que usa aquele perfil, e a mensagem nomeia o arquivo e a linha, nunca o valor. Um perfil que nenhuma sessão usa pode estar quebrado: o `rein profile list` só mostra o problema dele.

## Qual perfil uma sessão usa

O rein pega o primeiro destes que responde. Vale para uma sessão avulsa, para os guiados `rein context new`, `rein persona new` e `rein persona copy`, e para a líder e os membros de uma equipe.

1. `--profile <nome>` no comando.
2. O perfil do projeto, salvo com `rein profile use <nome>`.
3. `REIN_PROFILE` no `.env.local`, depois no `.env`.
4. `REIN_PROFILE` no seu arquivo de usuário.
5. O perfil `env`, quando um arquivo tem `REIN_GATEWAY_URL` sem nome.
6. Nenhum: a sessão roda como antes, na sua própria conta.

Um nome que nenhum arquivo define faz parar a sessão, e a mensagem lista os nomes que existem. `--no-env` pula os três arquivos num comando; ele não pode ser usado junto com `--profile`.

Um perfil com gateway substitui o seu login do claude.ai naquela sessão. Se o seu próprio `settings.json` já manda as sessões para outro gateway, o rein para e nomeia os dois. Ele não escolhe entre dois gateways: tire um, ou comece com `--no-env`.

## Use um gateway que fala a API da OpenAI

O Claude Code fala com um gateway na API da Anthropic (`/v1/messages`). Alguns gateways, como NVIDIA NIM e vLLM, falam só a API da OpenAI (`/chat/completions`), e o Claude Code não os usa direto. Defina `REIN_<NOME>_GATEWAY_API=openai` no perfil e o rein traduz entre as duas, na sua própria máquina. Gateways que já falam a API da Anthropic ficam como estão (`anthropic`, o padrão). O tradutor foi testado contra um gateway real (NVIDIA NIM, um modelo) em tarefas curtas. Ainda não testado contra um gateway real: uma sessão inteira com `REIN_<NOME>_THINKING=on`; uma pausa ou um raciocínio de mais de 6 minutos; uma tarefa longa com muitas ferramentas; imagens.

Um perfil `nim` no seu arquivo de usuário:

```sh
REIN_NIM_GATEWAY_URL=https://gateway.example.com/v1
REIN_NIM_GATEWAY_KEY=sk-FAKE-do-not-use
REIN_NIM_GATEWAY_API=openai
REIN_NIM_MODEL_SONNET=vendor/model-x
```

Depois confira e use:

```sh
rein profile test nim
rein --profile nim
```

O endereço é a base do gateway, a que tem `/chat/completions` embaixo (muitas vezes termina em `/v1`). Os nomes de modelo são os do próprio gateway, enviados como estão. `rein profile add` e `edit` perguntam "Qual API o gateway fala?" e, para `openai`, "Pedir ao modelo que raciocine?"; as opções são `--api openai` e `--thinking on|off`. A primeira resposta da segunda pergunta, "como o servidor decidir", não grava linha nenhuma. O rein pede pelo campo `chat_template_kwargs`: um gateway que o recusa pelo nome, com `off`, recebe o pedido de novo sem ele, e o rein avisa uma vez, quando a sessão termina ou no `rein profile test`. Um gateway que recusa um pedido porque falta o raciocínio anterior do modelo o recebe mais uma vez com o raciocínio, e daí em diante para esse modelo; nunca enquanto o `off` está sendo enviado.

**O que é o tradutor.** Um servidor pequeno dentro do processo `rein` da sessão. Ele escuta só em `127.0.0.1`, numa porta que o sistema escolhe, e termina quando o `rein` termina. O `claude` fala com ele, e ele fala com o gateway. Não deixa serviço, porta fixa nem arquivo para trás.

**O que acontece com a chave.** A chave de verdade é lida uma vez do arquivo e fica na memória do `rein`. O `claude` e os comandos que o agente roda nunca a recebem: eles recebem uma chave local, sorteada para aquela sessão, que vale só nesta máquina e só enquanto a sessão dura, e só para pedir respostas ao gateway pelo tradutor. As regras da [chave](#o-que-o-rein-faz-para-proteger-a-chave) sobre o arquivo (um arquivo comum, sem link, não rastreado pelo git) valem como antes, e um agente que decide ler o arquivo do perfil ainda consegue lê-lo. O tradutor envia só ao endereço do perfil, com a chave e sem nada dos cabeçalhos do pedido, e nunca segue um redirecionamento. O rein se recusa a iniciar o tradutor se `NODE_TLS_REJECT_UNAUTHORIZED=0` estiver definido: a checagem do certificado fica ligada.

**Sem proxy para o gateway.** O caminho da sua máquina até o gateway nunca passa por um proxy de rede (`HTTPS_PROXY`, `HTTP_PROXY`, nem com `NODE_USE_ENV_PROXY=1`), então a chave de verdade nunca vai a um proxy. Um gateway que só se alcança por proxy não funciona nesse modo: o teste diz "esgotou o tempo". O rein põe `127.0.0.1` no `NO_PROXY` da sessão, e assim o `claude` alcança o tradutor mesmo com um proxy seu.

**Numa equipe.** Cada processo, o da líder e o de cada membro, sobe o seu próprio tradutor, na sua porta e com a sua chave local. Do tradutor, o registro da equipe guarda só que o perfil é `openai` (para o hub mostrar um traço no custo dele), além do endereço do gateway, como para qualquer perfil, e nenhuma porta nem chave; `resume`, `add` e `refresh` não pedem passo novo, e uma equipe pode misturar perfis `openai` e `anthropic`. Cada processo com tradutor costuma usar de 1 a 4 MB a mais; depois de respostas muito grandes o uso sobe para cerca de 20 a 26 MB e se estabiliza, sem vazamento, então sete processos ocupam cerca de 180 MB no máximo.

**O que não funciona.**

- Imagens não passam: o modelo recebe o texto `[an image was omitted]`, então uma imagem lida com `Read` não é vista.
- O [modo `auto`](usage.md#modos-de-permissão) não funciona: a checagem de segurança do modo é feita pelo servidor da Anthropic. O rein não inicia nele e diz o porquê.
- Não há `count_tokens` (o Claude Code estima) nem cache de prompt.
- A qualidade do modelo decide. Um modelo que chama ferramentas mal faz o Claude Code trabalhar mal, e o `rein profile test` só diz o que viu.
- O rein não conhece a janela de contexto do modelo, e o Claude Code supõe 1M para um nome que não reconhece. Se a janela for menor que o padrão de 400K do rein, defina [`REIN_AUTOCOMPACT`](usage.md#janela-de-contexto-compactação-em-400k) com ela (100K ou mais).
- O hub não sabe quanto esses modelos custam: mostra `—` no custo de uma sessão com perfil `openai` e a deixa fora dos totais, veja [o hub](hub.md).

## Confira se o gateway aceita os modelos

Um gateway responde com erro a um modelo que ele não lista, e o Claude Code mostra isso no meio da sessão. Confira antes:

```sh
rein profile test empresa-a
```

O rein manda um pedido mínimo para cada nome de modelo do perfil, ao endereço do próprio perfil, com a chave lida dentro do rein. Ele não manda nada a outro endereço e nunca segue um redirecionamento. Diz em palavras simples se a chave foi recusada, o modelo foi recusado, o acesso foi negado, o gateway redirecionou ou a espera acabou. Nunca imprime o corpo da resposta.

O teste nunca usa um proxy de rede, então um gateway alcançável só por um proxy responde "esgotou o tempo". Com um perfil `anthropic`, o `claude` ainda o alcança numa sessão pelo seu proxy. Com um perfil `openai` não alcança, veja [acima](#use-um-gateway-que-fala-a-api-da-openai).

Para um perfil `openai`, o teste passa pelo tradutor, então confere a tradução e o gateway juntos. Depois do pedido mínimo para cada nome de modelo, ele manda um pedido em fluxo e um pedido em fluxo com uma ferramenta, os dois no modelo padrão, e diz se o modelo chamou a ferramenta. Além das respostas acima, ele pode dizer:

- "o endereço não parece ser de um gateway OpenAI";
- "o gateway respondeu algo que não é uma resposta de chat-completions";
- "o endereço ou o nome do modelo `<nome>` está errado", para um `404`: o gateway responde igual nos dois casos, então confira também o nome do modelo;
- "este modelo parece não chamar ferramentas: o Claude Code vai fazer pouco";
- "não deu para saber se este modelo chama ferramentas", quando a resposta chega ao limite de 2048 tokens do teste antes de uma chamada, como pode acontecer com um modelo que raciocina muito.

Se o gateway recusa um modelo, compare o `REIN_MODEL_<FAMÍLIA>` com a lista do próprio gateway.

## Perfis numa equipe

A equipe tem um perfil padrão e cada membro pode ter o seu. O rein calcula os perfis uma vez, quando a equipe começa, no seu checkout principal. Os membros nunca leem um `.env` da worktree deles.

```sh
rein team --members developer,reviewer --profile empresa-a --profiles reviewer=empresa-b
rein team add developer --profile empresa-b
```

- **Uma equipe sem perfil** usa a conta da [pasta do Claude Code dela](accounts.md#a-conta-de-uma-equipe). Um gateway definido no `settings.json` dessa pasta exige um `apiKeyHelper` ali, que dá a chave: então nem um login no claude.ai nem um provedor de nuvem ligado ali conta.
- **O perfil da equipe** vem da ordem acima (`--profile`, o salvo, os arquivos).
- **O perfil de um membro** é o primeiro de: `rein team add <persona> --profile <nome>`; `--profiles <persona|membro>=<nome>,...` no começo (o nome de um membro vale mais que o de uma persona); o perfil da equipe.
- **Um membro nunca muda de perfil.** Para mudar, remova o membro e adicione outro. Assim o código de cada sessão vai para uma conta só.
- **A pasta do Claude Code é uma só para a equipe.** Os membros falam entre si por nome, e isso só funciona dentro de uma pasta, então um perfil com `REIN_CONFIG_DIR` é recusado numa equipe.
- **O arquivo da equipe não guarda nome de perfil.** O `.rein/teams/*.json` vai para o git, e um clone poderia escolher qual das suas contas um papel usa. O rein ignora um perfil ali e avisa. Suas escolhas ficam no `project.json` privado do projeto.
- **Uma equipe retomada mantém as contas.** Em `resume`, `refresh` e `add`, o rein lê os arquivos de novo e compara o nome e o endereço de cada perfil. Se o endereço mudou, ele para, e num terminal pergunta uma vez se é o mesmo gateway num endereço novo, mostrando o endereço inteiro e dizendo que a chave vai para lá. Se o perfil ou a chave sumiu, ele para e nomeia o arquivo. Uma equipe que começou sem perfil nunca pega o que os arquivos têm agora.
- **Um perfil `openai` funciona numa equipe.** Cada processo sobe o seu próprio tradutor, veja [acima](#use-um-gateway-que-fala-a-api-da-openai).
- **As ideias de nome seguem o perfil.** O menu pede nomes de equipe ao Claude (haiku). Com um perfil, o pedido vai para o gateway e a chave dele, nunca para a sua conta, e só quando o perfil nomeia um modelo. Se o gateway recusar, ou a pergunta de primeiro uso do perfil ainda estiver por vir, o rein oferece as ideias dele.
- **Veja quem usa o quê.** `rein team status` e `rein team list` mostram o perfil da equipe com o host, e o [hub](hub.md) mostra uma coluna de conta com o perfil de cada sessão; a sessão sem perfil mostra o login dela (`gateway <host>`, `Anthropic API key`), e a sessão avulsa mostra ao lado do modelo. Um login no claude.ai não é nomeado, e a coluna fica de fora enquanto todas as sessões estão nele.

## O que o rein faz para proteger a chave

A chave fica no arquivo que você escolheu e em nenhum outro lugar. Isto é o que o rein faz, e o que ele não consegue fazer.

**Antes de ler um arquivo**

- Um `.env` ou `.env.local` que o git versiona é recusado quando define um nome de perfil, porque a chave iria para todos que clonarem. O rein manda você rodar `git rm --cached .env` e pôr o perfil no `.env.local` ou no seu arquivo de usuário. Se ele não consegue saber (sem `git`, um repositório de outro dono), recusa também. Fora de um repositório git não há essa checagem, só um aviso de que nada ignora o arquivo, então guarde a chave no seu arquivo de usuário.
- Um arquivo que o git não ignora recebe um aviso com a linha segura, o `.git/info/exclude`, que fica só na sua máquina. Um arquivo que outros podem ler recebe um aviso com `chmod 600`, e um que outros podem escrever é recusado ([não no Windows nativo](#no-windows-nativo)).
- Um arquivo tem de ser comum, não um link, ser seu e ter no máximo 64 KB.
- Na primeira vez que o arquivo de um projeto define ou escolhe um perfil, o rein pergunta, com "não" marcado: "`.env.local` manda o código deste projeto para <endereço>, e não para o seu login do claude.ai. Esse servidor vê o código e decide os comandos que o agente roda. Continuar?" Um perfil novo, um endereço novo ou uma porta nova perguntam de novo. Sem terminal e sem esse "sim", o rein para. Um perfil do seu arquivo de usuário escolhido por você não pergunta nada.

**Como a chave chega ao Claude Code.** `REIN_KEY_MODE` tem dois valores.

- **`helper` (o padrão).** O rein dá ao Claude Code um comando pequeno que lê a chave dos arquivos a cada chamada. A chave não está em nenhum argumento nem em variável de ambiente. O comando deixa de dar a chave se o arquivo sumiu, passou a ser versionado pelo git, virou um link, ou aponta para outro endereço que não o da sessão ao começar.
- **`token`.** O rein põe a chave no ambiente do Claude Code. Use só se o seu gateway recusa os dois cabeçalhos que o `helper` manda. A chave então aparece para todo comando, hook e servidor de ferramentas que o Claude Code inicia, é lida uma vez no começo, e as conferências acima não se repetem. O rein não inicia a sessão se o seu `settings.json` ou o do projeto já define `ANTHROPIC_AUTH_TOKEN`, porque esse valeria mais que o do perfil. Antes, peça ao administrador do gateway que aceite os dois cabeçalhos.

**Onde a chave nunca vai:** um argumento, um log, o `--print-cmd` (ele mostra "key: set, read from <arquivo>"), uma mensagem de erro, o registro da execução, o hub, um prompt, ou o ambiente ou a linha de comando da sessão tmux de uma equipe (no modo `token` só o processo do próprio Claude Code a tem, veja acima).

**O que o agente ainda alcança.** O rein acrescenta regras que impedem o Claude de ler os arquivos que guardam uma chave, e de editar os arquivos de perfil e o registro privado do projeto. Elas barram o acidente: `cat`, `grep`, `Read`. Não barram um agente que decidiu: `sh -c "cat arquivo"`, um glob, `node -e` e mais alguns caminhos passam. Um agente também pode rodar `rein profile edit` com opções e mudar nomes de modelo, o modelo padrão, `--tool-search` e `--key-mode` (que leva a chave de `helper` para `token`), ou escolher outro perfil que já existe com `rein profile use`. Nenhum desses manda a chave a um endereço novo. No modo `helper`, um agente que roda o comando pega a chave, como pegaria com `cat`. No modo `token` a chave também está no ambiente. Use uma chave com limite, que a empresa possa revogar.

Os comandos que escrevem a chave (`add`, `key`, `import`) a recebem só num campo oculto, num terminal. Não há opção, variável nem entrada padrão para ela. Sem terminal, `add`, `key` e `import` não escrevem nada, e o `edit` muda só o que as opções dele nomeiam; um endereço novo é recusado ali, e num terminal o rein pergunta para onde a chave vai.

### No Windows nativo

O Windows não tem os modos de arquivo do Unix, então o rein não os confere lá, e nunca pede `chmod`. Quem protege um arquivo é a pasta onde ele está: a sua pasta de usuário (`C:\Users\<você>`) é sua, e os administradores da máquina podem lê-la. O rein não lê a lista de acesso do Windows, então fora da sua pasta de usuário ele não tem como saber quem pode ler ou alterar um arquivo.

- **Um `profiles.env` fora da sua pasta de usuário é recusado**, para ler e para escrever (por exemplo com o `XDG_CONFIG_HOME` em outro disco): ele diz para onde a sua chave vai.
- **Um `.env` ou `.env.local` fora da sua pasta de usuário funciona, com um aviso**, quando define um nome de perfil. Deixe a chave no seu `profiles.env`. O `rein profile import` avisa do mesmo modo sobre a origem.
- **Um link é recusado**, como nos outros sistemas.
- **Uma mudança num perfil troca o arquivo**, então permissões que você pôs à mão nesse arquivo se perdem e valem as da pasta.
- **O comando do helper da chave roda no `cmd.exe`.** Uma palavra com aspas, `%`, `!`, `&`, `|`, `<`, `>`, `^`, um caractere de controle ou uma barra invertida no fim não pode ser escrita ali com segurança: o rein para e diz o caminho ou a configuração. Isso vale também para o seu próprio `apiKeyHelper`, com o caminho do seu `settings.json` e o endereço que está nele.

Os outros arquivos que o rein escreve (prompts, configurações, cota) também são protegidos pela pasta. O padrão fica dentro da sua pasta de usuário; se o `XDG_STATE_HOME` aponta para fora dela, o rein não acrescenta proteção nenhuma.

### Sessões em segundo plano

| Perfil | `--bg`, `--background`, `--tmux`, `/bg` |
|---|---|
| modo `helper` | Funciona |
| modo `token` | Não disponível |
| gateway `openai` | Não disponível |

No modo `helper`, uma sessão em segundo plano lê a chave dos seus arquivos a cada chamada, como qualquer outra. A
exceção é uma sessão iniciada com `--settings <arquivo>`, com ou sem perfil, veja [Contas e gateways](accounts.md#uma-sessão-avulsa).

No modo `token` a chave está só no ambiente da sessão. O serviço de segundo plano do Claude Code e um servidor tmux que já está rodando têm ambientes próprios. A sessão destacada não recebe a chave. Um token de outro gateway que esse servidor tmux guarde iria para o gateway do perfil. Um serviço de segundo plano que a sessão inicie fica com a chave e a empresta a sessões posteriores. Com um gateway `openai`, o tradutor do rein para quando o rein termina, então uma sessão destacada fica sem gateway.

Por isso o rein recusa `--bg`, `--background` e `--tmux` com um perfil assim. Ele também desliga a visão de agentes do Claude Code nessas sessões, avulsas ou de equipe: `claude agents`, `/bg` e um `claude --bg` que o agente rode. Isso evita acidentes. Não impede um agente que remova de propósito a variável que desliga a visão de agentes, nem um que rode `claude --tmux` por conta própria, que a variável não cobre. Um perfil no modo `helper` evita os dois: ele tem segundo plano, e a chave dele não está no ambiente.

**Se você já usou uma dessas.** Versões anteriores do rein deixavam essas sessões irem para o segundo plano. Para um perfil `token`:

1. Termine as suas sessões em segundo plano e pare o serviço de segundo plano do Claude Code: `claude daemon stop --any`, que encerra as que ainda estiverem rodando. Se o perfil define `REIN_CONFIG_DIR`, rode com `CLAUDE_CONFIG_DIR` apontando para essa pasta.
2. Feche as sessões tmux que você abriu com `--tmux`.
3. Troque as chaves que podem ter ido para o lugar errado. A chave do perfil, se um serviço de segundo plano foi iniciado por uma sessão dele (`--bg`, `/bg`, visão de agentes, ou `claude --bg` rodado pelo agente): troque mesmo que você esteja logado no claude.ai. O próprio serviço pode tê-la enviado à Anthropic ao iniciar, e sessões posteriores sem gateway também. O token do outro gateway, se você usou `--tmux` dentro de um servidor tmux que tinha um: ele pode ter ido ao gateway do perfil.

## Use o menu

Você pode fazer tudo isso sem decorar um comando. Toda tela que escreve ou inicia algo mostra a linha "O mesmo na linha de comando: ...", e assim você aprende o comando no caminho. Esc volta um passo, e nada é escrito antes de você confirmar a última pergunta sobre salvar ou copiar.

- **Perfis.** Escolha "Perfis" no menu do `rein`. Enquanto não há um arquivo de perfis, ele é o último item de "Configurações do projeto"; fora de um projeto, crie o primeiro com `rein profile add`. A lista mostra o nome, o endereço e o arquivo de cada perfil, o motivo quando um tem problema, por que um arquivo é recusado, não pode ser lido ou tem uma linha quebrada, e "usado neste projeto" no que este projeto usa. "Perfil novo" faz as mesmas perguntas do `rein profile add`, com a chave num campo oculto, e "Importar de um .env" pergunta qual arquivo e quais perfis, mostra cada endereço e pergunta antes de copiar. Escolha um perfil para editar, usar neste projeto, testar os modelos agora ou remover.
- **Uma sessão avulsa ou guiada.** Antes de uma sessão de persona e antes das guiadas (Instruções do projeto, Persona nova), um passo "Qual perfil para esta sessão?" começa no perfil que a ordem acima dá. "Sem perfil: a minha própria conta" usa a sua conta. O passo é pulado quando você não tem perfil, quando passou `--profile` e quando retoma uma sessão salva.
- **Uma equipe.** Iniciar uma equipe pergunta "Perfil padrão da equipe" e, com dois ou mais perfis, "Perfis dos membros": uma linha por membro, começando em "igual ao da equipe". Os dois passos ficam na revisão, em "Mudar os perfis". O `rein team add` pergunta "Perfil do membro novo" só quando a equipe tem um perfil e você tem dois ou mais.

## Comandos

| Comando | O que faz |
| --- | --- |
| `rein profile list` | Perfis, o endereço, onde estão e a API. Um perfil com problema mostra o motivo, e também um arquivo que o rein recusa, não consegue ler ou que tem uma linha quebrada |
| `rein profile add [nome]` | Perfil novo. As opções respondem à pergunta delas: `--url`, `--opus`, `--sonnet`, `--haiku`, `--fable`, `--default <família>`, `--tool-search on\|off`, `--key-mode helper\|token`, `--api anthropic\|openai`, `--thinking on\|off`, `--in user\|project`. Precisa de terminal |
| `rein profile edit <nome>` | Muda o que as opções nomeiam, as mesmas do `add` (também `--api` e `--thinking`). Sem nenhuma, num terminal, pergunta |
| `rein profile key <nome>` | Troca a chave, num campo oculto |
| `rein profile remove <nome>` | Remove as linhas do perfil, depois de perguntar. O resto do arquivo fica. Se projetos ou equipes usam o perfil, ele diz antes quais: eles não começam até terem outro |
| `rein profile use <nome>` | As sessões deste projeto usam o perfil. É recusado dentro de uma sessão |
| `rein profile use --none` | Este projeto não tem mais perfil salvo. Ele diz para qual conta as sessões voltam, e é recusado dentro de uma sessão |
| `rein profile import <arquivo>` | Copia perfis para o seu arquivo de usuário. `--name` escolhe um, `--as` o renomeia, `--overwrite` troca um que já existe, no mesmo endereço. Precisa de terminal |
| `rein profile test <nome>` | Um pedido mínimo por nome de modelo, para saber se o gateway o aceita. Com `openai`, também um pedido em fluxo e um com ferramenta, pelo tradutor |

`add`, `edit` e `import` escrevem só as linhas do perfil que mudam, num arquivo com modo 600 ([não no Windows nativo](#no-windows-nativo)), e mantêm as suas outras linhas e comentários. Se o git não ignora o `.env.local` do projeto, o `add` oferece pô-lo no `.git/info/exclude`.

O `import` copia `REIN_<NOME>_GATEWAY_API` e `REIN_<NOME>_THINKING` com o resto de um `.env`, com as mesmas checagens do `add`; um `settings.json` não tem esses campos, então defina-os com `edit`. O `import` só pega as linhas sem nome de um arquivo, e um `settings.json`, com `--as <nome>`. Ele nunca copia o `REIN_PROFILE`: use `rein profile use`. De um `settings.json` ele lê o endereço, a chave e os nomes dos modelos, e mais nada, então um helper ou um hook desse arquivo nunca roda. Se já existe um perfil com esse nome, o rein mostra o endereço antigo e o novo e pergunta antes de trocar. O `--overwrite` pula a pergunta só quando o endereço é o mesmo; um endereço novo sempre pergunta, porque a chave e o código de todos os projetos vão para lá.
