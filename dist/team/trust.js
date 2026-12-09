import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
/** Claude Code's global config, where folder trust is recorded. */
export function claudeGlobalConfigPath(env = process.env) {
    return env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, '.claude.json') : join(homedir(), '.claude.json');
}
/**
 * Whether Claude Code has accepted its trust prompt for `cwd` or a parent folder. Background members
 * cannot answer that prompt, so a team needs a trusted folder. Unreadable config counts as trusted
 * (rein cannot tell, and the member's pane shows the prompt anyway).
 */
export function isFolderTrusted(cwd, configPath = claudeGlobalConfigPath()) {
    let projects;
    try {
        projects = JSON.parse(readFileSync(configPath, 'utf8')).projects ?? {};
    }
    catch {
        return true;
    }
    for (let dir = cwd;; dir = dirname(dir)) {
        if (projects[dir]?.hasTrustDialogAccepted)
            return true;
        if (dirname(dir) === dir)
            return false;
    }
}
