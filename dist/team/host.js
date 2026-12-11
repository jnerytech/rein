import { UsageError } from '../args.js';
import { DEFAULT_LANG } from '../options.js';
import { teamText } from './texts.js';
import { TmuxHost } from './tmux-host.js';
/** What rein says of a session host it does not have, wherever it comes up. */
export function hostMissing(kind, lang = DEFAULT_LANG) {
    return teamText('team-host-missing', lang, { KIND: kind });
}
/** The host of a kind; a kind this rein does not have (e.g. from a newer rein) is a UsageError. */
export function hostFor(kind) {
    if (kind === 'tmux')
        return new TmuxHost();
    throw new UsageError(hostMissing(kind));
}
/**
 * The host a member's session runs in: `preferred` (the ports' host) when the record names no host
 * (older records) or the same kind, else `hostFor` its kind.
 */
export function hostForMember(member, preferred) {
    const kind = member.host?.kind;
    if (preferred && (kind === undefined || kind === preferred.kind))
        return preferred;
    return hostFor(kind ?? 'tmux');
}
