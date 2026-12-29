// `/pause` (ADR 0023, section 2): answers one line and hands the lead one of two fixed texts, which hold the flow. In a
// single session with a persona it hands that session a short text of its own (ADR 0024, section 4). What the user typed
// only chooses between them and is never part of a prompt. The text goes in from a timer: submitted inside the command's
// own hook, it never enters.

import type { EngineInterface, On } from 'claude-code'

import { migrateRun } from '../shared/run-record.js'
import { isReins } from './commands'
import type { Offered } from './commands'
import { resolvePaths } from './data'
import { wordsFor } from './words'
import type { Words } from './words'

const SUBMIT_AFTER_MS = 100

/** Where a command typed by a person comes from: the terminal, a phone or web client, or the program that drives `claude -p`. */
export const BY_A_PERSON = new Set(['composer', 'bridge', 'sdk'])

const TEXTS = {
  en: {
    pause: (run: string, otherProgram: boolean) => `The user typed /pause: stop the team where it can go on later. Nothing is pushed or published. The members stay open and idle.

1. Send every member one short message at once: finish or undo the step at hand and start nothing new; end the processes you started, yours only; write your note with \`write_note\`; answer in one line.
   - With a worktree: commit on your own branch (\`WIP:\` when it is not finished; no push), and answer with the commit and what still runs.
   - Without one: commit nothing, as the branch and what is staged belong to others. Answer with the files you changed and what still runs.${otherProgram ? '\n   - On another program: it may have no `write_note`. Its answer says what a note would, and you put that in the handoff.' : ''}
2. Check it: for each worktree, read \`git status\` and \`git log\` yourself.
3. Copy what is in no commit: have devops, or any member when there is none, run \`rein team copy\` in the main folder, and in each other folder that members share (a worktree has its commit). Keep what it lists as in no copy.
4. Write your own note and the handoff with \`write_note\` (subject \`handoff\`), described as "Paused on <date>: read this to go on", at most 80 lines: the goal; what the user decided; what is done; for each member the branch, the commit, the next step and a link to its note; the copies, and what is in none; who did not confirm; what waits for the user; the first concrete step; and how to go on, as below.
5. Start one new subagent that only reads, give it the path of the handoff alone, and ask it for the goal, the state, the first step and what is not clear. Fix the handoff once. This is the one exception to your rule of no subagents.
6. Answer the user: whether the computer can be turned off, what is in no commit and no copy, and how to come back: "continue" in this session; after a shutdown, \`rein team resume ${run}\`.

A member that does not answer: look at \`rein team status\` when the others are done. Wait for one still at work, without interrupting it. For one that is stuck, waits for a permission or is held by the quota, read its branch, its \`git status\` and its checkpoint (\`rein team quota\` prints it) without changing anything. With a worktree, have the member of step 3 run \`rein team copy\` there, which changes no file, branch or what is staged. Write "not confirmed" and the copy in the handoff. Tell the user who did not confirm and what could be lost, and let them choose: wait, or turn it off. With one or two members the steps are the same, and a member stands in for devops.

To go on ("continue", or after a resume): read the handoff, check that branches and commits are as written, and send each member its next step. Only when every member confirmed its step, delete the handoff. Then, when the content is back in the folder or the user says that it is not needed, have a member run \`rein team copy --delete\`.`,
    share: (run: string) => `The user asked for \`--share\`: before step 6, prepare a handoff for another machine. Typing it is not a yes to push.
- Have devops, or a member when there is none, write \`docs/handoff/${run}.md\` on a new branch of its own, never merged: \`rein/${run}/handoff\`, or, when \`git branch --list\` or \`git ls-remote --heads <remote>\` shows that it exists, \`rein/${run}/handoff-2\`, then \`-3\`. An earlier handoff stays as it is. They use a temporary worktree: \`git worktree add -b <branch> <folder> <base>\` (a new folder in the temporary directory, the scratchpad serves; the base branch), write and commit the file there, check that the commit changes that file alone, then \`git worktree remove <folder>\`. For this, nobody switches branch or commits in a folder that others use. Send them the whole text: the handoff and what matters from each note, written to be read by others. No user name, e-mail, home path, machine name, address of an internal server or key; name branches, not worktree folders. When that file is already on the base branch, use \`${run}-2.md\`. A \`HANDOFF.md\` stays as it is.
- Before the commit, they look for keys and personal data in the file and in what each branch to be sent adds (\`git log -p <base>..<branch>\`), with \`gitleaks\` when it is there. A finding stops the sharing of that branch: tell the user which file, never the value.
- Show the user the whole file in your reply, and say there what will not be on the other machine: conversations, notes, board, settings and what is in no commit. Then ask one short question (AskUserQuestion), with no file in it, as a long question is refused: the repository and whether it is public, and each branch with its commit. A yes covers exactly those commits, this once.
- With the yes, devops pushes those branches by name, never with \`--all\`, \`--mirror\` or \`--force\`; tell the user of a push that is refused. Without the yes the commit stays local: say that the members' branches and the handoff are not on the other machine.
- Say how to go on there: \`git fetch\`, start a team, and tell the lead "go on from the branch \`<branch>\`", with the name that was used. When the work goes on, the handoff branches are deleted; a pushed one only with the user's yes.`,
  },
  'pt-BR': {
    pause: (run: string, otherProgram: boolean) => `O usuário digitou /pause: pare a equipe num ponto de onde dê para continuar depois. Nada é enviado nem publicado. Os membros ficam abertos e parados.

1. Mande a todos os membros, de uma vez, uma mensagem curta: termine ou desfaça o passo atual e não comece nada novo; encerre os processos que você iniciou, só os seus; escreva sua nota com \`write_note\`; responda em uma linha.
   - Com worktree: faça commit no seu próprio branch (\`WIP:\` quando não estiver pronto; sem push) e responda com o commit e o que ainda está rodando.
   - Sem worktree: não faça commit, porque o branch e o que está no stage são de outros. Responda com os arquivos que você mudou e o que ainda está rodando.${otherProgram ? '\n   - Em outro programa: ele pode não ter `write_note`. A resposta dele diz o que uma nota diria, e você põe isso no handoff.' : ''}
2. Confira: em cada worktree, leia você mesmo \`git status\` e \`git log\`.
3. Copie o que não está em commit: peça ao devops, ou a qualquer membro se não houver devops, que rode \`rein team copy\` na pasta principal e em cada outra pasta que os membros dividem (um worktree já tem o commit). Guarde o que o comando listar como fora da cópia.
4. Escreva sua própria nota e o handoff com \`write_note\` (assunto \`handoff\`), com a descrição "Pausado em <data>: leia para continuar", em no máximo 80 linhas: o objetivo; o que o usuário decidiu; o que está feito; para cada membro o branch, o commit, o próximo passo e um link para a nota dele; as cópias, e o que não está em nenhuma; quem não confirmou; o que espera o usuário; o primeiro passo concreto; e como continuar, como abaixo.
5. Inicie um subagente novo, que só lê, dê a ele apenas o caminho do handoff e peça o objetivo, o estado, o primeiro passo e o que não está claro. Corrija o handoff uma vez. Esta é a única exceção à sua regra de não usar subagentes.
6. Responda ao usuário: se o computador já pode ser desligado, o que não está em commit nem em cópia, e como voltar: "continua" nesta sessão; depois de desligar, \`rein team resume ${run}\`.

Um membro que não responde: olhe \`rein team status\` quando os outros terminarem. Espere quem ainda está trabalhando, sem interromper. De quem travou, espera uma permissão ou está parado pela cota, leia o branch, o \`git status\` e o ponto de salvamento (\`rein team quota\` mostra) sem mudar nada. Se ele tem worktree, peça ao membro do passo 3 que rode \`rein team copy\` lá, o que não muda arquivo, branch nem o que está no stage. Escreva "não confirmado" e a cópia no handoff. Diga ao usuário quem não confirmou e o que pode se perder, e deixe a escolha: esperar ou desligar. Com um ou dois membros os passos são os mesmos, e um membro faz o papel do devops.

Para continuar ("continua", ou depois de um resume): leia o handoff, confira que os branches e os commits estão como escrito e mande a cada membro o próximo passo. Só quando todos confirmarem, apague o handoff. Depois, quando o conteúdo tiver voltado à pasta ou o usuário disser que não precisa dele, peça a um membro que rode \`rein team copy --delete\`.`,
    share: (run: string) => `O usuário pediu \`--share\`: antes do passo 6, prepare um handoff para outra máquina. Digitar isso não autoriza o push.
- Peça ao devops, ou a um membro se não houver devops, que escreva \`docs/handoff/${run}.md\` num branch próprio e novo, nunca integrado: \`rein/${run}/handoff\`, ou, quando \`git branch --list\` ou \`git ls-remote --heads <remote>\` mostrar que ele existe, \`rein/${run}/handoff-2\`, depois \`-3\`. Um handoff anterior fica como está. Use um worktree temporário: \`git worktree add -b <branch> <folder> <base>\` (uma pasta nova no diretório temporário, e o scratchpad serve; o branch base), escrever e fazer o commit do arquivo ali, conferir que o commit muda só esse arquivo e então \`git worktree remove <folder>\`. Para isso, ninguém troca de branch nem faz commit numa pasta que outros usam. Mande o texto inteiro: o handoff e o que importa de cada nota, escrito para outros lerem. Sem nome de usuário, e-mail, caminho da pasta pessoal, nome da máquina, endereço de servidor interno nem chave; cite branches, não pastas de worktree. Se esse arquivo já existir no branch base, use \`${run}-2.md\`. Um \`HANDOFF.md\` fica como está.
- Antes do commit, ele procura chaves e dados pessoais no arquivo e no que cada branch a enviar acrescenta (\`git log -p <base>..<branch>\`), com \`gitleaks\` se houver. Um achado impede o envio daquele branch: diga ao usuário qual arquivo, nunca o valor.
- Mostre ao usuário o arquivo inteiro na sua resposta, e diga ali o que não estará na outra máquina: conversas, notas, quadro, configurações e o que não está em commit. Depois faça uma única pergunta curta (AskUserQuestion), sem o arquivo dentro, porque uma pergunta longa é recusada: o repositório e se ele é público, e cada branch com seu commit. Um sim vale para exatamente esses commits, desta vez.
- Com o sim, o devops envia esses branches pelo nome, nunca com \`--all\`, \`--mirror\` nem \`--force\`; avise o usuário de um push recusado. Sem o sim, o commit fica local: diga que os branches dos membros e o handoff não estão na outra máquina.
- Diga como continuar lá: \`git fetch\`, iniciar uma equipe e dizer ao lead "continue a partir do branch \`<branch>\`", com o nome que foi usado. Quando o trabalho continuar, os branches de handoff são apagados; um já enviado, só com o sim do usuário.`,
  },
} as const

