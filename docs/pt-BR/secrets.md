# Senhas do .env

[← rein](README.md) · [English](../en/secrets.md)

O Claude usa as senhas do `.env` do seu projeto sem lê-las.

**O Claude não vê suas senhas enquanto trabalha normalmente. Ele ainda consegue pegar uma se decidir fazer isso, ou se um
texto que ele lê o enganar: isto evita acidentes, não é um cofre.**

Vem ligado, em toda sessão que o rein abre com uma persona. Não há nada para configurar.

## Usar uma senha

A sessão roda estes comandos, e você também pode.

```sh
rein secret list                                       # cada nome, preenchido ou vazio
rein secret add STRIPE_KEY --for "the test key"    # cria o nome no .env para você preencher
rein secret run DB_PASSWORD -- npm run migrate         # roda o comando com o valor
```

O `add` escreve uma linha sem valor e diz onde:

```text
STRIPE_KEY was added to /home/ana/code/acme-shop/.env, line 3.

  It has no value yet: the person fills it in, after the = sign.
```

O `add` só acrescenta linhas. Ele se recusa quando o git versiona o `.env` ou o enxergaria (antes, acrescente `.env` ao
`.gitignore`), e quando o arquivo é um link ou é de outro usuário. Um nome tem letras maiúsculas, números e `_`.

O `run` põe os valores no ambiente do comando e os tira do que ele imprime:

```text
connecting with [secret DB_PASSWORD]
```

Diga o nome de cada senha que o comando precisa, ou use `--all`:

- Com nomes, um valor de 4 caracteres ou mais é escondido. O rein avisa sobre um menor.
- Com `--all`, um valor de 8 caracteres ou mais é escondido. O rein diz quais, de 4 a 7 caracteres, têm nome de senha.
- O comando não passa por um shell. Para `$NOME` ou um pipe, rode um: `rein secret run X -- sh -c '...'`.
- O que o comando imprime passa por pipes, não por um terminal: um editor ou um pedido de senha age como num pipe.

Os arquivos são o `.env` e o `.env.local` da pasta principal do projeto, também para um membro numa worktree. Uma linha do
`.env.local` vale mais que o mesmo nome no `.env`. O rein não lê um `.env` que é um link ou passa de 64 KB, e avisa. O
`list` e o `run` deixam de fora os nomes que começam com `REIN_`: são as chaves do próprio rein.

A [worktree](worktrees.md) de um membro não tem `.env`, a menos que o `.worktreeinclude` o liste. Nela, um comando que
abre o arquivo por conta própria, como `node --env-file=.env app.js`, falha, mesmo com o `rein secret run`. Rode-o sem a
parte que abre o arquivo: `rein secret run DB_PASSWORD -- node app.js`. Cite cada valor de que o comando precisa, ou use
`--all`. Num script do seu projeto, o `--env-file-if-exists=.env` do Node não falha quando o arquivo não existe.

## O que uma sessão não pode fazer

As ferramentas de arquivo e os comandos dela são recusados quando leriam um `.env` ou `.env.<qualquer>`, ou escreveriam
por cima dos valores:

- `cat .env`, `grep KEY .env`, `source .env`, `cp .env /tmp/x`, `git show HEAD:.env`, `node -e` ou `python -c` que o
  citam;
- um padrão que alcança um `.env` da pasta, como `cat .e?v`, `cat .[e]nv` ou `cat .*`, num comando ou no `glob` de uma
  busca. Um glob amplo como `*` só é recusado quando a busca mostraria as linhas que acha;
- `cp .env.example .env` ou `> .env` quando o `.env` já tem valores, que seriam perdidos.

A recusa manda a sessão usar o `rein secret`. O trabalho comum segue: `npm run dev`,
`docker compose --env-file .env up`, `node --env-file=.env app.js`, `cp .env.example .env` num projeto novo,
`echo PORT=3000 >> .env`.

Não são arquivos de senha: um nome com `example`, `sample`, `template`, `dist`, `defaults` ou `schema` (como
`.env.example`), e qualquer arquivo que o git versiona.

## Suas mensagens

Escreva o nome de uma senha, não o valor. O rein para uma mensagem antes de ela ser enviada quando:

- o `@` anexaria o `.env` a ela;
- ela traz um segredo dos seus arquivos `.env`. O rein diz o nome, e a mensagem não é enviada.

O rein também pede ao Claude Code que não guarde cópia da mensagem que ele para, e numa sessão em que você digita não fica
nenhuma. O `claude -p` ainda a escreve no registro da sessão, na sua máquina.

Nem todo valor é procurado, para que uma mensagem possa dizer `development` ou `localhost`. São procurados, a partir de 8
caracteres:

