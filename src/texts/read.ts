/** The texts of `rein read` in a terminal (ADR 0031). The page's own words are in `read/page-texts.ts`. */
export const readEn = {
  read: {
    nothing: 'Nothing to read: rein found no spec, research, note, instruction of a session, task board or ADR of this project.',
    written: (count: number): string => `rein wrote a page with ${count} ${count === 1 ? 'document' : 'documents'}:`,
    private: "It holds this project's notes. Do not share it: a copy has none of this file's protection.",
    windows: 'On Windows the file mode protects nothing.',
    open: 'Open the file in a browser.',
    snap: 'A browser installed as a snap cannot open a hidden folder. If yours does not open the file, copy it first:',
    scp: 'You are connected by SSH. To fetch it, on your own computer:',
    scpAddress: 'If that address does not reach this machine, use the name you connect with.',
    leftOut: (count: number): string => `Left out of the page (${count}):`,
    why: { key: 'looks like it holds a key', size: 'too large', count: 'past the limit of files', unreadable: 'not read (a link, or no access)' },
    refused: (path: string): string => `rein does not write the page: ${path} is a link, or not what rein would make there.`,
    translating: 'Another rein is translating the documents of this project. Nothing was sent.',
    /** Above a part of a translated document that is in English. */
    stayedEnglish: 'This part stayed in English.',
    /** Above a document the Markdown reader could not take. */
    asWritten: 'rein could not read this Markdown: here it is as written.',
  },
};

export const readPt: typeof readEn = {
  read: {
    nothing: 'Nada para ler: o rein não achou spec, pesquisa, nota, instrução de sessão, quadro de tarefas nem ADR deste projeto.',
    written: (count) => `O rein gravou uma página com ${count} ${count === 1 ? 'documento' : 'documentos'}:`,
    private: 'Ela tem as notas deste projeto. Não compartilhe: uma cópia não tem a proteção deste arquivo.',
    windows: 'No Windows, o modo do arquivo não protege nada.',
    open: 'Abra o arquivo num navegador.',
    snap: 'Um navegador instalado como snap não abre pasta oculta. Se o seu não abrir o arquivo, copie antes:',
    scp: 'Você está conectado por SSH. Para buscar o arquivo, no seu computador:',
    scpAddress: 'Se esse endereço não alcançar esta máquina, use o nome com que você se conecta.',
    leftOut: (count) => `Ficaram fora da página (${count}):`,
    why: { key: 'parece conter uma chave', size: 'grande demais', count: 'passou do limite de arquivos', unreadable: 'não lido (um link, ou sem acesso)' },
    refused: (path) => `O rein não grava a página: ${path} é um link, ou não é o que o rein criaria ali.`,
    translating: 'Outro rein já está traduzindo os documentos deste projeto. Nada foi enviado.',
    stayedEnglish: 'Este trecho ficou em inglês.',
    asWritten: 'O rein não conseguiu ler este Markdown: ele vai como foi escrito.',
  },
};