// A single session has no member to wait for, no handoff and no copy: its files stay where they are.
const SOLO_TEXTS = {
  en: (persona: string, resume: string) => `The user typed /pause: stop your work where it can go on later. Nothing is pushed or published.

1. Finish or undo the step at hand and start nothing new; end the processes you started, yours only.
2. Commit nothing: the branch and what is staged are the user's.
3. Write your own note: give \`rein note\` the text through a quoted here-document (\`<<'NOTE'\`), with no subject and no file, its first line "Paused on <date>: read this to go on": the goal; what the user decided; what is done; the files you changed that are in no commit; what waits for the user; the first concrete step. Leave out keys and personal data. If the command is refused, say why and put the same text in your answer.
4. Answer the user: whether the computer can be turned off, what is in no commit, and how to come back: \`rein --${persona} ${resume}\` opens this conversation again; a new session or a team can read the note.

When the work is done, write the note again with what stays useful, or give it an empty text, which deletes it.`,
  'pt-BR': (persona: string, resume: string) => `O usuário digitou /pause: pare o trabalho num ponto de onde dê para continuar depois. Nada é enviado nem publicado.

1. Termine ou desfaça o passo atual e não comece nada novo; encerre os processos que você iniciou, só os seus.
2. Não faça commit: o branch e o que está no stage são do usuário.
3. Escreva a sua nota: passe o texto ao \`rein note\` por um here-document entre aspas (\`<<'NOTE'\`), sem assunto e sem arquivo, com a primeira linha "Pausado em <data>: leia para continuar": o objetivo; o que o usuário decidiu; o que está feito; os arquivos que você mudou e não estão em commit; o que espera o usuário; o primeiro passo concreto. Deixe de fora chaves e dados pessoais. Se o comando for recusado, diga por quê e ponha o mesmo texto na resposta.
4. Responda ao usuário: se o computador já pode ser desligado, o que não está em commit, e como voltar: \`rein --${persona} ${resume}\` abre esta conversa de novo; uma sessão nova ou uma equipe podem ler a nota.

Quando o trabalho terminar, escreva a nota de novo com o que continua útil, ou passe um texto vazio, que a apaga.`,
} as const

