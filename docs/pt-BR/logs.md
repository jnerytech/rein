# Logs e relatos de problema

[← rein](README.md) · [English](../en/logs.md)

O rein guarda dois logs na sua máquina, os dois ligados por padrão: um log pequeno dele mesmo, e o log de depuração do
Claude Code de cada sessão que o rein abre. Ele não envia nenhum dos dois a lugar nenhum. Quando algo dá errado, o
`rein report` monta um arquivo de texto para você ler e anexar a um relato de problema.

## Fazer um relatório

1. Na pasta do seu projeto, rode:

   ```sh
   rein report
   ```

   O rein grava o arquivo nessa pasta e diz o que há nele. Aqui, em inglês; com `--pt` ele fala português, e termina
   com "Leia antes de enviar. O rein não enviou nada." e "Uma issue no GitHub fica pública para sempre."

   ```text
   rein wrote the report to:
     /home/ana/code/acme-shop/rein-report-20261229-030732.txt
   Days: 2026-12-29
   14 lines of the log: end 6, start 7, error 1
   It holds command names, versions, the terminal and errors by name: no prompt, path, name or file content. Nothing is sent.
   Read it before you send it. rein sent nothing.
   An issue on GitHub is public for good.
   ```

2. Abra o arquivo e leia.
3. Anexe-o a uma [issue nova](https://github.com/jnerytech/rein/issues/new), e diga o que você fez e o que esperava.
   **Uma issue no GitHub fica pública para sempre.**
4. Apague o arquivo. O git o enxerga, então não faça commit dele.

O relatório leva os últimos 3 dias. `rein report --days 14` leva todos os dias que o rein guarda. `rein report --claude`
junta linhas do log de depuração do Claude Code, sem o texto delas (veja [O que o relatório tem](#o-que-o-relatório-tem)).

## Desligar um log

```sh
rein log              # quais logs estão ligados, onde, e o tamanho
rein log off claude   # sem o log de depuração do Claude Code
rein log off rein     # sem o log do próprio rein
rein log off          # nenhum dos dois
rein log on           # os dois de novo
REIN_LOG=0 rein       # nenhum dos dois, neste comando
```

As mesmas duas opções de ligar e desligar estão em **Configurações do projeto** no menu do `rein`. Cada uma vale para todos os projetos.

Desligar um log mantém os arquivos que já existem. O rein continua removendo os logs antigos do Claude Code quando uma
sessão começa, mas não remove mais os do próprio rein: para removê-los, apague a pasta.

## Onde ficam os logs

O `rein log` diz qual é a pasta:

| O seu projeto | Pasta |
| --- | --- |
| Guarda os arquivos do rein no repositório | `.rein/logs/` da pasta principal do projeto, também para membros em uma worktree |
| Guarda-os [fora do repositório](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto) | `~/.config/rein/projects/<key>/logs/` |
| Ainda não tem `.rein/` nem pasta privada, ou você não está em um projeto | `~/.local/state/rein/logs/` |

Dentro dela, cada dia tem uma pasta com `rein.jsonl`, o log do rein, e um `<nome>-<id>.debug.log` para cada sessão do
Claude Code.

## Por quanto tempo o rein os guarda

| Log | Guardado |
| --- | --- |
| O do rein | 14 dias, e no máximo 5 MB |
| O do Claude Code | 3 dias, e no máximo 200 MB no projeto |

O rein remove primeiro os mais antigos. Ele remove logs de depuração quando uma sessão começa e de hora em hora enquanto
uma equipe roda, e nunca um gravado nos últimos 10 minutos. Um projeto que você não abre mantém os logs dele.

O `rein project store` não move nenhum log. A pasta antiga fica, e o rein não remove mais nada dela: apague-a você.

## O que o log do rein tem

Uma linha para cada coisa que aconteceu, com a hora (UTC), a versão do rein, um número aleatório para aquela execução do
rein e um código do projeto. O código é feito com um número que só a sua máquina tem, então não diz onde o projeto está.

| Linha | Gravada quando | O que diz |
| --- | --- | --- |
| `start` | o `rein` roda | as palavras do comando e os nomes das opções, nunca as suas palavras nem os valores; Node.js, sistema, processador, terminal e tamanho, idioma |
| `end` | essa execução termina | o código de saída e quanto tempo levou |
| `error` | o rein recusa ou falha | o tipo do erro, o nome da mensagem do rein e o código de erro do sistema; em uma falha do rein, os arquivos e números de linha do código do próprio rein |
| `session` | uma sessão de equipe começa, reinicia ou para | líder ou membro, nível de custo, modo de permissão, se tem worktree própria, como se conecta, se deu certo |
| `question` | você responde a uma pergunta do rein | o tipo de pergunta, como você respondeu e quanto tempo levou |
| `hook` | um limite barra uma chamada de ferramenta de uma sessão | qual limite |

Ele nunca tem prompts nem o que você digita, caminhos, nomes de projetos, branches, membros ou personas, endereços,
variáveis de ambiente, conteúdo de arquivos, o texto de uma mensagem de erro nem o que está na tela.

## O que o log de depuração do Claude Code tem

Este arquivo é do Claude Code, do jeito que o Claude Code grava. Ele pode ter caminhos, as configurações e regras de
permissão da sessão, o que os hooks imprimem (no rein, as notas e os fatos do projeto) e o que os servidores MCP
imprimem como erro. **Não o anexe a uma issue como está.**

Enquanto ele está ligado, o Claude Code mostra `Debug mode enabled · logging to <arquivo>` abaixo do cabeçalho. O rein não
conhece uma configuração que esconda essa linha. Se você mesmo passa `--debug` ou `--debug-file`, o seu vale e o rein
não guarda log de depuração daquela sessão. Membros no [opencode](opencode.md) não têm.

## O que o relatório tem

- Um cabeçalho: quando foi feito; as versões do rein, do Claude Code, do Node.js, do git e do tmux; o sistema, o
  processador e o terminal; e quais logs estão ligados.
- As linhas do log do rein, deste projeto e de comandos rodados fora de um projeto. O rein confere cada linha de novo,
  deixa de fora o que não é dele e diz quantas deixou.
- Com `--claude`, até 1.000 linhas dos logs de depuração deste projeto, só de tipos que o rein conhece: erros da API e
  de ferramentas, falhas de conexão com um servidor, travamentos e permissões negadas. De cada linha o rein leva o tipo,
  a hora e números, nunca o texto.

## Quem pode ler os logs

- O git não enxerga a pasta: ela tem o próprio `.gitignore`, mesmo quando você versiona o `.rein/`. Se o git rastreia um
  arquivo dela, ou se a pasta é um link, o rein não guarda log ali, e o `rein log` diz por quê.
- No Linux e no macOS, o rein cria os arquivos legíveis só por você. Uma cópia da pasta do projeto leva os logs junto.
- As ferramentas de arquivo das sessões que o rein abre não podem lê-los nem mudá-los. Um shell pode, e um membro no
  opencode pode lê-los, então um log não prova nada sobre o que aconteceu.
