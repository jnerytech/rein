/** The errors about context, personas, profiles, project, storage, memory and the editor, in both languages; `say.ts` makes them. The English is what a session reads. */

export const contextErrorsEn = {
  contextErrors: {
    /** A link in the way of a write, or a path that leads out of the folder it belongs to. */
    link: (path: string): string => `${path} is a symbolic link, and rein does not write through one. Nothing changed.`,
    leaves: (path: string, root: string, real: string): string => `${path} leaves ${root} (it is ${real}), and rein does not write there. Nothing changed.`,
    nothing: (problem: string): string => `${problem}. Nothing changed.`,
    /** The message of an unreadable file is the system's own, in English. */
    configUnread: (file: string, message: string): string => `${file}: ${message}; fix or delete it. Nothing changed.`,
    configNotJson: (file: string): string => `${file}: not valid JSON; fix or delete it. Nothing changed.`,
    configNotObject: (file: string): string => `${file}: not a JSON object; fix or delete it. Nothing changed.`,
    modes: (modes: string): string => `--mode must be one of: ${modes}.`,
    creatorMissing: (name: string): string => `The ${name} persona is not available.`,

    // Context files.
    contextControl: (path: string): string => `${path} has a control character; rename the folder`,
    promoteNone: (from: string): string => `Nothing to promote: there is no ${from}.`,
    promoteExists: (to: string, from: string): string => `${to} already exists: merge ${from} into it by hand. Nothing changed.`,
    movedProject: (path: string, key: string): string => `This looks like the project formerly at ${path}; to keep its context: rein context link ${key}`,
    insideSession: (command: string): string => `rein ${command} changes what later sessions read, so it does not run inside a Claude Code session. Run it in a terminal of your own. Nothing changed.`,
    needsTerminal: (command: string): string => `rein ${command} needs a terminal, to ask you before anything changes. Run it in one. Nothing changed.`,

    // The review after a session.
    notPlainFolder: (path: string): string => `${path} is not a plain folder, and rein keeps its copies there. Nothing changed.`,
    reviewPending: 'A review of an earlier session is pending: run rein context review first. Nothing changed.',
    notRegular: (path: string, kilobytes: number): string => `${path} is not a regular file of at most ${kilobytes} KB, so a session cannot be checked against it. Nothing changed.`,
    notReview: (file: string, dir: string): string => `${file} is not a review rein wrote; delete the folder ${dir} to leave it. Nothing changed.`,

    // Copies of the English files in another language.
    copyName: (name: string, kind: string): string => `${name} is not the name of a ${kind === 'context' ? 'context file' : 'persona'}. Nothing changed.`,
    copyLang: (lang: string): string => `${lang} is not a language a copy can be in. Nothing changed.`,
    copyOutside: (path: string, root: string): string => `${path} is outside ${root}, and rein does not write copies there. Nothing changed.`,

    // The editor of VISUAL or EDITOR.
    editorFailed: (editor: string): string => `the editor "${editor}" failed; check VISUAL and EDITOR`,
    noSystemRoot: 'SystemRoot is not set to a full path, so rein cannot find cmd.exe or Notepad.',
    editorQuote: (editor: string): string => `the editor "${editor}" has a quote that is not closed; check VISUAL and EDITOR`,
    editorFileControl: (file: string): string => `the path of the file has a control character, so no editor is started: ${file}`,
    editorControl: (editor: string): string => `the editor "${editor}" has a control character; check VISUAL and EDITOR`,
    editorMissing: (editor: string): string => `the editor "${editor}" was not found; in VISUAL or EDITOR, give a program in PATH or its full path, in double quotes if it has spaces`,
    editorBatch: (editor: string, file: string): string => `the editor "${editor}" is a batch file, which could read the % in ${file} as a variable: set VISUAL to an editor that is an .exe.`,

    // The name of a persona.
    personaName: (name: string): string => `"${name}" is not a persona name (lowercase letters, digits and hyphens, starting with a letter or digit)`,
    personaReserved: (name: string): string => `"${name}" is a command-line flag or a name rein uses, not a persona name`,
    personaBuiltIn: (name: string): string => `"${name}" is a rein persona; a file with its name adds to it: run \`rein context new ${name}\`, or use another name for a new persona`,

    // rein profile.
    oneOf: (flag: string, allowed: string): string => `${flag} must be one of: ${allowed}.`,
    flagValue: (flag: string): string => `${flag} needs a value.`,
    profileOption: (flag: string): string => `Unknown option ${flag} (see rein profile --help).`,
    profileName: 'A profile name is needed.',
    importFile: 'import needs a file.',
    profileTooMany: (command: string): string => `Too many arguments for rein profile ${command}.`,
    profileList: 'rein profile list takes no argument.',
    profileUse: 'rein profile use takes a name or --none, not both.',

    // The project's record.
    notRecord: (file: string): string => `${file}: not a project record; fix or delete it`,
    noProject: (key: string, folder: string): string => `No project "${key}" in ${folder}.`,
    projectTaken: (key: string, owner: string): string => `${key} belongs to ${owner}, which still exists; run it there, or move that folder first`,

    // rein memory.
    noteRead: (folder: string, why: string): string => `rein reads no note in ${folder}: ${why}.`,
    noteWrite: (folder: string, why: string): string => `rein writes no note in ${folder}: ${why}.`,
    notesProblem: {
      link: 'it is, or goes through, a link, or it is not a folder',
      tracked: 'git tracks files in it (with no team running, `rein project store external` keeps the notes outside the repository)',
      open: 'its .gitignore lets files into git',
    },
    noReview: 'No review to take back.',
    noReviewNamed: (named: string, ids: string): string => `No review ${named} to take back. There are: ${ids}.`,
    notInstalled: (why: string): string => `rein installs nothing here: ${why}.`,
    memorySkip: {
      'not-git': 'this folder is in no git repository',
      'user-folder': 'the .claude folder here is your own, for every project',
      external: "this project keeps rein's files outside the repository",
    },
    reviewModel: (profile: string): string => `The review asks for Sonnet, and profile ${profile} names no model for it.`,
    reviewKey: (host: string): string => `The review is not run: rein sees no key for ${host}, and claude would send your claude.ai login there.`,
  },
};

