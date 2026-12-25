/**
 * Who a review asks as, from a terminal or a session (ADR 0026, section 3): the account and the profile of whoever asks,
 * so the notes reach no other company. The call reads no settings file, so the connection goes in `--settings`.
 */
import { claudeBin, claudeProgram } from '../claude-bin.js';
import { ADDRESS_VAR, fixedSettings, joinSettings, readUserSettings, resolveConnection, userSettingsFile } from '../connection.js';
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
  return { program: claudeProgram(claudeBin(env), env), env: own, settings };
}
