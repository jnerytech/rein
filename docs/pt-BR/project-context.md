# Contexto do projeto

[← rein](README.md) · [English](../en/project-context.md)

**Nesta página**

- [Quem escreve estes arquivos](#quem-escreve-estes-arquivos)
- [Editar e gerenciar os arquivos](#editar-e-gerenciar-os-arquivos)
- [A chave do projeto](#a-chave-do-projeto)
- [Contexto vindo do repositório](#contexto-vindo-do-repositório)
- [Preparação do projeto, numa equipe](#preparação-do-projeto-numa-equipe)
- [A oferta quando uma equipe começa](#a-oferta-quando-uma-equipe-começa)
- [Contexto desatualizado](#contexto-desatualizado)
- [Reiniciar os membros](#reiniciar-os-membros)

Para contar à persona sobre o seu projeto sem substituí-la, escreva complementos. Um complemento é um arquivo de texto
puro, sem cabeçalho, numa pasta `personas/en/`. O rein o anexa ao prompt de sistema depois da persona e da regra de escrita
dela (e antes do texto de equipe de um membro), do mais geral ao mais específico:

| Camada | Pasta | Flag | Compartilhada |
| --- | --- | --- | --- |
| Você, em todo projeto | `~/.config/rein/personas/en/` | `--global` | não |
| Você, neste projeto | `~/.config/rein/projects/<key>/personas/en/` | `--project` | não, fica fora do repositório |
| Todos do projeto | `.rein/personas/en/` no repositório | `--repo` | quando o git versiona o `.rein/` |

O nome do arquivo decide o que ele é. `all.md` vale para todas as personas, e um arquivo com o nome de uma persona do
rein (`developer.md`, `lead.md`) vale para aquela persona. Um arquivo com qualquer outro nome é uma persona nova, que
tem cabeçalho (veja [Suas próprias personas](personas.md#suas-próprias-personas)). O rein recusa um complemento com
cabeçalho e uma persona nova sem ele, e diz o motivo cada vez que os carrega. Ele lê complementos só de `en/`: um
`pt-BR/developer.md` não é lido, e o rein avisa. Ele não lê um arquivo através de um link em nenhuma camada. Arquivos que
não existem são ignorados; um arquivo com mais de 64 KB, ou com um byte NUL (como o UTF-16 tem), é ignorado e gera um
erro. `rein --plain` não carrega nenhum. O `$XDG_CONFIG_HOME` é respeitado.

Um membro no [opencode](opencode.md) recebe os seus arquivos `--project` e `--repo`, e o `AGENTS.md` do projeto, ou
então o `CLAUDE.md`. Ele não recebe os seus arquivos `--global` nem as suas preferências, e o prompt de sistema dele tem no
máximo 120.000 bytes.

As versões antigas guardavam o contexto em pastas `context/` (`~/.config/rein/context/`,
`~/.config/rein/projects/<key>/context/` e `.rein/context/`). O rein não as lê mais: mova cada arquivo à mão para a
pasta `personas/en/` da camada dele, com o mesmo nome.

Os ADRs (registros de decisão) do arquiteto vão para `.rein/adr/` num projeto git, e para
`~/.config/rein/projects/<key>/adr/` quando o rein guarda os arquivos do projeto fora do repositório (veja
[Onde o rein guarda os arquivos do projeto](project-files.md#onde-o-rein-guarda-os-arquivos-do-projeto)). Todas as
equipes do projeto os compartilham, e o `rein team prune` os preserva. Quando o projeto já guarda os ADRs no
repositório (um `docs/adr/` existente, por exemplo) ou o contexto diz isso, o arquiteto os salva lá.

No prompt, os arquivos vêm depois de um cabeçalho, `## Project context`, que os nomeia. Quando uma sessão abre, o rein
imprime uma linha por arquivo carregado, com a camada dele (`global`, `project` ou `repo`, como na tabela) e o
número de linhas; numa equipe, cada membro imprime a sua no próprio painel. Acima de 80 linhas de contexto o rein avisa; nada
nunca é cortado. O rein monta um prompt de sistema de no máximo 131071 bytes: um arquivo que
passaria desse limite fica de fora por inteiro, junto com os seguintes, e cada um é citado num erro.

## Quem escreve estes arquivos

Os arquivos de persona e de contexto entram no prompt de sistema de toda sessão seguinte, por isso só as sessões feitas para
eles os escrevem: a [persona-creator](personas.md#suas-próprias-personas) (`rein --persona-creator`, ou uma numa equipe)
e as sessões guiadas (`rein context new`, a atualização ao retomar uma equipe, `rein persona new`, `rein persona copy`),
cada uma dentro dos seus limites. Você os edita à mão como antes, e os comandos do próprio rein os escrevem como antes.

Toda outra sessão que o rein abre (a líder, um membro, uma sessão avulsa com persona ou `--plain`) recebe regras de
negação sobre eles: o `.rein/personas/` do projeto (no checkout em que ela roda e, a partir de uma worktree ligada, no
principal) e as suas pastas de persona na pasta de configuração do rein, também as antigas `context/`. Um membro
opencode tem a regra no `.rein/personas/` do projeto, e de todo modo não escreve nada fora do projeto dele. Uma pasta
`personas/` do seu próprio projeto não é uma destas. A sessão continua lendo os arquivos (`cat`, `grep`, `head`,
`sed -n '1,5p'`), mas o Claude Code recusa alguns comandos que ele não distingue de uma escrita, como `sed -n '/texto/p'`.

É uma regra sobre as ferramentas, não um sandbox. O Claude Code recusa as escritas de shell que ele reconhece, como um
redirecionamento e o `sed -i`; um script que abre o arquivo por conta própria ainda escreve ali. No Windows nativo a
regra vale seja qual for a caixa das letras do caminho. O macOS não foi testado.

## Editar e gerenciar os arquivos

```sh
rein context                    # a chave, os arquivos de cada camada e as linhas que cada persona recebe
rein context status developer   # só o que uma sessão developer carrega
rein context new developer      # o Claude lê o projeto, pergunta e escreve as instruções do projeto para developer
rein context new all developer reviewer  # uma sessão, uma entrevista, um arquivo para cada nome
rein context edit developer     # o mesmo arquivo, à mão: .rein/personas/en/developer.md
rein context edit all --global  # o seu, para todo projeto; --project é o seu arquivo privado deste projeto
rein context promote developer  # move o seu developer.md deste projeto para .rein/personas/en/
rein context promote developer --replace  # o mesmo, no lugar do arquivo que já está lá
rein context review             # termina a revisão que um terminal fechado deixou
rein context decline            # sem preparação pela líder de uma equipe aqui (--undo oferece de novo)
```

`new` aceita quantos nomes quiser (`all` e personas; sem nome vale `all`), e uma sessão escreve um arquivo para cada um, com uma só entrevista. Ele inicia uma sessão da [persona-creator](personas.md#suas-próprias-personas) no modo de instruções do projeto. O rein escolhe o
arquivo e avisa o Claude: `.rein/personas/en/<persona>.md` num projeto que guarda os arquivos no repositório, o seu arquivo
privado deste projeto quando os guarda fora (`--repo`, `--project` e `--global` escolhem a camada, como no `edit`). O Claude lê o projeto
(README, `CLAUDE.md`, estrutura, os arquivos que existem) e mede cerca dos últimos 300 commits (o tamanho deles, as áreas que
mudam, quantas pessoas commitam e com que frequência, como a mudança chega à produção). Pergunta só o que isso não responde,
cada pergunta com uma sugestão e o fato que a sustenta, mostra um rascunho de até 15 linhas curtas e só escreve depois da sua aprovação. Se o arquivo já existe, mostra antes o que
muda. `all` vale para todas as personas. A sessão começa em modo `default`, não em yolo, porque lê texto que pode vir de outros e o que escreve vira o prompt das sessões seguintes; `--mode <modo>` muda isso, e o modo escolhido vale (veja "O modo é seu" abaixo). O texto chega às sessões novas; uma equipe em andamento precisa de `rein team refresh`.
O `rein --list` e o menu marcam uma persona embutida que tem um complemento em qualquer camada: `(+ complemento, N linhas)` no menu, e no `rein --list` também quando a saída não é um terminal; a tabela do `rein --list` num terminal mostra `+complemento N`. As linhas das três camadas são somadas. O git ignora o `.rein/` por
padrão, então o arquivo fica só na sua máquina até você mandar o git rastrear.

Um hook deixa a sessão editar só esse arquivo, e o `--settings` do rein nega `sed`, `cp`, `mv`, `rm`, `rmdir`, `touch`, `mkdir` e `ln`
(nas ferramentas Bash e PowerShell, com os comandos do PowerShell que escrevem arquivos, como `Remove-Item` e
`Set-Content`) e todo outro arquivo de contexto e de persona. A sessão começa com `--setting-sources user`, então as configurações do
próprio projeto (permissões, hooks, ambiente) não valem; o `CLAUDE.md` dele continua sendo lido. O rein avisa antes da
sessão se o seu Claude Code não é a versão em que isto foi medido (2.1.349). No Windows nativo a sessão não abre com um
Claude Code anterior à 2.1.295. O que fica fora da proteção:

- O hook de um plugin que você passa com `--plugin-dir` continua rodando e pode liberar uma escrita. Quem passa essa flag é
  você; o projeto não liga plugin (o `enabledPlugins` dele não é lido).
- Uma regra `allow` no seu `~/.claude/settings.json`, como `Bash(*)`, continua valendo, e a sessão deixa de perguntar o que
  ela cobre. As regras de bloqueio do rein vencem essa, então a lista acima segue de pé. Uma redireção (`echo x > arquivo`) e o
  que a lista não cobre passam sem pergunta. O rein avisa em uma linha quando o seu próprio `settings.json` (o do projeto não conta) tem uma regra `allow` de `Bash`, `Edit`, `Write` ou `NotebookEdit` sem padrão ou com `*`, um curinga depois de um comando que escreve ou roda código (`Bash(echo:*)`, `cat`, `sh`, `node` e parecidos), ou um caminho que cobre uma pasta de personas; e de `PowerShell` sem padrão ou com `*`. A lista de comandos é aberta: `env`, `xargs` ou `/bin/echo` não disparam o aviso.
- Uma regra de bloqueio de comando não olha dentro de `bash -c '...'`.
- Em `acceptEdits`, `auto` e `yolo`, uma redireção (`echo x > arquivo`) ou um comando de arquivo dentro do projeto pode sobrescrever ou criar uma persona do projeto, ou qualquer outro arquivo, sem perguntar. Para um nome de persona novo nem uma regra segura isso. Sobram o aviso do rein antes da sessão e a revisão depois dela, que restaura os arquivos de contexto e de persona e não olha o resto do repositório. Em `default`, uma regra `allow` ampla sua deixa passar a mesma escrita.
- Se as suas configurações desligam os hooks (`disableAllHooks`) ou só permitem hooks gerenciados, a proteção pode não rodar. O rein avisa, e nos modos que não perguntam toda escrita no projeto passa. A sessão começa mesmo assim.
- As regras de bloqueio citam cada arquivo pelo caminho. Uma pasta de projeto com `[`, `*` ou `?` no nome pode fazê-las falhar; o hook continua valendo.

A rede de segurança é a revisão depois da sessão, que cobre os arquivos de contexto e de persona, não o resto do repositório.

**O modo é seu.** `--mode <modo>`, `--safe` ou a escolha de modo do menu escolhe um entre `default`, `plan`, `acceptEdits`, `auto` e `yolo`, e sem escolha a sessão roda em `default`. No menu o passo de modo começa em `default`, então Enter mantém o seguro, e o que você escolhe ali vale também na sessão guiada. O rein não recusa nenhum modo, e não recusa o início por causa de uma regra `allow` ampla ou de `disableAllHooks`. Na primeira mensagem da sessão ele diz em uma ou duas linhas, em palavras simples, o que o seu modo deixa sem proteção. A escolha é de sua responsabilidade.

No `rein context new`, no `rein persona new` e no `rein persona copy`, o rein sempre passa o modo (`--permission-mode <modo>`, ou `--dangerously-skip-permissions` para `yolo`), então um `defaultMode` das suas configurações não o muda sem avisar. Todas as outras sessões passam o modo do mesmo jeito; sem modo escolhido, ele é `yolo`.

O Remote Control fica desligado nessas sessões, e o rein diz isso em uma linha: um cliente remoto poderia responder aos pedidos de permissão, o que desfaria as perguntas do `default`.

### A revisão depois da sessão

Quando a sessão termina, o rein confere cada arquivo que ela devia escrever e todo outro arquivo das pastas `personas` das três camadas. Um arquivo que mudou, apareceu ou sumiu fora da lista entra na revisão, marcado como "fora da lista", e volta ao que era, a não ser que você o mantenha.

- O rein lê cada arquivo com cuidado (arquivo comum, sem link, até 64 KB, sem byte NUL) e recusa, sem perguntar, uma linha que a sessão acrescentou ou mudou e que tem um caractere que você não vê: caracteres de largura zero e hífen suave, espaço sem quebra, controles bidirecionais, seletores de variação, caracteres de tag e separadores de linha ou parágrafo. Um caractere numa linha que já estava no arquivo antes da sessão só avisa. O texto recusado é trocado pelo anterior.
- O que uma linha acrescentada pela sessão tem que o texto antigo não tinha, e vale olhar, é listado depois do arquivo, sem recusa: uma fileira por tipo, com os números das linhas. É uma URL, `<` ou `>`, uma letra fora do Latin-1 e do Latin Estendido-A, ou uma palavra que manda um agente agir (`sudo`, `curl`, `rm`, `npm publish`, `ignore`, `execute`, `run`, `delete`, `always`, `never` e algumas em português).
- Crases são Markdown normal, então o rein diz só o que há para olhar. Um par em volta de uma palavra, um nome ou um caminho não diz nada. Qualquer outro comando ou código, num par ou num bloco entre linhas ```` ``` ````, é uma só fileira para o arquivo, com os números das linhas. Ele aparece com o texto quando tem `$(`, `${`, `;`, `|`, `&`, `<`, `>` ou uma crase, e quando há um `!` antes do par, que é como os comandos do próprio Claude Code rodam um shell. Uma crase ou um bloco que não fecha também aparece.
- Para cada arquivo o rein diz qual é ("Arquivo 2 de 3"), se é novo, alterado ou removido, e o caminho. Depois, as linhas mudadas, com duas linhas ao redor de cada mudança e os números delas: uma linha longa continua abaixo, mais recuada, e nada dela é cortado. Depois a contagem de linhas (aviso acima de 80) e a lista acima. Todo caractere que não é ASCII imprimível nem letra acentuada aparece como escape, como `\u{200b}`, para você ver o que está no arquivo.
- **Então ele pergunta**, e cada resposta diz o que faz: manter um arquivo novo ou removê-lo, manter uma mudança ou voltar ao que o arquivo era, deixar um arquivo removido ou trazê-lo de volta. A escolha começa na resposta que não mantém nada da sessão, então Enter, Esc e Ctrl+C a desfazem: para manter, use as setas. Antes, o rein descarta o que você digitou durante a sessão, e nenhuma opção ou variável responde por você. Voltar atrás restaura o texto que o rein guardou na memória antes da sessão. Depois do último arquivo, um resumo diz o que foi feito de cada um. Um programa com um shell poderia abrir um terminal próprio e responder nele.
- Um arquivo mantido é marcado como visto: o texto dele é registrado em `project.json`, e a próxima sessão diz "o contexto de … mudou fora do rein" para um arquivo cujo texto não é o que você manteve. Na primeira vez, o rein toma os arquivos como estão, numa só linha. É detecção, não prova: um membro em yolo também escreve em `project.json`.
- Antes da sessão o rein copia todo arquivo comum de até 64 KB das pastas `personas` das três camadas para `projects/<chave>/context-prev/` (privado). A revisão restaura um arquivo que a sessão sobrescreveu e remove um que ela criou (um link sai como link); para um arquivo grande demais para copiar, ela diz "too big for rein to keep a copy". Depois da sessão o rein também lista até 20 linhas novas do `git status` fora dessas pastas. Ele não desfaz nada: você decide. O rein pergunta ao git com os filtros de conteúdo e os hooks da configuração dele desligados, então a lista não roda nenhum programa que o repositório aponta. Um arquivo guardado por um filtro, como o git-lfs, pode então aparecer na lista só por ter sido tocado, e uma mudança sem commit dentro de um submódulo não aparece. Um arquivo renomeado aparece como um apagado e um novo. Quando o git não consegue dar a lista, o rein avisa. Fora do git, isso é pulado. Se o terminal fechar antes de a revisão acabar, `rein context review` termina a revisão com essas cópias, e o próximo `rein context new` a roda primeiro. Sem terminal ele recusa e deixa as cópias. A cópia é uma base que a sessão pode ter mudado: compare com o `git` onde der.
- O rein guarda o último texto que viu de cada arquivo de contexto em `projects/<chave>/context-seen/` (privado, modo 600), para mostrar no [`/restart`](hub.md#restart) o que mudou.

Sem flag, `edit` e `new` usam `.rein/personas/en/` num projeto que guarda os arquivos no repositório, e o seu arquivo privado do projeto quando os guarda fora. Se você tem um arquivo privado no antigo lugar padrão, o `edit` diz onde ele está.

`edit` cria o arquivo se ele não existir e o abre com `$VISUAL`, senão `$EDITOR`, senão `vi` (no Windows
nativo, senão o Bloco de Notas); se você deixar um arquivo novo vazio, ele é removido de novo. Um editor que abre a
própria janela deve ser avisado para esperar (`code --wait`). Alguns voltam antes de você terminar mesmo assim, o Bloco
de Notas entre eles: no Windows nativo, o `edit` espera você apertar Enter depois de salvar e fechar o editor, e no
Linux e no macOS ele pergunta o mesmo antes de remover um arquivo novo vazio. No Windows nativo, dê um programa que está no `PATH`
ou o caminho completo dele, entre aspas duplas se tiver espaços; um programa da pasta atual nunca é executado. `promote` recusa quando o repositório já tem esse arquivo: juntar os dois é uma edição manual. Com
`--replace`, ele toma o lugar desse arquivo, e o rein conta o texto novo como já visto, então não avisa
sobre um texto que você acabou de aprovar.

Um membro de uma equipe lê o contexto e as personas do projeto na pasta em que a equipe foi aberta, também quando
trabalha numa worktree própria com uma cópia deles: ele recebe o que você tem lá, e uma mudança que ele faça na branch só
vale depois de chegar a essa pasta. Uma sessão que você mesmo abre numa worktree lê o `.rein/` da worktree quando ela tem um,
senão o do checkout principal, que é o caso padrão, porque o git ignora o `.rein/`; fora do git, a pasta do repositório é o
`.rein/personas/en/` da raiz do projeto.

### Uma cópia para ler

O contexto que você escreve é texto em inglês que vai para os prompts das sessões seguintes. Para lê-lo no seu idioma, use uma cópia. Quando você rodou `rein --pt context new` (ou tem `REIN_LANG=pt-BR`), a sessão termina perguntando "Save a copy in Brazilian Portuguese to read? It is never sent to a model." Num sim, ela escreve um arquivo para cada arquivo que você mudou:

- `~/.config/rein/projects/<chave>/copies/<idioma>/context/<nome>.md`, privado e fora da pasta de onde o rein carrega contexto, então nenhum prompt o leva.

A sessão pode escrever só esses caminhos, com a mesma proteção do arquivo de contexto. Depois da [revisão](#a-revisão-depois-da-sessão), o rein faz o resto nesta ordem: confere a cópia inteira atrás de caracteres que você não vê e apaga a que tiver algum (a cópia pode ter os espaços sem quebra e o não-juntador de largura zero entre letras que o francês ou o persa pedem; o arquivo em inglês não pode), escreve ele mesmo a primeira linha (a que o modelo escreveu é trocada) com o hash do arquivo em inglês como a revisão o deixou, e avisa que a cópia é a tradução de um modelo e não prova nada sobre o que é enviado. Se você desfaz o arquivo em inglês na revisão, a cópia dele também é apagada.

`rein context status` e `rein --list` marcam uma cópia cujo arquivo em inglês mudou: `(cópia pt-BR desatualizada)`. O rein nunca a reescreve sozinho. As personas embutidas têm o mesmo, por [`rein persona copy`](personas.md#uma-cópia-para-ler). O menu interativo a oferece do mesmo jeito quando cria contexto numa sessão que não é em inglês (`rein --pt`).

## A chave do projeto

Os seus arquivos privados de um projeto são compartilhados por todas as worktrees dele: `<key>` é o nome da pasta da
**raiz do projeto** mais os 8 primeiros dígitos hexadecimais do SHA-256 do caminho real dela, por exemplo `shop-3fa9c1e2`.
No git, a raiz do projeto é a worktree principal (o próprio repositório, quando ele é bare); com
`--separate-git-dir`, cada checkout tem a sua chave. Um repositório bare numa pasta com ponto, como em `shop/.bare`,
leva o nome da pasta acima (`shop-…`).

No Windows nativo, uma pasta é um só projeto, como quer que ela seja escrita (`c:\…` ou `C:\…`, outras
maiúsculas): o caminho é tomado como o disco o nomeia, e o que o rein registrou sob outra grafia é achado. Se duas
chaves guardam dados do projeto, o rein diz isso e qual usa; `rein context link <key>` escolhe a outra, e nada
é juntado nem apagado. O que foi salvo por uma unidade `subst` é achado quando a pasta é aberta por
essa unidade; `rein context link <key>`, rodado uma vez, faz valer pelos dois caminhos.

```sh
printf %s "$(realpath .)" | sha256sum | cut -c1-8   # rode na raiz do projeto
```

**Mudando um projeto de lugar.** Quando uma sessão com persona começa, ou você escreve o seu próprio arquivo do projeto com
`rein context edit`, o rein grava `projects/<key>/project.json` com o nome do projeto, o caminho da raiz e a
URL do `origin` (sem esquema, credenciais nem `.git`). É esse arquivo, e não o
hash, que passa a decidir a chave daquele caminho. Se você inicia o rein num caminho novo cujo `origin` coincide com o de um projeto
cuja pasta sumiu, ele pergunta uma vez, `Este é o projeto que ficava em <path>?`: sim mantém a chave antiga e os
arquivos dela, não começa uma nova. Sem terminal, e nas sessões de uma equipe, ele nunca pergunta: usa uma chave nova
e imprime a antiga. Um segundo clone, com o primeiro ainda lá, sempre recebe a sua própria chave. Fora do git, uma
pasta que mudou de lugar não é reconhecida.

`rein context link <key>`, rodado no projeto, aponta-o para uma chave existente (uma pasta em `projects/`): os
arquivos dela passam a ser usados daí em diante, aqui e não mais onde estavam. Uma chave cuja pasta ainda existe é recusada.
As sessões que já estão rodando mantêm o que tinham ao começar.

## Contexto vindo do repositório

> Como uma persona do projeto, o `.rein/personas/en` são instruções vindas do repositório. Em repositórios em que você
> não confia, confira-o ou use `--safe`.

Na primeira vez que você abre uma sessão ou inicia uma equipe em que o `all.md` ou o arquivo de uma persona em `.rein/personas/en/` tem
conteúdo que o rein ainda não mostrou a você, ele avisa (`O repositório acrescenta o contexto de projeto …`) e registra isso no
`project.json`, então trocar de worktree não repete o aviso. Ele não interrompe a sessão.

Uma sessão [isolada](isolation.md), que é o padrão, recebe os arquivos de contexto deste projeto. Os seus arquivos para
todos os projetos ficam de fora até você trazê-los, por exemplo com `rein bring add instructions all.md`.

## Preparação do projeto, numa equipe

A líder de uma equipe nunca escreve contexto (ADR 0015). Contexto é o que toda sessão seguinte lê, então você o aprova
num terminal seu, numa sessão guiada: `rein context new` (abaixo) ou [a oferta quando uma equipe
começa](#a-oferta-quando-uma-equipe-começa). Enquanto nem a sua pasta do projeto nem o `.rein/personas/en/` têm um
`all.md` ou um arquivo de persona com conteúdo, a líder diz uma vez, em palavras simples, que `rein context new all` o prepara, e
segue com o seu pedido. Quando as sessões daqui já carregam algum contexto, a líder avisa quando uma linha parece velha ou errada,
ou um erro se repete, e como atualizar (`rein context new <persona>`, ou a escolha de atualizar o contexto ao retomar a
equipe). Ela reinicia os membros que uma mudança afeta, quando estiverem ociosos. Membros, sessões avulsas (`rein
--lead` incluído) e um projeto que o rein toma por um projeto movido (acima) não recebem o aviso. `rein context decline`, que você
pode rodar por conta própria, evita que o rein ofereça a preparação quando uma equipe começa; `rein context decline --undo` desfaz isso.

`new`, `edit`, `promote`, `link`, `decline` e a revisão (e `rein persona new`) recusam dentro de uma sessão do Claude Code, o atalho `!` incluído, e sem
terminal: uma sessão da líder poderia, senão, mudar o que toda sessão seguinte lê. Rode-os de outro terminal.
Isso para um agente confuso, não um hostil; o rein também avisa no próximo início quando um arquivo de contexto mudou fora
do rein.

## A oferta quando uma equipe começa

Quando você inicia uma equipe num terminal, num projeto sem contexto e em que você não recusou, o rein pergunta antes de
começar qualquer coisa: diz numa linha o que é o contexto e o que um sim faz, e então pergunta "Este projeto ainda não
tem contexto. Preparar agora?" A resposta padrão é não.

- **Sim** pergunta, uma vez, se o git deve acompanhar o `.rein/` (a mesma escolha do `rein project store`; não deixa os
  arquivos só nesta máquina) e depois roda uma sessão guiada, como a do `rein context new`, para `all`, a líder e as
  personas da equipe. Você revisa como descrito acima, e a equipe começa depois dela. Uma sessão que termina com erro ou
  por sinal não inicia a equipe.
- **Não** registra a recusa e diz como desfazê-la (`rein context decline --undo`), então a próxima equipe começa sem
  perguntar. Um `rein context new` posterior que termina bem e mantém algo também desfaz o não.
- Uma sessão em que você não mantém nada conta como um não, e o rein avisa.

O rein não pergunta com `--print-cmd` nem sem terminal.

### Atualizar o contexto ao retomar

`rein team resume --context`, e a escolha "Retomar e atualizar o contexto antes" no menu de equipes, rodam a mesma sessão
guiada para a líder e as personas da equipe, revisam e depois retomam. Um `rein team resume` simples não pergunta nada
novo. Depois da revisão:

- **A equipe está parada:** o rein diz quais arquivos foram mantidos e segue com a retomada.
- **Há membros ativos:** o rein pergunta uma vez se reinicia agora os ociosos (o código do `rein team refresh`). Um membro
  ocupado fica como está, e o rein diz para rodar `rein team refresh <membro>` quando ele estiver ocioso.
- **A líder ainda roda**, num terminal ou no tmux: este comando não a reinicia. Digite [`/restart`](hub.md#restart)
  nela. Fechar o terminal não para uma líder que roda no tmux.

`--context` precisa de um terminal, roda na pasta da própria equipe e não combina com `--print-cmd`.

## Contexto desatualizado

Uma sessão em execução mantém o contexto com que começou. Cada sessão de uma equipe registra
quais arquivos carregou; quando eles passam a diferir dos arquivos no disco, o `rein team status` diz o nome dela,
com o comando que a reinicia, e o [hub do rein](hub.md#acompanhando-a-equipe-o-hub-do-rein) coloca um `!` ao lado do nome dela. Uma sessão que começa
ou é retomada carrega os arquivos atuais: os membros por meio de `rein team refresh` (abaixo), e a líder depois que você digita
[`/restart`](hub.md#restart) nela.

## Reiniciar os membros

`rein team refresh` reinicia membros para que carreguem os arquivos atuais, cada um
retomando a própria conversa:

```sh
rein team refresh developer-01         # pelo nome do membro (ou pela persona, quando só um membro a tem)
rein team refresh developer reviewer   # vários
rein team refresh --all                # todo membro ativo
rein team refresh developer --force    # mesmo enquanto trabalha, o que o interrompe
```

O rein não reinicia um membro no [opencode](opencode.md): para dar o contexto novo a ele, tire-o e adicione um novo.

- Só reinicia um membro que está ocioso, ou cujo programa terminou. Qualquer outro é recusado
  (`developer-01 está ocupado: tente de novo quando ele estiver ocioso.`) e os demais ainda reiniciam; `--force` o reinicia.
- Se um membro está parado mas não consegue iniciar de novo, o `rein team resume` o traz de volta, e os membros
  depois dele não são tentados, para que um tmux quebrado não pare todos.
- A primeira mensagem do membro reiniciado diz que o rein o reiniciou com as configurações e o contexto do
  projeto atuais, e quais arquivos de contexto ele tem; ele espera por trabalho em vez de continuar por conta própria.
- Um membro que não está rodando é deixado em paz, já que o `rein team resume` o inicia com os arquivos atuais.
  Um membro removido não pode ser reiniciado, e o `--all` o pula.
- A líder não é reiniciada. Ela pega os arquivos novos quando inicia de novo: digite [`/restart`](hub.md#restart) nela.
- É preciso um Claude Code capaz de compor de novo o prompt de uma sessão retomada (`--system-prompt-snapshot`);
  com um mais antigo, nada é reiniciado.
- Um reinício faz o membro perder o cache do prompt: a próxima requisição dele grava a conversa inteira no cache
  de novo, o que, numa conversa longa, é o maior custo. Reinicie os membros cujos arquivos mudaram, não todos.
