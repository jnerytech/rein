import { UsageError } from '../args.js';
import { TmuxHost } from './tmux-host.js';
/** The host of a kind; a kind this rein does not have (e.g. from a newer rein) is a UsageError. */
export function hostFor(kind) {
    if (kind === 'tmux')
        return new TmuxHost();
    throw new UsageError(`session host ${kind} is not available in this rein`);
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
