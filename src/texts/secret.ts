/** The texts of `rein secret` (ADR 0037). No text of these ever holds a value of a `.env`, nor its length. */
import type { Message } from '../message.js';

export const secretEn = {
  secret: {
    set: 'set',
    empty: 'empty',
    names: (folder: string): string => `The passwords and keys in the .env files of ${folder}:`,
    none: (file: string): Message => ({ title: `There is no password or key in ${file} yet.`, next: [{ say: 'To add one:', commands: ['rein secret add <NAME> --for "<why>"'] }] }),
    added: (name: string, file: string, line: number): Message => ({ mark: 'done', title: `${name} was added to ${file}, line ${line}.`, text: ['It has no value yet: the person fills it in, after the = sign.'] }),
    there: (name: string, file: string, line: number, set: boolean): Message => ({
      title: `${name} is already in ${file}, line ${line}: ${set ? 'set' : 'empty'}.`,
      text: [set ? 'Nothing was changed.' : 'Nothing was changed. The person fills it in, after the = sign.'],
    }),
    badName: (name: string): string => `"${name}" is no name for a secret: capital letters, digits and _, starting with a letter, at most 64 characters.`,
    reinName: (name: string): Message => ({ mark: 'failed', title: `${name} is one of rein's own settings.`, text: ['rein neither adds a REIN_ name nor hands its value to a command.'] }),
    badPurpose: '--for takes one line of at most 200 characters, with no control character.',
    missing: (names: readonly string[]): Message => ({
      mark: 'failed',
      title: `Not in .env: ${names.join(', ')}.`,
      next: [
        { say: 'Add each, and the person fills it in:', commands: names.map((name) => `rein secret add ${name} --for "<why>"`) },
        { say: 'See the names that are there:', commands: ['rein secret list'] },
      ],
    }),
    notSet: (rows: readonly (readonly [string, string, number])[]): Message => ({
      mark: 'failed',
      title: 'Empty in .env, so the command was not run.',
      rows: rows.map(([name, file, line]) => ({ cells: [name, `${file}, line ${line}`] })),
      text: ['The person fills each in, after the = sign.'],
    }),
    tracked: (file: string, name: string): Message => ({
      mark: 'failed',
      title: `git tracks ${file}, so rein writes no password there.`,
      text: ['What is written there goes to whoever clones the repository.'],
      next: [{ say: 'To take it out of git and keep the file:', commands: [`git rm --cached ${name}`] }],
    }),
    notIgnored: (file: string, ignore: string): Message => ({
      mark: 'failed',
      title: `git would see ${file}, so rein writes no password there.`,
      text: [`Add the line .env to ${ignore} first.`],
    }),
    gitUnknown: (file: string, why: string): Message => ({ mark: 'failed', title: `rein could not ask git about ${file}, so it writes nothing there.`, text: [`${why}.`] }),
    unwritable: (file: string, why: string): Message => ({ mark: 'failed', title: `rein writes no password to ${file}.`, text: [`${why}.`] }),
    unread: (file: string, why: string): Message => ({ mark: 'attention', title: `rein did not read ${file}.`, text: [`${why}. Its names are not known here and its values are not hidden.`] }),
    why: {
      link: 'It is a link',
      'not-file': 'It is not a file',
      'too-big': 'It is over 64 KB',
      unreadable: 'It cannot be read',
      'not-owner': 'It belongs to another user',
    },
    short: (name: string): string => `${name} is shorter than 4 characters: it is not hidden in what the command prints.`,
    notFound: (program: string): string => `${program}: command not found.`,
    notRun: (program: string, code: string): string => `${program} could not be started (${code}).`,
    badArgument: (program: string): string => `${program} is a batch file, which takes no argument with a double quote or a line break.`,
  },
};

export const secretPt: typeof secretEn = {
  secret: {
    set: 'preenchido',
    empty: 'vazio',
    names: (folder) => `As senhas e chaves nos arquivos .env de ${folder}:`,
    none: (file) => ({ title: `Ainda não há senha nem chave em ${file}.`, next: [{ say: 'Para acrescentar uma:', commands: ['rein secret add <NOME> --for "<para quê>"'] }] }),
    added: (name, file, line) => ({ mark: 'done', title: `${name} foi acrescentado a ${file}, linha ${line}.`, text: ['Ainda não tem valor: a pessoa preenche, depois do sinal =.'] }),
    there: (name, file, line, set) => ({
      title: `${name} já está em ${file}, linha ${line}: ${set ? 'preenchido' : 'vazio'}.`,
      text: [set ? 'Nada foi mudado.' : 'Nada foi mudado. A pessoa preenche, depois do sinal =.'],
    }),
    badName: (name) => `"${name}" não serve como nome de segredo: letras maiúsculas, dígitos e _, começando por letra, até 64 caracteres.`,
    reinName: (name) => ({ mark: 'failed', title: `${name} é uma configuração do próprio rein.`, text: ['O rein não acrescenta nomes REIN_ nem entrega o valor deles a um comando.'] }),
    badPurpose: '--for aceita uma linha de até 200 caracteres, sem caractere de controle.',
    missing: (names) => ({
      mark: 'failed',
      title: `Não está no .env: ${names.join(', ')}.`,
      next: [
        { say: 'Acrescente cada um, e a pessoa preenche:', commands: names.map((name) => `rein secret add ${name} --for "<para quê>"`) },
        { say: 'Veja os nomes que existem:', commands: ['rein secret list'] },
      ],
    }),
    notSet: (rows) => ({
      mark: 'failed',
      title: 'Vazio no .env, então o comando não foi executado.',
      rows: rows.map(([name, file, line]) => ({ cells: [name, `${file}, linha ${line}`] })),
      text: ['A pessoa preenche cada um, depois do sinal =.'],
    }),
    tracked: (file, name) => ({
      mark: 'failed',
      title: `O git acompanha ${file}, então o rein não grava senha nele.`,
      text: ['O que for gravado ali vai para quem clonar o repositório.'],
      next: [{ say: 'Para tirar do git e manter o arquivo:', commands: [`git rm --cached ${name}`] }],
    }),
    notIgnored: (file, ignore) => ({
      mark: 'failed',
      title: `O git veria ${file}, então o rein não grava senha nele.`,
      text: [`Antes, acrescente a linha .env a ${ignore}.`],
    }),
    gitUnknown: (file, why) => ({ mark: 'failed', title: `O rein não conseguiu perguntar ao git sobre ${file}, então não grava nada nele.`, text: [`${why}.`] }),
    unwritable: (file, why) => ({ mark: 'failed', title: `O rein não grava senha em ${file}.`, text: [`${why}.`] }),
    unread: (file, why) => ({ mark: 'attention', title: `O rein não leu ${file}.`, text: [`${why}. Os nomes dele não são conhecidos aqui e os valores não são escondidos.`] }),
    why: {
      link: 'É um link',
      'not-file': 'Não é um arquivo',
      'too-big': 'Passa de 64 KB',
      unreadable: 'Não pode ser lido',
      'not-owner': 'Pertence a outro usuário',
    },
    short: (name) => `${name} tem menos de 4 caracteres: não é escondido no que o comando imprime.`,
    notFound: (program) => `${program}: comando não encontrado.`,
    notRun: (program, code) => `Não foi possível iniciar ${program} (${code}).`,
    badArgument: (program) => `${program} é um arquivo de lote, que não aceita argumento com aspas duplas ou quebra de linha.`,
  },
};
