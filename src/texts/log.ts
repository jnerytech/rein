/** The texts of `rein log` and `rein report` in a terminal (ADR 0035). The report itself is in English. */
export const logEn = {
  log: {
    on: (folder: string): string => `rein keeps a log of what it does, in ${folder}. Turn it off with: rein log off`,
    off: 'rein keeps no log. Turn it on with: rein log on',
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
    lines: (count: number, kinds: string): string => `${count} ${count === 1 ? 'line' : 'lines'} of the log${kinds ? `: ${kinds}` : ''}`,
    dropped: (count: number): string => `${count} left out: not what rein writes.`,
    read: 'Read it before you send it. rein sent nothing.',
    public: 'An issue on GitHub is public for good.',
  },
};

export const logPt: typeof logEn = {
  log: {
    on: (folder) => `O rein guarda um log do que faz, em ${folder}. Para desligar: rein log off`,
    off: 'O rein não guarda log. Para ligar: rein log on',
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
    lines: (count, kinds) => `${count} ${count === 1 ? 'linha' : 'linhas'} do log${kinds ? `: ${kinds}` : ''}`,
    dropped: (count) => `${count} ficaram de fora: não são o que o rein escreve.`,
    read: 'Leia antes de enviar. O rein não enviou nada.',
    public: 'Uma issue no GitHub fica pública para sempre.',
  },
};