// By its id: `--last` takes the latest conversation that rein named, which is not this one after `--name`.
const resumeOf = (id: string): string => (/^[0-9a-zA-Z-]+$/.test(id) ? `--resume ${id}` : '--resume')

/** The fixed text of a pause in a single session, in its language. A persona that is no plain name is not quoted. */
export function soloPauseText(lang: string, persona: string, session: string): string {
  return SOLO_TEXTS[lang === 'pt-BR' ? 'pt-BR' : 'en'](/^[\p{L}\p{N}_-]+$/u.test(persona) ? persona : '<persona>', resumeOf(session))
}

/** The fixed text of a pause, in the team's language. `otherProgram`: a member runs on one (ADR 0025, section 3). */
export function pauseText(lang: string, run: string, share: boolean, otherProgram: boolean): string {
  const texts = TEXTS[lang === 'pt-BR' ? 'pt-BR' : 'en']
  const pause = texts.pause(run, otherProgram)
  return share ? `${pause}\n\n${texts.share(run)}` : pause
}

/**
 * The team's language, and whether a member runs on another program. When its record cannot be read, so that a pause
 * is never lost over it: English, with the line on such a member.
 */
export async function teamOf($: EngineInterface, run: string): Promise<{ lang: string; otherProgram: boolean }> {
  try {
    const { stateDir } = await resolvePaths($)
    const { options, members } = migrateRun(JSON.parse(await $.fs.read(`${stateDir}/${run}.json`)))
    return { lang: options.lang, otherProgram: members.some((member) => member.program !== undefined && !member.removedAt) }
  } catch {
    return { lang: 'en', otherProgram: true }
  }
}