export const contextErrorsPt: typeof contextErrorsEn = {
  contextErrors: {
    link: (path) => `${path} é um link simbólico, e o rein não escreve através de um. Nada mudou.`,
    leaves: (path, root, real) => `${path} sai de ${root} (é ${real}), e o rein não escreve lá. Nada mudou.`,
    nothing: (problem) => `${problem}. Nada mudou.`,
    configUnread: (file, message) => `${file}: ${message}; corrija ou apague o arquivo. Nada mudou.`,
    configNotJson: (file) => `${file}: não é um JSON válido; corrija ou apague o arquivo. Nada mudou.`,
    configNotObject: (file) => `${file}: não é um objeto JSON; corrija ou apague o arquivo. Nada mudou.`,
    modes: (modes) => `--mode aceita um destes valores: ${modes}.`,
    creatorMissing: (name) => `A persona ${name} não está disponível.`,

    contextControl: (path) => `${path} tem um caractere de controle; renomeie a pasta`,
    promoteNone: (from) => `Nada a promover: ${from} não existe.`,
    promoteExists: (to, from) => `${to} já existe: junte ${from} a ele à mão. Nada mudou.`,
    movedProject: (path, key) => `Este parece ser o projeto que ficava em ${path}; para manter o contexto dele: rein context link ${key}`,
    insideSession: (command) => `rein ${command} muda o que as próximas sessões leem, então não roda dentro de uma sessão do Claude Code. Rode em um terminal seu. Nada mudou.`,
    needsTerminal: (command) => `rein ${command} precisa de um terminal, para perguntar antes de mudar algo. Rode em um. Nada mudou.`,

    notPlainFolder: (path) => `${path} não é uma pasta comum, e o rein guarda as cópias dele lá. Nada mudou.`,
    reviewPending: 'A revisão de uma sessão anterior está pendente: rode rein context review antes. Nada mudou.',
    notRegular: (path, kilobytes) => `${path} não é um arquivo comum de até ${kilobytes} KB, então não dá para comparar com ele o que uma sessão mudar. Nada mudou.`,
    notReview: (file, dir) => `${file} não é uma revisão que o rein escreveu; apague a pasta ${dir} para desistir dela. Nada mudou.`,

    copyName: (name, kind) => `${name} não é o nome de ${kind === 'context' ? 'um arquivo de contexto' : 'uma persona'}. Nada mudou.`,
    copyLang: (lang) => `${lang} não é um idioma em que uma cópia possa estar. Nada mudou.`,
    copyOutside: (path, root) => `${path} está fora de ${root}, e o rein não escreve cópias lá. Nada mudou.`,

    editorFailed: (editor) => `o editor "${editor}" falhou; confira VISUAL e EDITOR`,
    noSystemRoot: 'SystemRoot não está definida com um caminho completo, então o rein não consegue achar o cmd.exe nem o Bloco de Notas.',
    editorQuote: (editor) => `o editor "${editor}" tem uma aspa que não fecha; confira VISUAL e EDITOR`,
    editorFileControl: (file) => `o caminho do arquivo tem um caractere de controle, então nenhum editor é aberto: ${file}`,
    editorControl: (editor) => `o editor "${editor}" tem um caractere de controle; confira VISUAL e EDITOR`,
    editorMissing: (editor) => `o editor "${editor}" não foi encontrado; em VISUAL ou EDITOR, informe um programa do PATH ou o caminho completo dele, entre aspas duplas se tiver espaços`,
    editorBatch: (editor, file) => `o editor "${editor}" é um arquivo de lote, que poderia ler o % em ${file} como uma variável: defina VISUAL com um editor que seja um .exe.`,

    personaName: (name) => `"${name}" não é um nome de persona (letras minúsculas, dígitos e hifens, começando com letra ou dígito)`,
    personaReserved: (name) => `"${name}" é uma opção da linha de comando ou um nome que o rein usa, não um nome de persona`,
    personaBuiltIn: (name) => `"${name}" é uma persona do rein; um arquivo com o nome dela acrescenta a ela: rode \`rein context new ${name}\`, ou use outro nome para uma persona nova`,

    oneOf: (flag, allowed) => `${flag} aceita um destes valores: ${allowed}.`,
    flagValue: (flag) => `${flag} precisa de um valor.`,
    profileOption: (flag) => `Opção desconhecida: ${flag} (veja rein profile --help).`,
    profileName: 'Falta o nome do perfil.',
    importFile: 'import precisa de um arquivo.',
    profileTooMany: (command) => `Argumentos demais para rein profile ${command}.`,
    profileList: 'rein profile list não recebe argumentos.',
    profileUse: 'rein profile use recebe um nome ou --none, não os dois.',

    notRecord: (file) => `${file}: não é o registro de um projeto; corrija ou apague o arquivo`,
    noProject: (key, folder) => `Não há projeto "${key}" em ${folder}.`,
    projectTaken: (key, owner) => `${key} pertence a ${owner}, que ainda existe; rode lá, ou mova aquela pasta antes`,

    noteRead: (folder, why) => `o rein não lê nenhuma nota em ${folder}: ${why}.`,
    noteWrite: (folder, why) => `o rein não escreve nenhuma nota em ${folder}: ${why}.`,
    notesProblem: {
      link: 'ela é um link, ou passa por um, ou não é uma pasta',
      tracked: 'o git rastreia arquivos dela (sem nenhuma equipe aberta, `rein project store external` guarda as notas fora do repositório)',
      open: 'o .gitignore dela deixa arquivos entrarem no git',
    },
    noReview: 'Não há revisão para desfazer.',
    noReviewNamed: (named, ids) => `Não há revisão ${named} para desfazer. Existem: ${ids}.`,
    notInstalled: (why) => `o rein não instala nada aqui: ${why}.`,
    memorySkip: {
      'not-git': 'esta pasta não está em um repositório git',
      'user-folder': 'a pasta .claude daqui é a sua, de todos os projetos',
      external: 'este projeto guarda os arquivos do rein fora do repositório',
    },
    reviewModel: (profile) => `A revisão pede o Sonnet, e o perfil ${profile} não indica um modelo para ele.`,
    reviewKey: (host) => `A revisão não roda: o rein não vê uma chave para ${host}, e o claude enviaria para lá o seu login do claude.ai.`,
  },
};
