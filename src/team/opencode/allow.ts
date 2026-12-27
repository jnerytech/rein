/**
 * The consent asked before a member on opencode is added (ADR 0021, section 6): a server with the member's settings says
 * where the provider sends, it is stopped, and then the person is asked. Nothing is sent to a model.
 */
import type { Ask } from '../../project-connection.js';
import { printErr } from '../../terminal.js';
import { askConsent, providerHosts, noAddressRefusal, settingsAddresses } from './consent.js';
import { serverHere, type SettingsOptions } from './login.js';
import { textsFor } from './texts.js';

export interface AllowOptions extends SettingsOptions {
  /** Asks a yes or no question; undefined without a terminal. */
  ask?: Ask;
  /** What the person runs to be asked, for a refusal. */
  command: string;
  say?: (line: string) => void;
  startMs?: number;
}

/** Where the provider sends, as a server with the member's settings says. Throws when that cannot be told: a login is missing. */
export async function providerAddresses({ say = printErr, startMs, ...options }: SettingsOptions & Pick<AllowOptions, 'say' | 'startMs'>): Promise<string[]> {
  const { provider, env, lang } = options;
  const here = serverHere(options, { noWayOut: true });
  // Before a server starts: what the settings say is read from their files.
  const configured = settingsAddresses(env, provider, textsFor(lang));
  const server = await here.start(startMs);
  let hosts: string[] | undefined;
  let refusal: Error | undefined;
  try {
    hosts = await providerHosts(server.api, here.from, provider, configured);
    if (hosts === undefined) refusal = await noAddressRefusal(server.api, here.from, provider, textsFor(lang));
  } finally {
    const left = await server.stop();
    if (left) say(`rein: ${left}`);
  }
  if (hosts === undefined) throw refusal!;
  return hosts;
}

/** Throws unless the user allows, or allowed before, every address the provider has in this project. */
export async function allowProvider({ ask, command, ...options }: AllowOptions): Promise<void> {
  const { cwd, provider, env, lang } = options;
  const hosts = await providerAddresses(options);
  // Asked with no server running: nothing is left behind by whoever leaves at the question.
  askConsent({ cwd, provider, hosts, env, lang, ask, command });
}