- a senha dentro de um endereço, como `postgres://usuario:senha@host`, a não ser que seja uma palavra simples;
- uma chave de formato conhecido, como uma do GitHub, da OpenAI, da Anthropic ou da AWS;
- 16 ou mais letras e números com cara de gerados por máquina;
- o valor de um nome que diz que é segredo: uma parte do nome entre `_` termina em `PASSWORD`, `PASS`, `PWD`,
  `SECRET`, `TOKEN`, `KEY`, `CRED`, `AUTH`, `SALT`, `DSN` ou `CONNECTION` (`PGPASSWORD`, `APIKEY`; `AUTHOR` não). Mesmo
  assim não são procurados: um nome que termina dizendo o que é o valor (`_USER`, `_NAME`, `_EMAIL`, `_DOMAIN`, `_HOST`,
  `_URL`, `_ID`, `_PATH` e parecidos), e um valor que é uma palavra simples, um caminho, um e-mail, um nome de host ou um
  endereço sem senha.

Uma senha com outro nome e sem formato conhecido é enviada como qualquer palavra.

## Desligar

```sh
rein secret        # diz se está ligado
rein secret off    # as sessões leem o .env como qualquer outro arquivo
rein secret on
```

A chave vale para todos os projetos, e uma sessão aberta fica como começou. Só você desliga, no seu próprio terminal. O
`rein secret list`, `add` e `run` funcionam dos dois jeitos.

### Quando os hooks estão desligados

A proteção é um hook, e `disableAllHooks` num arquivo de configurações do Claude Code desliga todos os hooks.

| De quem é a configuração, quando a sessão começa | O que o rein faz |
|---|---|
| Do repositório, sem hook, plugin ou linha de status dele mesmo | mantém a proteção ligada. Os seus próprios hooks também rodam |
| Do repositório, com algum dele mesmo | deixa desligados, porque ligar os hooks iniciaria esses também |
| Sua: o seu `settings.json`, ou um `.claude/settings.local.json` que não está no git | deixa desligados |
| Um `.claude/settings.local.json` que o rein não sabe se é seu, como numa pasta sem git | deixa desligados |
| Da sua empresa | não consegue mudar |

Onde o rein mantém a proteção ligada, ou encontra os hooks ligados, isso vale para a sessão inteira: desligar os hooks num
arquivo de configurações conta a partir do próximo início.

Onde a proteção está desligada, o início avisa e nomeia o arquivo. Numa equipe, quem avisa é o comando que inicia a
equipe ou o membro. O `rein secret run` continua escondendo os valores, e o rein dá à sessão regras de permissão no lugar:

- **Recusado:** as ferramentas de arquivo do Claude, `cat`, `grep` e parecidos em `.env`, `.env.local`,
  `.env.development`, `.env.production`, `.env.staging`, `.env.test` e `.env.*.local`, a não ser que o git tenha um
  arquivo com esse nome.
- **Recusado também, embora inofensivo:** `ls -la .env`, e um arquivo novo com um desses nomes pelas ferramentas de
  arquivo do Claude. `cp .env.example .env` funciona, também sobre um `.env` que tem valores.
- **Não impedido:** uma mensagem com uma senha, `source .env`, `sh -c "cat .env"`, um script e uma busca na pasta
  inteira.

Uma sessão [isolada](isolation.md) com uma [proteção sua](isolation.md#as-suas-proteções) mantém todos os hooks ligados,
os do repositório também.

## O que isto não impede

| Tentativa | Resultado |
|---|---|
| `cat`, `grep`, `sed`, `base64`, `source`, `$(<.env)`, `python -c "open('.env')"` | recusado |
| `rein secret run X -- printenv X`, ou passando por `base64` | escondido |
| `rein secret run X -- sh -c 'echo $X \| rev'`, ou cortado em pedaços | **vaza** |
| `cp .e?v x`, `cat .[e]nv`, `cat .{env,x}` | recusado |
| um script que abre o arquivo, um nome montado em partes | **vaza** |

Também não impede:

- um programa que imprime a própria configuração (`docker compose config`) ou a envia para fora;
- uma busca numa pasta inteira que lê o `.env` sem citá-lo e não pula o que o git ignora (`grep -r` num shell comum,
  `rg -uu`, `find . -name .env | xargs cat`) e um programa escrito num here-document;
- o comando que você passa ao `rein secret run`: ele recebe o valor real e pode enviá-lo para qualquer lugar, então um
  `curl` para outro endereço passa. Passe ao `run` só comandos em que você confia com o valor;
- uma senha digitada no chat antes de estar no `.env`;
- outros programas do seu usuário, que podem ver o ambiente de um comando enquanto ele roda;
- um membro no [opencode](opencode.md): ele recebe a mesma orientação, e nenhum hook recusa;
- o Claude Code com os [hooks desligados](#quando-os-hooks-estão-desligados);
- o `rein --plain`, que é o Claude Code sem a configuração do rein.

**Uma senha que uma sessão leu uma vez foi enviada ao provedor da IA. Troque-a.**
