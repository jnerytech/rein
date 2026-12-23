# O rein em outro programa de IA (MCP)

[← rein](README.md) · [English](../en/mcp.md)

**Nesta página**

- [O que é](#o-que-é)
- [Claude Desktop, com o rein no WSL](#claude-desktop-com-o-rein-no-wsl)
- [Claude Code](#claude-code)
- [O que o outro programa vê](#o-que-o-outro-programa-vê)
- [Quando rodar de novo](#quando-rodar-de-novo)
- [Se não iniciar](#se-não-iniciar)

## O que é

O `rein mcp` é um servidor do Model Context Protocol (MCP). Outro programa de IA, como o Claude Desktop ou o Claude Code,
inicia esse servidor e pergunta a ele sobre as suas [equipes](teams.md). Você não precisa rodá-lo.

Ele responde a três consultas:

| Consulta | O que devolve |
| --- | --- |
| `list_teams` | O nome de cada equipe, o nome da pasta do projeto, o estado, o número de membros e quando começou |
| `team_status` | A líder e cada membro: persona, estado, modelo, effort, branch, uso de contexto, custo estimado, o nível de cota e quando os números foram medidos |
| `read_board` | O board de tarefas da equipe |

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
`CLAUDE_CONFIG_DIR`, `REIN_CLAUDE_BIN`, `REIN_LANG`, `REIN_AUTOCOMPACT` e `CLAUDE_CODE_AUTO_COMPACT_WINDOW`. Nenhuma outra
variável entra, então nenhuma chave vai parar ali.

## Claude Code

```sh
rein mcp config --client claude-code
```

Ele imprime uma linha `claude mcp add`. Rode a linha: o servidor passa a existir em todas as pastas.
`claude mcp remove --scope user rein` o retira.

## O que o outro programa vê

- **Todas as equipes desta máquina,** e também as de projetos novos.
- O que ele lê vai para a empresa da conta que você usa naquele programa.
- **O board é texto livre.** O rein não garante que nenhum agente escreveu ali uma chave ou um caminho.
- `--only` limita aos projetos de uma pasta. Repita para mais de uma:

  ```sh
  rein mcp config --only ~/shop --only ~/bank
  ```

O rein nunca devolve chaves ou tokens, endereços de gateway, nomes de perfil, proxies, transcrições, prompts, contexto do
projeto, nomes de tmux ou de sessão, ids de processo ou caminhos completos. O texto de um board é a única coisa que ele
entrega como foi escrita.

Limites do que ele consegue ver:

- Uma equipe cuja pasta do Claude Code (`CLAUDE_CONFIG_DIR`) não é a da configuração impressa aparece como parada.
- `TMUX_TMPDIR` não vai para a configuração. Se você a define, o servidor não acha as suas sessões do tmux, e os membros
  de uma equipe aparecem como parados.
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
