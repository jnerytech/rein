/** `rein opencode ...`: what a person does for the opencode members of the project they are in (ADR 0021, section 6). */
import { UsageError } from '../../args.js';
import { terminalAsk } from '../../ask-sync.js';
import type { Ask } from '../../project-connection.js';
import { closeAddress, openAddress, openedAddresses, writtenAddress } from './consent.js';
import { textsFor } from './texts.js';

export const OPENCODE_USAGE = 'Usage: rein opencode allow [<host:port> | --remove <host:port>]';

interface Here {
  cwd: string;
  env: NodeJS.ProcessEnv;
  terminal: boolean;
}

export async function runOpencode(
  argv: readonly string[],
  lang: string | undefined,
  here: Here,
  out: (line: string) => void = console.log,
  ask: Ask | undefined = here.terminal ? terminalAsk() : undefined,
): Promise<void> {
  const [command, ...rest] = argv;
  const remove = rest[0] === '--remove';
  const [address, ...more] = remove ? rest.slice(1) : rest;
  if (command !== 'allow' || more.length > 0 || (remove && address === undefined) || address?.startsWith('-')) throw new UsageError(OPENCODE_USAGE);
  const t = textsFor(lang);
  const { cwd } = here;
  if (address === undefined) {
    const open = openedAddresses(cwd, here.env).map(writtenAddress);
    return out(open.length ? t.openList(open.join('\n')) : t.noneOpen);
  }
  const request = { cwd, address, env: here.env, terminal: here.terminal, lang, ask };
  if (remove) return out(closeAddress(request) ? t.closed(address) : t.notListed(address));
  openAddress(request);
  out(t.opened(address));
}
