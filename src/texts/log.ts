/** The texts of `rein log` and `rein report` in a terminal (ADR 0035). The report itself is in English. */
export const logEn = {
  log: {
    on: (folder: string): string => `rein keeps a log of what it does, in ${folder}. Turn it off with: rein log off rein`,
    off: 'rein keeps no log. Turn it on with: rein log on rein',
    claudeOn: (folder: string): string => `Claude Code writes a debug log of each session rein starts, in ${folder}. Turn it off with: rein log off claude`,
    claudeOff: 'Claude Code writes no debug log. Turn it on with: rein log on claude',
    claudeHolds: 'It holds what hooks print, so the notes and facts of the project, what MCP servers print as errors, and paths: do not send it as it is.',
    offByVariable: 'REIN_LOG=0 is set, so rein keeps no log here.',
    notKept: {
      link: 'rein: no log is kept: .rein or .rein/logs is a link, or not a folder.',
      tracked: 'rein: no log is kept: git tracks files of .rein/logs. Take them out with: git rm -r --cached .rein/logs',
      rules: 'rein: no log is kept: .rein/logs/.gitignore lets git see the logs. It should hold a line with * and none with !.',
    },
    size: (kilobytes: number): string => `In use now: ${kilobytes} KB.`,
    holds: 'It holds command names, versions, the terminal and errors by name: no prompt, path, name or file content. Nothing is sent.',
    kept: (days: number, megabytes: number): string => `Kept ${days} days, at most ${megabytes} MB in all.`,
    written: 'rein wrote the report to:',
    days: (days: string): string => `Days: ${days}`,
    lines: (count: number, kinds: string): string => {
      const listed = kinds ? `: ${kinds}` : '';
      return `${count} ${count === 1 ? 'line' : 'lines'} of the log${listed}`;
    },
    dropped: (count: number): string => `${count} left out: not what rein writes.`,
    claudeTaken: (lines: number, sessions: number): string => `Of Claude Code's debug logs: ${lines} known lines of ${sessions} sessions, with no text of theirs.`,
    read: 'Read it before you send it. rein sent nothing.',
    public: 'An issue on GitHub is public for good.',
  },
};

export const logPt: typeof logEn = {
  log: {
    on: (folder) => `O rein guarda um log do que faz, em ${folder}. Para desligar: rein log off rein`,
    off: 'O rein não guarda log. Para ligar: rein log on rein',
    claudeOn: (folder) => `O Claude Code grava um log de depuração de cada sessão que o rein abre, em ${folder}. Para desligar: rein log off claude`,
    claudeOff: 'O Claude Code não grava log de depuração. Para ligar: rein log on claude',
    claudeHolds: 'Ele tem o que os hooks imprimem, ou seja, as notas e os fatos do projeto, o que os servidores MCP imprimem como erro, e caminhos: não o envie como está.',
    offByVariable: 'REIN_LOG=0 está definida, então o rein não guarda log aqui.',
    notKept: {
      link: 'rein: nenhum log é guardado: .rein ou .rein/logs é um link, ou não é uma pasta.',
      tracked: 'rein: nenhum log é guardado: o git rastreia arquivos de .rein/logs. Tire-os com: git rm -r --cached .rein/logs',
      rules: 'rein: nenhum log é guardado: .rein/logs/.gitignore deixa o git ver os logs. Ele precisa ter uma linha com * e nenhuma com !.',
    },
    size: (kilobytes) => `Em uso agora: ${kilobytes} KB.`,
    holds: 'Ele tem nomes de comandos, versões, o terminal e os erros pelo nome: nenhum prompt, caminho, nome ou conteúdo de arquivo. Nada é enviado.',
    kept: (days, megabytes) => `Guardado por ${days} dias, no máximo ${megabytes} MB ao todo.`,
    written: 'O rein gravou o relatório em:',
    days: (days) => `Dias: ${days}`,
    lines: (count, kinds) => {
      const listed = kinds ? `: ${kinds}` : '';
      return `${count} ${count === 1 ? 'linha' : 'linhas'} do log${listed}`;
    },
    dropped: (count) => `${count} ficaram de fora: não são o que o rein escreve.`,
    claudeTaken: (lines, sessions) => `Dos logs de depuração do Claude Code: ${lines} linhas conhecidas de ${sessions} sessões, sem o texto delas.`,
    read: 'Leia antes de enviar. O rein não enviou nada.',
    public: 'Uma issue no GitHub fica pública para sempre.',
  },
};
