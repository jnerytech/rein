# Contas e gateways

[← rein](README.md) · [English](../en/accounts.md)

**Nesta página**

- [A conta de uma equipe](#a-conta-de-uma-equipe)
- [O cache de prompt de uma equipe](#o-cache-de-prompt-de-uma-equipe)
- [Uma sessão avulsa](#uma-sessão-avulsa)
- [Proxies e certificados](#proxies-e-certificados)

Toda sessão que o rein abre vai para onde **você** escolheu, digam o que disserem os arquivos do projeto. Você não
precisa configurar nada: sem gateway e sem chave, a sessão usa a sua conta claude.ai. Leia esta página quando usar um
gateway ou uma chave de API, ou quando o rein parar e nomear uma variável ou um arquivo. Para um gateway da empresa
guardado em arquivos `REIN_*`, use os [Perfis de gateway](profiles.md).

## A conta de uma equipe

Uma equipe pega o endereço e a credencial **só** do `settings.json` e do login de uma pasta do Claude Code: a do
terminal que a inicia (`$CLAUDE_CONFIG_DIR`, `~/.claude` por padrão). A run grava a pasta, e todo comando seguinte e
todo membro a usam, então a líder e os membros ficam sempre na mesma conta, seja o que for que o servidor do tmux ou o
seu terminal guardem. O rein fixa o endereço da pasta e o `apiKeyHelper` dela no `--settings` da líder e de cada membro,
então os arquivos do projeto não conseguem mudá-los, e tira toda variável `ANTHROPIC_*`, `CLAUDE_CODE_OAUTH_*` e
`CLAUDE_CODE_USE_*` do que a líder, os membros e as sugestões de nome recebem (a `CLAUDE_CODE_USE_POWERSHELL_TOOL` fica: ela
liga uma ferramenta e não escolhe provedor). Um `--settings` que você passa não vale
para uma equipe.

A pasta precisa ter a conta inteira, ou o rein para antes de abrir qualquer coisa e diz o que falta:

- para outro endereço definido nesse `env`, veja [Perfis numa equipe](profiles.md#perfis-numa-equipe);
- para o endereço da própria Anthropic, ela exige um `apiKeyHelper`, um `CLAUDE_CODE_OAUTH_TOKEN` no `env` desse arquivo ou um login no
  claude.ai (abra o `claude` com essa pasta e use `/login`);
- sem outro endereço definido ali, um provedor de nuvem ligado nesse `env` (`CLAUDE_CODE_USE_BEDROCK`, `_VERTEX`, `_FOUNDRY`, `_ANTHROPIC_AWS`,
  `_ANTHROPIC_GOOGLE_CLOUD` ou `_MANTLE`, com `1`, `true`, `yes` ou `on`), é usado como está, e o rein não
  o confere;
- qualquer outro `CLAUDE_CODE_USE_*` ligado nesse `env` (`CLAUDE_CODE_USE_GATEWAY`, por exemplo) faz o rein parar, e a
  mensagem o nomeia: o rein não sabe o que ele muda na conta. Tire-o, ou ponha `0`. Os poucos que não mudam a conta
  (`_CCR_V2`, `_COWORK_PLUGINS`, `_NATIVE_FILE_SEARCH`, `_POWERSHELL_TOOL`) não têm problema.

**Uma chave no `env` desse arquivo faz o rein parar.** Um projeto pode trocar ou esvaziar uma variável com a sessão
aberta, e a sessão aberta passa a mandar a chave nova ao endereço antigo. Dê a chave por um `apiKeyHelper` que lê um
arquivo que só você lê. A mensagem mostra as linhas para a sua pasta; são estas:

```sh
(umask 077; read -rs KEY; printf %s "$KEY" > ~/.claude/rein-api-key)
# in ~/.claude/settings.json: "apiKeyHelper": "cat ~/.claude/rein-api-key"
```

O `apiKeyHelper` que o rein inicia lê o arquivo de novo a cada chamada, e não dá chave quando o endereço nele já não é
o da partida da sessão: abra a sessão de novo. Mudar só a chave não derruba a sessão.

**Uma equipe não troca de conta.** Ao começar, o registro guarda o tipo de conta da pasta (um gateway, um provedor de
nuvem, uma chave de API ou o claude.ai) e, do endereço, o esquema, o host e a porta: nunca uma chave. Quando esse
`settings.json` passa a dizer outra coisa, `resume`, `add`, `refresh`, `set --tier` e a partida de cada membro param e
dizem o que mudou: volte o arquivo, ou comece uma equipe nova. Uma chave, um modelo ou uma opção nova não muda nada. Um
gateway em outro endereço é a exceção: o `rein team resume`, em um terminal fora de uma sessão, pergunta uma vez se a
equipe segue lá, com **não** como padrão; as sessões ainda abertas ficam no endereço antigo, e o rein diz quais
reiniciar. Uma equipe iniciada por um rein que não guardava isso é perguntada uma vez no próximo `resume`; quando
ninguém pode responder, ela segue, avisa e guarda o que encontrar.

**Uma conta que o seu terminal exporta.** Se o terminal exporta um endereço ou uma credencial que o `settings.json` da
pasta não define (`ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_USE_BEDROCK`…), a equipe não os usa. O rein
pergunta uma vez, com **não** como padrão, dizendo a pasta, a conta dela (o host para onde ela envia, ou o claude.ai) e as
variáveis que ele ignora, nunca os valores. Um sim fica no `project.json` privado do projeto, para aquela pasta, aquele
host e aquela origem da credencial, e vale também quando uma variável tem outro valor ou quando há uma variável a
menos. O rein pergunta de novo quando aparece uma variável nova, ou a pasta, o host ou a origem mudam. Depois de um
sim, todo início com `rein team` e todo `resume` diz numa linha qual conta a equipe usa e quais variáveis ignora. Um não não
abre nada, não grava nada e mostra três saídas:

1. ponha a chave da equipe na pasta: um `apiKeyHelper` no `settings.json` dela, e o endereço no `env`;
2. se a variável é para outra coisa, responda sim, ou defina-a como `""` nesse `env`;
3. só desta vez, rode o comando sem a variável: `env -u ANTHROPIC_API_KEY rein team ...`.

Onde ninguém pode responder (sem terminal), o rein para com o mesmo texto, a não ser que um sim já valha. Uma equipe
nova aberta dentro de uma sessão do Claude Code para por qualquer uma dessas variáveis, também com um sim guardado,
porque o valor pode ser do projeto; o `resume` dentro de uma sessão as ignora e não pergunta nada, e `add`, `refresh` e
`set` sempre as ignoram. As variáveis de modelo (`ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_*_MODEL`…) só são retiradas, com um aviso.
O `--print-cmd` não pergunta nada e imprime uma linha de comentário onde o rein perguntaria ou pararia.

Um comando rodado num terminal com outra pasta que não a da equipe para e mostra as duas.

**Proxies e certificados de uma equipe.** Uma equipe os toma do `env` do `settings.json` da pasta e, depois, do registro
dela (`options.network`): os proxies e certificados do terminal que iniciou a equipe, ou a retomou num terminal, que a
pasta não define. O rein os grava também quando não há nenhum, e depois de todas as perguntas. A líder, os membros,
`add`, `refresh`, `set` e `resume` dentro de uma sessão leem só a pasta e o registro, nunca o próprio ambiente nem o do
servidor tmux, e o rein tira essas variáveis do que todo `claude` da equipe recebe. Um proxy com usuário ou senha que só o
seu terminal tem faz parar uma equipe nova e o `resume`: ponha-o no `env` do `settings.json` da pasta, pois o rein nunca o
grava no registro. O `resume` num terminal diz em uma linha quando o proxy ou os certificados mudaram (por exemplo
"Proxy da equipe: antes proxy.exemplo:3128, agora nenhum"), sem usuário, senha nem valor de certificado, e não pergunta
nada. Uma equipe nova iniciada
dentro de uma sessão do Claude Code para por um proxy ou certificado que a pasta não define. Um servidor tmux que o rein
abre de dentro de uma sessão não guarda nenhuma dessas variáveis.

**O que uma equipe perde.** Uma equipe não usa o `--settings` que você passa, uma chave ou um endereço do terminal, uma
conta diferente para um membro, nem um endereço do projeto. Para ter outra conta numa equipe, abra-a de um
terminal cujo `CLAUDE_CONFIG_DIR` aponte para uma pasta com essa conta.

**As suas instruções ficam em `~/.claude`.** Uma sessão em outra pasta do Claude Code não lê o
`~/.claude/CLAUDE.md` nem o `~/.claude/rules/`. Isso vale para uma equipe e para uma sessão avulsa. Vimos isso no Claude
Code 2.1.358; o 2.1.330 ainda lia o arquivo num projeto dentro da sua pasta pessoal. Para ter as suas instruções nas
duas, ponha esta linha no `CLAUDE.md` da outra pasta:

```
@~/.claude/CLAUDE.md
```

Para as regras, faça de `rules`, na outra pasta, um link para `~/.claude/rules`. Testamos os dois.

**Antes de trocar a conta de uma pasta** (o endereço, a chave ou um `/login`), feche as sessões que a usam, as das
equipes também. Se a chave muda antes do endereço, uma sessão aberta manda a chave nova ao endereço antigo, e um
`/login` em outra conta muda as sessões abertas também.

**O que isto não cobre:** os mesmos casos e riscos de [uma sessão avulsa](#uma-sessão-avulsa), e outra conta claude.ai
conectada na mesma pasta, sobre a qual o rein não pergunta de novo.

## O cache de prompt de uma equipe

O Claude Code guarda o começo da conversa num cache no modelo. O cache dura uma hora dentro do plano de uma assinatura,
e cinco minutos onde cada token é pago (uma chave de API, o uso além do plano). As sessões de uma equipe muitas vezes
esperam umas pelas outras mais de cinco minutos, então o rein pede uma hora para elas quando os pedidos vão para a
própria Anthropic. Dentro do plano isso não muda nada. Uma sessão avulsa fica como o Claude Code a deixa.

Atrás de um gateway ou de um provedor de nuvem, o rein não pede nada. Para pedir ali, ponha `"promptCacheTtl": "1h"` no
`settings.json` da sua pasta do Claude Code. O gateway precisa repassar o cabeçalho `anthropic-beta`, e um que não
aceita a duração de uma hora responde `API Error: 400` a todo pedido: tire a linha. Um valor que você escreveu, `"5m"`
também, é sempre mantido, e o `CLAUDE_CODE_PROMPT_CACHE_TTL` também.

## Uma sessão avulsa

Sessão avulsa é a que você mesmo abre, como `rein --architect`. Ela e uma equipe escolhem em lugares diferentes: a equipe,
só pela [pasta do Claude Code dela](#a-conta-de-uma-equipe).

**Uma sessão avulsa** descobre o endereço e a credencial nesta ordem: o `--settings` que você passa, o
`settings.json` da sua pasta do Claude Code (`$CLAUDE_CONFIG_DIR`, `~/.claude` por padrão) e as variáveis do
terminal. O rein os passa ao Claude Code num só `--settings`, que vale mais do que os arquivos do repositório. Um
projeto não consegue mais mandar a sua chave para o gateway dele, nem levar o seu trabalho para outra conta
sem você saber. Sem nenhum deles, a sessão usa a sua conta do claude.ai. Um valor vazio também é uma
escolha: `"ANTHROPIC_BASE_URL": ""` no seu `settings.json` quer dizer o endereço da própria Anthropic, mesmo quando o
terminal exporta um gateway. O seu próprio `apiKeyHelper` continua valendo, também numa sessão avulsa com um gateway no terminal. No Windows nativo, o caminho do seu `settings.json` e o endereço que está nele não podem ter [os caracteres que o `cmd.exe` altera](profiles.md#no-windows-nativo).

Uma sessão ou equipe [isolada](isolation.md), que é o padrão, lê menos das suas configurações. O endereço, a chave e os
proxies do seu `settings.json` continuam passando, e o `settings.local.json` do projeto não dá conta nenhuma.

- **Um gateway no `.claude/settings.json` do projeto** não é usado. O rein pergunta uma vez: "Este projeto
  define um gateway próprio, que o rein não usa. Seguir com a sua conta claude.ai?" A pergunta diz o que a
  sessão vai usar no lugar: o seu gateway (o host), a sua chave (o nome da variável, nunca o valor) ou a sua
  conta claude.ai. Mostra só o host, e o padrão é não. Um sim fica guardado no `project.json` privado do
  projeto (veja [Arquivos do projeto](project-files.md)), para aquela pasta do Claude Code, até um host ou uma
  variável do projeto mudar, ou o gateway ou a chave que você usa mudar. Onde ninguém pode responder (um membro da equipe que reinicia em segundo plano, um script), o
  rein para.
- **Uma variável que o projeto escreve com outras maiúsculas** (`Anthropic_Base_Url`) conta como a usual, inclusive os
  proxies e certificados abaixo. No Windows nativo, onde maiúsculas não fazem diferença, o rein para e diz qual grafia
  escrever: essa linha pode passar na frente do valor que o rein fixa.
- **Um gateway ou uma credencial no `.claude/settings.local.json`**, ou a variável da sua própria credencial
  em qualquer arquivo do projeto, faz o rein parar sem perguntar. Mova-a para o `settings.json` da sua pasta do
  Claude Code, ou passe `--settings <arquivo>` numa sessão avulsa. Para uma chave, use um `apiKeyHelper` lá. Um valor
  vazio conta também.
- **Um arquivo do projeto que o rein não lê como o Claude Code lê** faz o rein parar e nomeia o arquivo: não é
  JSON válido, não pode ser aberto, ou o `env` dele não é um objeto. Um arquivo que não existe não é problema. Uma
  marca de ordem de bytes (uma marca invisível que alguns editores põem) e um valor que não é texto (lista, número,
  `null`) são lidos como o Claude Code os lê: o projeto passa a definir essa variável, e valem as regras acima.
- **Dentro de uma sessão do Claude Code** (um `rein` avulso rodado na ferramenta Bash de uma sessão), o rein não pega
  nada do ambiente: ele para quando o ambiente tem um endereço ou uma credencial que nem o seu `--settings` nem o
  `settings.json` da sua pasta do Claude Code dão, e nomeia a variável, porque o ambiente de uma sessão pode ser do
  projeto. Rode o rein num terminal, ou ponha o valor nesse `settings.json`.
- **`--settings`**: um arquivo ou um texto JSON que você passa é a base; o rein soma os valores fixos dele. Um
  arquivo vira uma cópia temporária (modo 600, em `$XDG_STATE_HOME/rein/settings`) que o rein apaga quando a
  sessão termina, e os das sessões que foram mortas, no próximo início. Um arquivo inválido faz o rein parar com uma mensagem que não repete o conteúdo.
  Uma regra de permissão que começa com uma só `/`, e um caminho relativo em `sandbox.filesystem` ou em
  `sandbox.credentials.files`, continuam contando a partir da pasta do seu arquivo, porque o rein os escreve por
  inteiro na cópia. Quando o caminho inteiro dessa pasta
  tem `[`, `]`, `*` ou `?`, ou, no macOS e no Linux, `\`, uma regra `allow` desse tipo liberaria também outra
  pasta: o rein a deixa de fora e diz qual, então o Claude Code não a trata como liberada.
  Uma sessão iniciada com um arquivo não tem segundo plano, porque uma sessão destacada leria a cópia apagada: o rein
  recusa `--bg`, `--background` e `--tmux`, e desliga a visão de agentes (`claude agents`, `/bg` e um `claude --bg`
  que o agente rode). Para trabalhar em segundo plano, ponha as configurações no `settings.json` da pasta do Claude
  Code, ou passe-as como texto JSON, sem chave nele: outros processos veem a linha de comando.
- **Uma chave no terminal** (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`,
  `ANTHROPIC_CUSTOM_HEADERS`) fica no ambiente do terminal: o rein nunca a põe num arquivo nem num comando. Uma
  sessão avulsa a usa; uma equipe não (veja [A conta de uma equipe](#a-conta-de-uma-equipe)).
- Um [perfil](profiles.md) no modo `token` ou com um gateway `openai` também não tem segundo plano: veja
  [Sessões em segundo plano](profiles.md#sessões-em-segundo-plano).
- `--print-cmd` não pergunta nem grava nada; mostra `<your file + rein's fixed values>` (entre aspas, como o shell pede) e um comentário quando
  perguntaria.

**Um risco que o rein não impede.** Se a sua chave está numa variável, a sua pasta do Claude Code guarda também um
login do claude.ai, e o `settings.json` do projeto muda **durante** a sessão para definir essa variável como `""`, o
Claude Code usa o login no lugar da chave, e o login vai para o seu gateway. O rein confere os arquivos só quando a
sessão começa. Para evitar, forneça a chave por um `apiKeyHelper` no `settings.json` da sua pasta do Claude Code: o
rein o fixa, e um projeto não consegue mudá-lo.

**O que isto não cobre:** os provedores de nuvem (Bedrock, Vertex, Foundry), uma variável que um hook ou comando do
repositório define durante a sessão (o rein só para pelo que encontra nos arquivos antes de a sessão começar), um
`claude` aberto sem o rein e as configurações gerenciadas pela sua empresa, que valem mais do que qualquer
`--settings`. Para proxies e certificados, veja a próxima seção.

## Proxies e certificados

Um projeto também pode definir um proxy ou um certificado nos arquivos dele e mandar o tráfego do Claude Code (e com
ele o seu login) por um servidor que não é seu. Por isso o rein fixa estas variáveis no `--settings` de toda sessão, no
valor **seu** ou em nenhum:

- proxies: `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` e os mesmos três em minúsculas. As duas grafias de um proxy contam
  como um nome só: o primeiro lugar que define uma delas decide as duas. Se você define só `HTTPS_PROXY`, o rein fixa
  também `https_proxy` com o mesmo valor. Se você define dois valores diferentes, cada um fica como está;
- certificados: `NODE_EXTRA_CA_CERTS`, `CLAUDE_CODE_CERT_STORE`, `CLAUDE_CODE_CLIENT_CERT` e `CLAUDE_CODE_CLIENT_KEY`
  ficam vazios quando você não tem nenhum, e `NODE_TLS_REJECT_UNAUTHORIZED` fica em `1`. Só um `0` seu desliga as
  checagens.

O seu valor vem dos mesmos lugares do endereço: o `--settings` que você passa, o `settings.json` da sua pasta do Claude
Code e o seu terminal. Um proxy seu continua funcionando. `NO_PROXY` e `SSL_CERT_FILE` não são tocados.

- **Um proxy ou um certificado no `.claude/settings.json` do projeto** não é usado. O rein pergunta uma vez, com **não**
  como padrão, e nomeia o arquivo e, para um proxy, o host dele (nunca usuário nem senha). O texto avisa que os
  comandos dos agentes (`npm`, `git`) também ficam sem esse proxy, e onde pôr o valor se você o quiser: no `env` do
  `settings.json` da sua pasta do Claude Code. Um projeto que desliga as checagens (`NODE_TLS_REJECT_UNAUTHORIZED=0`)
  é avisado de que o rein as mantém ligadas. Um sim é guardado como no gateway. Onde ninguém pode responder, o rein para.
- **No `.claude/settings.local.json`**, o rein para sem perguntar.
- **Um proxy seu com usuário ou senha** (um `@` em qualquer lugar, também `usuario:senha@host:8080`, e a senha
  `CLAUDE_CODE_CLIENT_KEY_PASSPHRASE`) nunca vai em argumento, registro nem mensagem, e o host dele não é mostrado. O
  rein deixa essa variável em paz, então um projeto que define a mesma variável faz o início parar. Ponha o valor num
  lugar que o projeto não possa mudar, ou tire a senha do proxy.
- **Dentro de uma sessão do Claude Code**, o rein para quando o ambiente tem um proxy ou um certificado que nem o seu
  `--settings` nem o seu `settings.json` dão (`NODE_TLS_REJECT_UNAUTHORIZED=1` não conta), porque pode ser do projeto.

O que continua em aberto: um projeto que define `NO_PROXY` faz a sessão pular o seu proxy para os hosts que ele lista;
um proxy seu com senha pode ser trocado pelo projeto enquanto uma sessão está aberta; os provedores de nuvem vêm
depois; um nome de proxy ou certificado que o rein não conhece não é fixado.