async function submit($: EngineInterface, text: string, w: Words, name: string): Promise<void> {
  try {
    if ((await $.prompt.submit({ text })).drop === undefined) return
  } catch (err) {
    $.ui.log(`rein-hub: ${String(err)}`)
  }
  // Said, or the user would wait for a pause that never began.
  $.ui.toast(w.pause.notBegun(name))
}

/** `/pause` in a session with no team: only one that rein started with a persona has anything to be told. */
async function pauseSolo($: EngineInterface, name: string, typedByAPerson: boolean, option: string): Promise<{ text: string }> {
  const persona = (await $.env.get('REIN_SOLO_PERSONA')) || undefined
  if (!persona) return { text: wordsFor(await $.env.get('REIN_HUB_LANG')).noTeam }
  const lang = (await $.env.get('REIN_SOLO_LANG')) ?? 'en'
  const w = wordsFor(lang)
  if (!typedByAPerson) return { text: w.pause.notTyped(name) }
  if (option === '--share') return { text: w.pause.shareSolo }
  if (option !== '') return { text: w.pause.usageSolo(name) }
  // The lead's persona writes no note outside a team, and changes nothing: there is nothing to hand it.
  if (persona === 'lead') return { text: w.pause.leadSolo(resumeOf(await $.session.id())) }
  const text = soloPauseText(lang, persona, await $.session.id())
  $.clock.after(SUBMIT_AFTER_MS, () => submit($, text, w, name))
  return { text: w.pause.solo }
}

export function registerPause(on: On, offered: Offered): void {
  // Its two names (commands.ts). Where the one typed is not the hub's, it is the person's and runs as if the hub were not there.
  for (const name of ['pause', 'rein-pause']) {
    on('command.run', { command: name }, async ($, e, next) => {
      if (!isReins(offered, 'pause', name)) return next(e)
      const run = (await $.env.get('REIN_TEAM_RUN')) || undefined
      const typedByAPerson = BY_A_PERSON.has(e.origin.kind)
      const option = e.args.trim()
      if (!run) return pauseSolo($, name, typedByAPerson, option)
      const { lang, otherProgram } = await teamOf($, run)
      const w = wordsFor(lang)
      if (!typedByAPerson) return { text: w.pause.notTyped(name) }
      if (option !== '' && option !== '--share') return { text: w.pause.usage(name) }
      const text = pauseText(lang, run, option === '--share', otherProgram)
      $.clock.after(SUBMIT_AFTER_MS, () => submit($, text, w, name))
      return { text: option ? w.pause.teamShare : w.pause.team }
    })
  }
}
