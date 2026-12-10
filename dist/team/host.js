import { UsageError } from '../args.js';
import { TmuxHost } from './tmux-host.js';
export function hostFor(kind) {
    if (kind === 'tmux')
        return new TmuxHost();
    throw new UsageError(`Unknown session host "${kind}". The only one available is tmux.`);
}
