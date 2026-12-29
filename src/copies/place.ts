/**
 * Where the text of a translation goes (ADR 0034, sections 3 and 6): the account or the host of the one call rein is about to
 * make, to be named to the person, and whether they said yes to it for this project. It never gives a key, nor anything made
 * from one.
 */
import { createHash } from 'node:crypto';
import type { Caller } from '../claude-call.js';
import { claudeGlobalConfigPath } from '../claude-store.js';
import { ADDRESS_VAR, cloudAddresses, hostOf, PROVIDER_SWITCHES, switchedOn } from '../connection.js';
import { safeRead } from '../fs-util.js';

export interface TextPlace {
  /** `account`: a claude.ai account rein can name; `login`: one it cannot name, or cannot tell from one that is billed by use; `key`: an API key at Anthropic; `host`: somebody else's address. */
  kind: 'account' | 'login' | 'key' | 'host';
  /** What the person is told: the account's address, the host, or where the key comes from. */
  name: string;
  /** What a yes is kept with. */
  id: string;
}

/** The global file of Claude Code also keeps a history, and can be large. */
const MAX_CONFIG_BYTES = 32 * 1024 * 1024;

const ACCOUNT = 'claude.ai';
const CONSOLE = 'Claude Console';
/** The plans with a fixed price. Any other login may be billed by use, an Enterprise one too, and is asked about. */
const PLANS: ReadonlySet<unknown> = new Set(['claude_pro', 'claude_max', 'claude_team']);

/** The account `claude` is signed in with, by the file it keeps: a plan of claude.ai, or the Console, which bills by use. */
function signedIn(env: NodeJS.ProcessEnv): TextPlace {
  try {
    const read = safeRead(claudeGlobalConfigPath(env), MAX_CONFIG_BYTES);
    const { oauthAccount, primaryApiKey } = JSON.parse('text' in read ? read.text : '{}') as { oauthAccount?: Record<string, unknown>; primaryApiKey?: unknown };
    // The key that a login of the Console leaves.
    if (primaryApiKey) return { kind: 'key', name: CONSOLE, id: `key ${CONSOLE}` };
    const { emailAddress, accountUuid, organizationUuid, organizationType } = oauthAccount ?? {};
    if (typeof emailAddress === 'string' && emailAddress !== '') {
      // The person may be in two organizations with one address, and the documents would go to the other.
      const who = createHash('sha256').update(JSON.stringify([emailAddress, accountUuid, organizationUuid])).digest('hex').slice(0, 16);
      return { kind: PLANS.has(organizationType) ? 'account' : 'login', name: emailAddress, id: `${ACCOUNT} ${who}` };
    }
  } catch {
    // A file rein cannot read names nobody.
  }
  return { kind: 'login', name: '', id: `${ACCOUNT} ?` };
}

/** Where a call of `caller` goes; `origin` is the address of its profile, when it has one: the translator's own is on this machine. */
export function placeOf(caller: Caller, origin?: string): TextPlace {
  const settings = (caller.settings ?? {}) as { env?: Record<string, string>; apiKeyHelper?: unknown };
  const env = { ...caller.env, ...settings.env };
  const at = (address: string): TextPlace => ({ kind: 'host', name: hostOf(address), id: `host ${new URL(address).origin}` });
  if (origin) return at(origin);
  const cloud = PROVIDER_SWITCHES.find((name) => switchedOn({ env }, name));
  if (cloud) {
    // An address of its own can be anybody's: it is named, and a yes is to it.
    const own = cloudAddresses(env);
    const name = cloud.replace('CLAUDE_CODE_USE_', '');
    return { kind: 'host', name: own ? `${name} (${own})` : name, id: ['cloud', cloud, own].filter(Boolean).join(' ') };
  }
  const address = env[ADDRESS_VAR];
  if (address && new URL(address).origin !== 'https://api.anthropic.com') return at(address);
  const key = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'].find((name) => env[name]) ?? (settings.apiKeyHelper ? 'apiKeyHelper' : undefined);
  if (key) return { kind: 'key', name: key, id: `key ${key}` };
  // A token of a claude.ai account, which says nothing of whose it is.
  if (env.CLAUDE_CODE_OAUTH_TOKEN) return { kind: 'login', name: '', id: `${ACCOUNT} CLAUDE_CODE_OAUTH_TOKEN` };
  return signedIn(caller.env);
}

/** Whether to ask before the first text goes to `place`: the person's own claude.ai account is named and not asked, unless this project used another. */
export function isNewPlace(place: TextPlace, allowed: readonly string[]): boolean {
  if (allowed.includes(place.id)) return false;
  return place.kind !== 'account' || allowed.some((id) => id.startsWith(`${ACCOUNT} `));
}
