/** `rein opencode ...`: what a person does for the opencode members of the project they are in (ADR 0021, section 6). */
import { UsageError } from '../../errors.js';
import { terminalAsk } from '../../ask-sync.js';
import type { Ask } from '../../project-connection.js';
import { printOut } from '../../terminal.js';
import { closeAddress, openAddress, openedAddresses, writtenAddress } from './consent.js';
import { loginOpencode, type LoginOptions } from './login.js';
import { logoutOpencode, type LogoutOptions } from './logout.js';
import { textsFor } from './texts.js';

export const OPENCODE_USAGE = 'Usage: rein opencode login <provider> | logout <provider> [--yes] | allow [<host:port> | --remove <host:port>]';

interface Here {
  cwd: string;
  env: NodeJS.ProcessEnv;
  terminal: boolean;
  /** For `logout`: the open members of this project on a provider. */
  openMembers: (provider: string) => string[];
}

export interface CommandPorts {
  out?: (line: string) => void;
  /** Asks a yes or no question; undefined without a terminal. */
  ask?: Ask;
  login?: (options: LoginOptions) => Promise<void>;
  logout?: (options: LogoutOptions) => void;
}

export async function runOpencode(argv: readonly string[], lang: string | undefined, here: Here, ports: CommandPorts = {}): Promise<void> {
  const [command, ...rest] = argv;
  if (command === 'login') {
    const [provider, ...more] = rest;
    if (provider === undefined || more.length > 0) throw new UsageError(OPENCODE_USAGE);
    await (ports.login ?? loginOpencode)({ ...here, provider, lang });
    return;
  }
  if (command === 'logout') {
    const [provider, ...more] = rest.filter((word) => word !== '--yes');
    if (provider === undefined || more.length > 0) throw new UsageError(OPENCODE_USAGE);
    const { out, ask = here.terminal ? terminalAsk() : undefined } = ports;
    (ports.logout ?? logoutOpencode)({ ...here, provider, yes: rest.includes('--yes'), lang, ask, out });
    return;
  }
  if (command !== 'allow') throw new UsageError(OPENCODE_USAGE);
  allow(rest, lang, here, ports);
}

/** `rein opencode allow`: lists, opens or closes an address of this machine or of the user's network. */
function allow(argv: readonly string[], lang: string | undefined, here: Here, { out = printOut, ask = here.terminal ? terminalAsk() : undefined }: CommandPorts): void {
  const remove = argv[0] === '--remove';
  const [address, ...more] = remove ? argv.slice(1) : argv;
  if (more.length > 0 || (remove && address === undefined) || address?.startsWith('-')) throw new UsageError(OPENCODE_USAGE);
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
