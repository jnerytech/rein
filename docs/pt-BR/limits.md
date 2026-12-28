# Limites

[← rein](README.md) · [English](../en/limits.md)

**Nesta página**

- [O limite de cota](#o-limite-de-cota)
- [O limite de chamadas ao modelo em um turno](#o-limite-de-chamadas-ao-modelo-em-um-turno)

Uma equipe pode gastar a sua conta depressa, e um modelo pode entrar em loop dentro de um só pedido. O rein tem um
limite para cada caso: o de cota, que você liga com `--quota`, e o de chamadas ao modelo, ligado por padrão.

## O limite de cota

Uma assinatura tem uma parte de uso para cada janela de tempo: as últimas 5 horas (`5h`) e os últimos 7 dias (`7d`).
Uma equipe pode gastá-la rápido. `--quota` dá à equipe um limite para cada janela, em porcentagem da parte:
`5h=80,7d=60` para um por janela, ou `80` para as duas. O rein mede o uso enquanto a equipe trabalha e diz onde
ela está, pede aos membros que salvem o trabalho quando a equipe chega perto do limite, e para a equipe antes de ela chegar nele.
Uma conta paga por uso não tem janela: dê a ela [um limite em dólares](#um-limite-em-dólares).

```sh
rein team --members developer,reviewer --quota 5h=80,7d=60
rein team quota
rein team quota --limit 5h=70
```

Quando uma equipe começa sem limite num plano do claude.ai, uma linha diz como pôr um; com uma chave de API da Anthropic, a
linha sugere um limite em dólares. Ela some de vez depois que você põe um limite em qualquer equipe.

- **Degraus.** Abaixo de cada limite ficam três degraus: um aviso 10 pontos abaixo, um ponto de salvamento 5 abaixo e uma parada
  2 abaixo (80 dá 70, 75 e 78). `--quota-margins 10,5,2` muda as distâncias; `--quota-margins 7d=15,8,3` muda uma janela.
  `--quota-resume auto|manual` diz o que vem depois de uma parada: `auto` (o padrão) retoma sozinha quando a janela renova, e `manual` espera o `--continue` (os dois abaixo).
- **Como mede.** Cada sessão mostra uma linha de status que guarda os números que o Claude Code entrega (a parte de
  cada janela e quando ela zera) num arquivo da pasta da run da equipe. Ela mostra `cota 5h 62/80 · 7d 31/60`,
  ou a sua própria linha de status, quando a pasta do Claude Code da equipe tem uma. A linha de status do projeto fica desligada enquanto o limite estiver ligado,
  e o rein avisa na partida. Uma equipe sem limite não tem linha de status nossa, nem arquivo, nem configuração.
  No Windows nativo a linha começa pelo `node` do seu `PATH`, para o Git Bash e o PowerShell lerem a linha do mesmo jeito.
  Uma equipe com limite não começa nem retoma quando o caminho do rein, da pasta de estado dele ou da pasta do Claude Code
  tem uma aspa ou um caractere de controle. Sem o Git Bash, a sua própria linha de status não aparece; o medidor continua medindo.
- **O nível da equipe** é o mais alto entre as janelas, pela leitura mais alta dos últimos dez minutos. O nível
  mostrado do ponto de salvamento para cima é guardado: ele não desce porque uma leitura atrasou ou faltou, nem quando a janela zera, só quando você
  segue (`--continue`) ou muda o limite ou as margens. Uma janela que sobe rápido conta dois minutos adiante.
  O nível de aviso desce pelos números.
  `rein team status` mostra a linha, e `rein team quota` mostra cada janela, seus degraus e os arquivos que ignorou.
- **Avisos.** Cada processo do rein da equipe (o da líder e o de cada membro) confere as leituras a cada 15 segundos.
  Quando o nível sobe (aviso, ponto de salvamento, parada), o painel tmux da líder mostra uma mensagem, uma vez por nível (só quando a líder roda dentro do tmux; senão, veja o `status` e o hub).
  Depois de 10 minutos sem leitura nova, ele avisa uma vez: o limite não está sendo medido. `rein team status` nomeia um
  processo que parou de conferir, e `rein team resume` diz o nível em que a equipe está quando não está dentro do limite.
- **O ponto de salvamento.** No nível de ponto de salvamento um hook (`PostToolBatch`, nas configurações de cada sessão) diz à líder e a cada membro, uma vez em cada trecho desse nível, que escreva o que
  fez, o que falta e onde parou em `<run>/quota/checkpoints/<membro>.md` (`lead.md` para a líder), e que pare. Quando a líder e todos os membros
  estão ociosos com um ponto de salvamento mais novo que o nível (quem já estava ocioso conta), a equipe fica `checkpointed` (trabalho salvo): fica
  parada até você seguir. Uma líder sem a sessão aberta não é esperada. Os membros no opencode também não: um limite da sua conta do Claude não os para.
  `rein team quota` mostra os primeiros 500 caracteres de cada ponto de salvamento; só você os lê, nenhum modelo os recebe.
- **A parada.** No nível de parada o mesmo hook encerra o turno de cada membro no próximo lote de chamadas ao modelo. Dois minutos depois, o
  processo da líder fecha as sessões dos membros que ainda trabalham, e encerra um membro no opencode que ficou travado com a sessão
  fechada ([opencode](opencode.md)). O hook lê um arquivo pequeno, `<run>/quota/state.json`, que todo processo do rein
  mantém; um arquivo apagado ou editado é escrito de novo e `rein team quota` avisa. Os membros têm negado editá-lo e rodar `rein team quota` (regras de permissão); o que vale é que uma sessão não afrouxa o limite, e um arquivo alterado é escrito de novo.
  Uma equipe com `disableAllHooks` nas suas configurações (as suas, as do projeto ou as gerenciadas) não começa nem retoma com limite: os hooks é que a param.
- **Seguir.** `rein team quota --continue` (de outro terminal: o atalho `!` do Claude Code não serve para ele) acorda os membros:
  o processo de cada um digita uma linha fixa na sua própria sessão ociosa. Do nível de parada, toda janela precisa estar abaixo da sua linha de ponto de salvamento,
  ou o comando diz qual não está (`--limit 7d=70 --continue` sobe o limite e segue junto). Dos níveis de ponto de salvamento a equipe continua `checkpointed`.
  Uma mudança do limite ou das margens que baixa o nível segue do mesmo jeito, e o `--off` também. A líder não é acordada: você está lá.
- **Retomada sozinha.** Por padrão (`--resume auto`) a equipe segue quando as janelas que a pararam são renovadas, sem ninguém por perto. O processo da
  líder faz isso (o de um membro, se o da líder não está conferindo: um minuto em silêncio, ou aberta antes de a equipe ter limite) quando tudo vale: toda janela no nível de ponto de salvamento ou acima foi renovada;
  a espera da parada até a última renovação é de no máximo `--max-wait-hours` (6; exatamente 6 retoma); houve menos de `--max-resumes` (2) retomadas automáticas;
  a última foi há mais de 30 minutos; há um processo do rein de pé. O aviso da parada diz "retoma às 14:10" ou "continua parada: a espera pela renovação é maior que
  --max-wait-hours". A primeira leitura depois da renovação não vale como zero: uma equipe ainda alta para de novo, e isso conta como retomada. Uma equipe que você parou com
  `rein team stop` não volta assim: na renovação o nível dela baixa, para uma líder que você deixou aberta, e nenhum membro é iniciado nem acordado. `rein team resume`
  a traz de volta. Se uma condição falha,
  nada libera a equipe: o nível fica, o hook segue barrando, e o aviso no painel, `rein team status` e `rein team quota` dizem qual (retomada manual, retomadas
  acabaram, menos de 30 minutos, espera longa), ou que a janela zerou e nenhum processo do rein retomou a equipe. Só `--continue` (ou `--off`) a libera; uma pessoa num terminal que rode `--continue`, novo limite ou `--resume` zera a conta das retomadas automáticas
  (de dentro de uma sessão do Claude Code ou sem terminal nenhum limite de uma equipe retida muda, e `--resume manual` é gravado com a conta mantida, então nenhuma sessão renova as retomadas).
  `--resume manual` e `--off` também param a espera. Os membros com a sessão fechada (o freio duro, uma reinicialização) são iniciados pelo processo da líder, como o
  `rein team resume` faz, também quando foi o processo de um membro que retomou a equipe; se isso fizesse uma pergunta (a conta, a rede, uma pasta a confiar), ele não inicia ninguém e diz para rodar `rein team resume`.
  Sem uma líder conferindo, o aviso da retomada diz o nome dos membros que continuam fechados e pede `rein team resume`.
  Se a caixa de entrada de um membro não está vazia ou o modo do editor é vim, a linha que o acorda não é digitada (o texto de uma pessoa nunca se mistura com ela):
  o membro fica ocioso e a equipe não fica parada, mas nada fica em silêncio: `rein team status` e `rein team quota` dizem "membro não acordado: <membro>: a caixa de entrada dele não está vazia" (ou modo vim, janela fechada, ou linha digitada mas não enviada) com a hora, e
  o painel da líder avisa uma vez por membro e por acordar, com o que rodar: `rein team attach <membro>` e digitar lá, ou `rein team quota --continue` para tentar de novo.
- **No menu.** O menu de nova equipe tem o limite nas opções avançadas (`5h=80,7d=60`, `usd=20`; vazio para nenhum). O menu de uma equipe a retomar mostra
  "Seguir depois da parada por cota" enquanto a equipe está retida, que é `rein team quota --continue`.
  O hub mostra `equipe 5h 44/80% · 7d 37/60% · $4.10/$20` na linha de cima, no nível de parada quando a janela zera e, depois disso, por que a equipe continua presa.
- **Mudar.** `rein team quota [<run>]` aceita `--limit`, `--margins`, `--resume`, `--max-resumes`,
  `--max-wait-hours`, `--off` e `--continue`. Uma sessão do Claude Code, ou um comando sem terminal para responder, pode apertar o limite mas
  não afrouxá-lo (limite maior, janela sem limite, margens menores, mais retomadas, `--off`, `--continue`): rode esses você mesmo, num terminal.
  Com a equipe retida (nível de ponto de salvamento ou de parada), não muda limite nem margem de jeito nenhum, nem para apertar: um nível retido só
  fica sob os valores em que foi atingido, então outro valor pode soltar a equipe.
  Um limite dado a uma equipe que não tinha vale quando as sessões reiniciam: `rein team refresh --all`, e `rein team resume` para a líder.
- **Contas.** As partes vêm com uma conta de assinatura (claude.ai). Uma conta com chave de API não dá nenhuma: um
  limite por janela mostra `ainda sem leitura` ali. Use um limite em dólares.
- **Um arquivo de equipe** pode ter o mesmo num objeto `quota`: `"quota": { "limits": { "5h": 80, "7d": 60 }, "margins": [10, 5, 2] }`.
  A partida mostra os limites em vigor antes de abrir uma sessão. Em dólares: `"quota": { "usd": 20 }`.

### Um limite em dólares

**O que ele não é.** É uma estimativa a preço de tabela, não uma fatura, e não é um teto rígido: as chamadas em andamento
terminam e são pagas, então a equipe pode passar do valor. Para um teto rígido, defina um limite de gasto no provedor.

```sh
rein team --members developer,reviewer --quota usd=20
rein team quota --limit usd=40     # uma equipe rodando
rein team quota --limit usd=       # tira o limite
```

- **O valor.** De 1 a 100000 dólares, com no máximo duas casas e ponto (`20.50`). Sozinho ou junto das janelas
  (`--quota 5h=80,usd=20`); `--quota 80` sozinho continua valendo só para as duas janelas.
- **Degraus.** Os mesmos três, em porcentagem do valor: de $20, aviso em $18, ponto de salvamento em $19 e parada em
  $19.60. `--quota-margins usd=30,20,10` os muda na partida, `--margins usd=30,20,10` numa equipe rodando. Abaixo de $10,
  use margens maiores: 2% é menos que uma chamada longa.
- **Sem renovação.** Uma parada fica até você subir o valor ou tirá-lo, de um terminal seu:
  `rein team quota --limit usd=40 --continue`. `--resume auto` não vale aqui. Quando uma mudança sua deixa a equipe sem
  nada que a retenha, os membros seguem, e o comando avisa. Um valor novo abaixo da linha de parada, mas não abaixo da
  linha de ponto de salvamento, mantém a equipe retida. Um valor cuja linha de parada já foi gasta é recusado.
- **O que é contado.** O que cada sessão da equipe custou, como o programa dela informa, inteiro, desde o começo dela:
  sessões do Claude Code e membros no opencode, os agentes auxiliares deles e os membros que você removeu.
- **O que não é contado.** Uma sessão num plano claude.ai, onde ninguém paga por uso (limite-a com `5h=80`); um modelo sem
  preço conhecido (um gateway da API da OpenAI, um modelo local); uma sessão aberta desde antes do limite, até reiniciar;
  um arquivo de gasto cheio ou ilegível. O `rein team quota` diz quem ficou de fora e por quê. Um `+` depois da soma
  (`$4.10+/$20`) diz que o rein sabe que falta parte do gasto: um modelo sem preço conhecido, uma sessão que não mostra
  valor (abaixo) ou um arquivo de gasto cheio ou ilegível. Uma sessão num plano claude.ai não põe o `+`. Por um gateway,
  com desconto ou preços da empresa, o valor pode ficar longe da fatura.
- **Uma sessão que não mostra valor.** Quando uma já teve um turno e o rein continua sem ver valor dela, um minuto e
  meio depois o `rein team status` e o `rein team quota` dizem `contagem incompleta` com o nome, a soma leva o `+`, e o
  painel da líder e a líder são avisados uma vez. A equipe não para por isso, então ela pode gastar mais que o limite:
  veja por que aquela sessão não tem linha de status (hooks ou linha de status desligados, ou uma sessão aberta desde
  antes do limite).
  Um valor que para de chegar também é percebido, e o nome sai quando ele volta: uma sessão do Claude Code que roda
  ferramentas duas vezes sem um valor novo da linha de status, ou um membro no opencode cujo custo não é lido por três
  minutos. Depois de `/clear` o nome fica, pois o que a sessão antiga não mostrou se perdeu. Não são percebidos: um turno
  sem chamada de ferramenta depois que a linha de status morreu, uma sessão que também tenha os ganchos desligados, uma que
  nunca mostrou valor ao lado de outra anterior que mostrou, e um membro cujo próprio processo travou. O limite é um freio
  contra surpresas, não um muro contra um membro que escreva números falsos. Enquanto a visão de transcrição do Claude Code (ctrl+o) está aberta, a linha de status não é
  desenhada, então esse gasto não é contado e a sessão é apontada; volta ao normal quando a visão é fechada.
- **Uma alta rápida.** Uma soma que sobe depressa é contada dois minutos à frente, então a parada pode vir um pouco antes
  do valor, e pode não sobrar tempo para pedir às sessões que salvem. O que está nas worktrees delas continua lá.
- **Uma equipe rodando.** O primeiro valor em dólares é medido depois que as sessões reiniciam, mesmo junto de um limite
  por janela: `rein team refresh --all`, e `rein team resume` para a líder.
- **Onde você vê.** `rein team status` mostra cada limite, o que já foi usado dele e o nível; num pipe, `quota: 5h 44/80 · $4.10/$20 (aviso)`. Com um limite só em dólares, a linha
  de status de uma sessão é a sua, ou vazia.

## O limite de chamadas ao modelo em um turno

Um modelo pode entrar em laço dentro de um único prompt: a mesma chamada, a mesma falha, por centenas de chamadas, e nenhum turno termina.
Cada sessão de uma equipe conta as chamadas ao modelo (as rodadas do agente) do turno em que está (turno é o que um prompt começa), e o rein age em dois números.
Um lote de ferramentas em paralelo é uma chamada só, e as chamadas de subagentes não contam:

- **Aviso, em 100 chamadas.** A sessão é avisada uma vez, naquele turno, para conferir se não está em laço.
- **Parada, em 200 chamadas.** Um **membro** é mandado, com as palavras fixas do rein, parar e escrever à líder (`SendMessage`) o que tentou, o que falhou e por que
  acha que está preso, e não repetir a mesma abordagem. No resto do turno só mensagens passam; qualquer outra chamada encerra o turno.
  A líder recebe a mensagem como qualquer outra e decide: outra abordagem, outro membro ou uma pergunta a você.
  O rein também avisa uma vez no painel da líder, caso o membro não consiga escrever. A **líder** (que não tem ninguém acima) encerra o turno na hora,
  com as palavras "pare e diga ao usuário o que tentou e por que está presa"; mande uma mensagem para ela seguir.
- **Um turno novo conta do zero.** Ninguém precisa liberar um membro nem a líder.
- **Três paradas seguidas** do mesmo membro, sem um turno no meio que ficou abaixo da parada, o põem em pausa: no turno seguinte o primeiro lote de chamadas que não seja só de mensagens encerra o turno, então ele só pode escrever
  à líder. O painel, o `rein team status` e o hub avisam você, para ver o que ele está fazendo. O turno depois desse é livre.
- **Ver.** `rein team status` e `rein team calls` mostram os números e quem passou da parada; a linha de cima do hub os nomeia
  (`chamadas ao modelo dev-01 passou da parada · dev-02 em pausa`).
- **Mudar.** `rein team calls [<run>] --max-model-calls warn=100,stop=200` (um número sozinho muda só ele), `off` para desligar,
  ou `--max-model-calls` ao iniciar a equipe; um arquivo de equipe guarda `"modelCalls": { "warn": 100, "stop": 200 }` ou `{ "off": true }`. Uma sessão do Claude Code, ou um comando
  sem terminal para responder, pode apertar o limite mas não afrouxá-lo (um número maior, `off`): rode esses você mesmo num terminal.
  O limite vale nas sessões que já estão abertas, a partir do próximo lote de chamadas.
- **À parte da cota.** Os dois limites são independentes: um nunca libera o outro. Um membro parado pela cota não é
  liberado por um turno novo, e um membro acima da parada de chamadas não é parado pela cota.
- **O limite do hook.** Os contadores são arquivos do rein. As configurações de um membro o proíbem de editá-los e de rodar `rein team calls`,
  mas uma regra de negação não é um muro: ela detém um agente confuso, não um decidido a contorná-la.
