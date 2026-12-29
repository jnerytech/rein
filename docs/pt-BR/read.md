# Ler e ouvir os documentos do seu projeto

[← rein](README.md) · [English](../en/read.md)

O `rein read` grava um arquivo HTML com as especificações, pesquisas, notas, quadros de tarefas e ADRs (registros de
decisão) do seu projeto, e com as instruções que você escreveu para as sessões dele. Abra no navegador para ler, ouvir e treinar a fala.

Não testamos com uma voz de verdade: testamos a página num navegador com uma voz de mentira, que não faz som.

## Gerar a página

```sh
rein read         # grava a página e diz onde ela está
rein read --pt    # as palavras da própria página em português
```

No menu do `rein`, é **Ler os documentos**. O comando não abre o navegador. A página vale até o último `rein read`: rode
de novo para atualizar.

O arquivo vai para a pasta do próprio rein, fora do repositório, e no Linux e no macOS só você pode ler. No Windows, o
modo do arquivo não protege nada. Um navegador instalado como snap pode não abrir essa pasta oculta: copie o arquivo
antes, com a linha de `cp` que o comando mostra.

## Abrir a página em outra máquina

Por SSH, o `rein read` mostra em vez disso uma linha de `scp`. Rode no seu computador e abra o arquivo que chegar.

A página tem as suas notas, e uma cópia vai sem a proteção do original: quem receber o arquivo lê as notas.

## Ouvir e treinar

A página fala uma frase por vez e a marca. Com algumas vozes, marca também a palavra.

- **Ouvir** começa e **Pausar** para. Uma frase em pausa recomeça do início dela.
- **Frase anterior**, **Repetir a frase** e **Próxima frase** mudam a frase. Um clique numa frase começa dali.
- **Velocidade** vai de 0,6× a 2×.
- Com um botão do leitor em foco, as setas para a esquerda e a direita mudam a frase e R repete.

Para treinar, escolha em **Modo**:

- **Ouvir e depois repetir:** a página pausa depois de cada frase, o tempo de você dizê-la.
- **Falar junto, 3 vezes:** a página diz cada frase três vezes, e você fala junto.

A página não guarda nada: você escolhe a voz, a velocidade e o modo de novo cada vez que a abre.

## Código

Por padrão a página só diz a linguagem de um bloco de código e quantas linhas ele tem, para você olhar. Em **Voz e
código** dá para ouvir o bloco linha por linha (só TypeScript e JavaScript) ou pulá-lo.

## Escolher a voz

As vozes vêm do seu navegador e do seu sistema, não do rein. Em **Voz e código**, escolha uma para inglês e uma para
português. O rein adivinha a língua de cada documento. Se errar, o que pode acontecer com um curto, mude **Língua deste
documento**.

A página começa por uma voz que o navegador declara local. Ela só usa uma voz on-line quando você a escolhe e confirma,
porque **uma voz on-line manda o texto para quem a fez**, como a Microsoft ou o Google. "Local" é o que o navegador
declara, não uma prova. Se todas as vozes de uma língua forem on-line, a página não fala nada até você escolher uma e
confirmar.

A confirmação é só da página. A leitura em voz alta do próprio navegador, como a do Edge, não passa por ela e pode mandar
o texto para quem fez a voz.

Para português do Brasil, é isto que outras fontes dizem: [as notas do Readium sobre as vozes dos
navegadores](https://readium.org/speech/docs/WebSpeech.html), [a lista dele de vozes em
português](https://github.com/readium/speech/blob/main/json/pt.json) e, para o Linux, [o código do
Chromium](https://github.com/chromium/chromium/blob/main/content/browser/speech/tts_linux.cc). Não conferimos.

| Navegador | Vozes em português |
| --- | --- |
| Microsoft Edge no computador | Sim. As melhores são on-line e mandam o texto para a Microsoft |
| Chrome no Windows ou no macOS | A voz do Google, que é on-line, e as do seu sistema |
| Chrome no Linux | Nenhuma por padrão |
| Firefox, Safari | As do seu sistema |

Sem voz nenhuma, a página continua servindo para ler.

## O que entra na página

Só arquivos Markdown das especificações, pesquisas, notas de sessão, fatos da memória do projeto (aceitos nesta máquina
ou não), quadros de tarefas e ADRs, e os arquivos de contexto e as personas deste projeto. Ficam fora os que você guarda
para todos os projetos e as personas do próprio rein. Nada mais é aberto, e links simbólicos ficam fora.

Um arquivo com cara de ter uma chave fica fora, e o comando diz qual é. O rein conhece só alguns formatos de chave: isso
**não garante que a página não tenha nenhuma**. Olhe antes de compartilhar. Um arquivo com mais de 1 MB fica fora, assim
como o que passar de 500 arquivos ou de 10 MB no total.

Onde o rein guarda cada um desses arquivos está em [Onde o rein guarda os arquivos do projeto](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto).
