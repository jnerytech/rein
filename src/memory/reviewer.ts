/**
 * Who a review asks as, from a terminal or a session (ADR 0026, section 3): the account and the profile of whoever asks,
 * so the notes reach no other company. The call reads no settings file, so the connection goes in `--settings`, and
 * what the user's `settings.json` has in `env` goes to the process's environment: a key is never in an argument.
 */
import { claudeBin, claudeProgram } from '../claude-bin.js';
import { ADDRESS_VAR, fixedSettings, hostOf, isAccountVar, joinSettings, PROVIDER_SWITCHES, readUserSettings, resolveConnection, switchedOn, userSettingsFile } from '../connection.js';
import { RefusedError } from '../errors.js';
import { loopbackNoProxy, profileEnv, type ProfileSession } from '../profile-session.js';
import type { Reviewer } from './review.js';

/** `profile`, when there is one, is already started (`withTranslator`). */
export function reviewerFor(profile: ProfileSession | undefined, env: NodeJS.ProcessEnv = process.env): Reviewer {
  // A gateway does not know a model its profile does not name, and the user's own account is never the way out.
  const model = (profile?.forced.env as Record<string, string> | undefined)?.ANTHROPIC_DEFAULT_SONNET_MODEL;
  if (profile && !model) throw new RefusedError(`The review asks for Sonnet, and profile ${profile.name} names no model for it.`);
  const own = { ...env, ...profileEnv(profile, env), CLAUDE_CODE_AUTO_CONNECT_IDE: 'false' };
  const user = readUserSettings(own);
  const keepsToken = profile?.mode === 'token' || profile?.mode === 'translator';
  const resolved = resolveConnection(own, user, undefined, {});
  // As a profile's session has it (launch.ts): its address and key win, the user's own credentials are pinned to "".
  const connection = profile ? { ...resolved, address: String((profile.forced.env as Record<string, string>)[ADDRESS_VAR]), credentials: [] } : resolved;
  const settings = joinSettings(fixedSettings(connection, user, undefined, userSettingsFile(own), keepsToken), undefined, undefined, profile?.forced);
  if (keepsToken) delete (settings.env as Record<string, unknown>).ANTHROPIC_AUTH_TOKEN;
  if (profile?.mode === 'translator') Object.assign(settings.env as Record<string, unknown>, loopbackNoProxy(own, user));
  const child = { ...own, ...ownVariables(user.env, profile !== undefined) };
  checkKey({ ...child, ...(settings.env as Record<string, string>) }, settings.apiKeyHelper);
  return { program: claudeProgram(claudeBin(env), env), env: child, settings };
}

/** The `env` of the user's settings as Claude Code takes it, numbers and switches too. A profile brings its own account. */
function ownVariables(written: unknown, profiled: boolean): Record<string, string> {
  if (typeof written !== 'object' || written === null || Array.isArray(written)) return {};
  return Object.fromEntries(
    Object.entries(written)
      .filter(([name, value]) => ['string', 'number', 'boolean'].includes(typeof value) && !(profiled && isAccountVar(name)))
      .map(([name, value]) => [name, String(value)]),
  );
}

/**
 * Claude Code sends a saved claude.ai login to whatever address it is given, unless it has a key: a token, an API key or a
 * helper, even one that fails (measured with 2.1.358; headers of the user's own do not count). So to another company's
 * address a review goes only with one of those in sight.
 */
function checkKey(env: Record<string, string | undefined>, helper: unknown): void {
  const address = env[ADDRESS_VAR];
  if (!address || env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY || helper) return;
  if (new URL(address).origin === 'https://api.anthropic.com' || PROVIDER_SWITCHES.some((name) => switchedOn({ env }, name))) return;
  throw new RefusedError(`The review is not run: rein sees no key for ${hostOf(address)}, and claude would send your claude.ai login there.`);
}
