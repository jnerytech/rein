// A command of the hub's that a person's own of the same name does not lose (ADR 0023): theirs stays, and rein's is
// registered with `rein-` before its name. The engine refuses a name that is taken, in the project or in their home.

import type { EngineInterface } from 'claude-code'

import type { Words } from './words'

/** The name each command of the hub's got in this session; `undefined` when both of its names are taken. */
export type Offered = Map<string, string | undefined>

type Command = Parameters<EngineInterface['command']['register']>[0]

/** Registers `command` under the first of its two names that is free, says so when it is not its own, and keeps it. */
export async function offerCommand($: EngineInterface, offered: Offered, command: Command, w: Words): Promise<string | undefined> {
  const refused: string[] = []
  for (const name of [command.name, `rein-${command.name}`]) {
    try {
      await $.command.register({ ...command, name })
    } catch (err) {
      refused.push(String(err))
      continue
    }
    // Once: the session may start again under the same hub.
    if (name !== command.name && offered.get(command.name) !== name) $.ui.toast(w.renamed(`/${command.name}`, `/${name}`))
    offered.set(command.name, name)
    return name
  }
  // Both names are taken: nothing else says why the command is missing.
  for (const why of refused) $.ui.log(`rein-hub: ${why}`)
  offered.set(command.name, undefined)
  return undefined
}

/** The name the hub's `/<base>` goes by here, for what names it on screen; `undefined` when it has none. */
export const nameOf = (offered: Offered, base: string): string | undefined => (offered.has(base) ? offered.get(base) : base)

/** ` · /<name>` after a line of the hub's, for a command that is there; nothing otherwise. */
export const asHint = (name: string | undefined): string => (name ? ` · /${name}` : '')

/** Whether `/<name>` is the hub's `/<base>` here. Before the session has started, only the plain name is. */
export const isReins = (offered: Offered, base: string, name: string): boolean => nameOf(offered, base) === name
