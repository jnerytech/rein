# O rein em outro programa de IA (MCP)

[← rein](README.md) · [English](../en/mcp.md)

Avançado: você não precisa desta página para usar uma equipe.

**Nesta página**

- [O que é](#o-que-é)
- [Claude Desktop, com o rein no WSL](#claude-desktop-com-o-rein-no-wsl)
- [Claude Code](#claude-code)
- [Personas](#personas)
- [O que o outro programa vê](#o-que-o-outro-programa-vê)
- [Quando rodar de novo](#quando-rodar-de-novo)
- [Se não iniciar](#se-não-iniciar)

## O que é

O `rein mcp` é um servidor do Model Context Protocol (MCP). Outro programa de IA, como o Claude Desktop ou o Claude Code,
inicia esse servidor, pergunta a ele sobre as suas [equipes](teams.md) e recebe dele as suas personas. Você não precisa
rodá-lo.

Ele responde a cinco consultas:

| Consulta | O que devolve |
| --- | --- |
| `list_teams` | O nome de cada equipe, o nome da pasta do projeto, o estado, o número de membros e quando começou |
| `team_status` | A líder e cada membro: persona, estado, modelo, effort, branch, uso de contexto, custo estimado, o nível de cota e quando os números foram medidos |
| `read_board` | O board de tarefas da equipe |
| `list_personas` | O nome e a descrição de cada persona, se é do rein ou sua, e os idiomas |
| `read_persona` | O texto de uma persona |

As horas vêm no horário local desta máquina, com a diferença para o UTC. A `team_status` também diz o que significa cada
estado da resposta: uma sessão `waiting` com `waitingFor: person` espera por você, num pedido de permissão ou numa
pergunta no terminal dela.

Ele só lê. Ainda não tem ações: não manda mensagem a uma equipe, não a encerra e não a inicia.

## Claude Desktop, com o rein no WSL

1. Abra um terminal normal do WSL, e não um de dentro de uma sessão do Claude Code, que acrescenta pastas próprias ao `PATH`. Rode:

   ```sh
   rein mcp config
   ```

   Ele imprime um bloco de JSON. Em volta, diz o que deixou fora do `PATH` e quais `git`, `claude` e `tmux` serão usados.
2. No Claude Desktop, abra **Settings**, **Developer**, **Edit Config**. O arquivo é
   `%APPDATA%\Claude\claude_desktop_config.json`.
3. Cole o bloco. Se o arquivo já tiver `mcpServers`, acrescente só a entrada `rein` dentro dele.
4. Feche o Claude Desktop por completo, abra de novo e peça para ele listar as suas equipes do rein.

O bloco tem este formato. Cole o que o comando imprimir, não este:

```json
{
  "mcpServers": {
    "rein": {
      "command": "wsl.exe",
      "args": ["-d", "Ubuntu", "--exec", "/usr/bin/env", "PATH=...", "/path/to/node", "/path/to/cli.js", "mcp"]
    }
  }
}
```

No macOS e no Linux o comando é `/usr/bin/env`, sem `wsl.exe`. O Windows nativo ainda não funciona.

**O que vai para o arquivo.** O `wsl.exe` não lê os arquivos do seu shell, então o bloco leva um `PATH`. Ele fica gravado
ali, e `git`, `tmux` e `claude` são procurados nele, por isso o rein deixa de fora toda pasta que não é um caminho completo,
fica em um `node_modules`, fica em um projeto (o repositório em que você está, os projetos que o rein conhece, a pasta de
estado do rein) ou pode ser alterada por outros usuários. As pastas do Windows em `/mnt/c` ficam de fora por esse último
motivo. Além do `PATH`, só entram estas variáveis, quando definidas: `XDG_STATE_HOME`, `XDG_CONFIG_HOME`,
`CLAUDE_CONFIG_DIR`, `TMUX_TMPDIR`, `REIN_CLAUDE_BIN`, `REIN_LANG`, `REIN_AUTOCOMPACT` e `CLAUDE_CODE_AUTO_COMPACT_WINDOW`. Nenhuma outra
variável entra, então nenhuma chave vai parar ali.

## Claude Code

```sh
rein mcp config --client claude-code
```

Ele imprime uma linha `claude mcp add`. Rode a linha: o servidor passa a existir em todas as pastas.
`claude mcp remove --scope user rein` o retira.

**Permissões.** No modo de permissão padrão, o Claude Code pergunta uma vez por cada ferramenta do rein em cada pasta;
escolha ali não ser perguntado de novo. O `claude -p` não tem como perguntar: ele recusa uma ferramenta que o
`--allowedTools` não nomeia, e mesmo assim termina como sucesso. Nomeie as que ele pode usar, depois da mensagem:

```sh
claude -p "How are my rein teams?" --allowedTools mcp__rein__list_teams,mcp__rein__team_status,mcp__rein__read_board
```

As consultas de personas são `mcp__rein__list_personas` e `mcp__rein__read_persona`.

## Personas

Com as duas consultas de personas você trabalha com uma persona do rein no outro programa, sem equipe e sem terminal. Cada
persona também é um prompt do servidor: escolha onde o programa lista os prompts dos servidores dele (no Claude Code,
digite `/mcp__rein__developer`). Ele aceita um `language` opcional, como `pt-BR`; sem ele, vale o `REIN_LANG`, como nos
outros comandos do rein, e senão o inglês.

- O texto é a persona escrita para uso sozinho: sem equipe, e onde ele daria o nome de uma pasta ou de um arquivo do rein,
  diz que aquilo não está disponível ali. O guia de como escrever specs, que a `pm` lê, vai no fim do texto dela.
- Como no rein, o texto termina com a regra de escrita e, em outro idioma que não o inglês, a linha que pede respostas
  naquele idioma. As personas do rein são escritas em inglês.
- Algumas delas, a researcher mais que todas, ainda falam em subagentes.
- Uma persona sua muito longa é cortada antes do que o rein acrescenta, para caber numa resposta de 40.000 caracteres. O
  texto avisa e diz o arquivo que tem o resto.

Ficam de fora:

- A `lead`, que só faz sentido com uma equipe.
- A `persona-creator`, que grava um arquivo onde o rein lê personas, um lugar que o outro programa talvez não alcance. Use
  `rein persona new`.
- As personas de um projeto, tanto as do repositório quanto as suas privadas para ele: o servidor não sabe em qual projeto
  você está trabalhando.
- Os seus complementos (um arquivo com o nome de uma persona do rein, ou `all`), que são contexto pessoal.

**As suas personas também vão para o outro programa,** com o texto, e portanto para a empresa da conta que você usa nele. Um
caminho, ou qualquer outra coisa que você escreveu numa delas, vai como você escreveu. `--only` não vale para personas: elas
são suas, não de um projeto.

Uma persona editada ou nova é lida na consulta seguinte. O menu de prompts é montado quando o programa se conecta, então uma
persona nova aparece ali na conexão seguinte. Um arquivo que o rein não carrega, como um link ou um sem cabeçalho, fica de
fora, e o servidor escreve `rein mcp: personas: refused` na saída de erro. Um arquivo ou uma pasta que ele não consegue ler,
por falta de permissão por exemplo, fica de fora sozinho: o servidor escreve `unreadable` no lugar de `refused`, e o
`list_personas` diz quantos são. O `rein --list` diz qual arquivo e por quê.

## O que o outro programa vê

- **Todas as equipes desta máquina,** e também as de projetos novos.
- O que ele lê vai para a empresa da conta que você usa naquele programa.
- **O board é texto livre.** O rein não garante que nenhum agente escreveu ali uma chave ou um caminho.
- `--only` limita aos projetos de uma pasta. Repita para mais de uma:

  ```sh
  rein mcp config --only ~/shop --only ~/bank
  ```

O rein nunca devolve chaves ou tokens, endereços de gateway, nomes de perfil, proxies, transcrições, os prompts das suas
sessões, contexto do projeto, nomes de tmux ou de sessão, ids de processo ou caminhos completos. O texto de um board e o
das suas personas é o que ele entrega como foi escrito, fora os caracteres que não aparecem.

Dois limites do que ele consegue ver:

- Uma equipe cuja pasta do Claude Code (`CLAUDE_CONFIG_DIR`) não é a da configuração impressa aparece como parada.
- O board é lido no lugar que o rein usa hoje para o projeto. Uma equipe que ficou com o board num lugar anterior, porque
  você moveu os arquivos do projeto e não a equipe, não tem board aqui.

## Quando rodar de novo

A configuração impressa guarda caminhos completos, e o rein nunca edita o arquivo do outro programa. Rode `rein mcp config`
de novo e cole o resultado depois de atualizar o Node, mover ou reinstalar o rein, instalar `git`, `claude` ou `tmux` em
outro lugar, ou mudar uma das variáveis acima. O `rein mcp config` avisa quando o rein, o `node`, o `git`, o `claude` ou o
`tmux` é, ou aponta para, um arquivo de um projeto ou que outros usuários podem alterar: quem o escreve decide o que o
programa executa. Com `npm link` para um clone, é quem pode alterar o clone.

## Se não iniciar

- Rode o comando impresso à mão, o `command` seguido de cada um dos `args`. Quando funciona, ele fica esperando entrada,
  então um erro aparece na hora. Ctrl+D encerra.
- Leia o log do programa. No Claude Desktop, procure os arquivos de log `mcp` em `%APPDATA%\Claude\logs` e em
  `%LOCALAPPDATA%\Claude\logs`: as páginas oficiais não concordam sobre a pasta. No Claude Code,
  `claude mcp get rein` mostra como ele está registrado.
- Uma consulta que falha responde com uma frase e um código, e o servidor escreve o código na saída de erro.
