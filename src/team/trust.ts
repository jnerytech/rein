import { claudeGlobalConfigPath, fsClaudeStore } from '../claude-store.js';

export { claudeGlobalConfigPath } from '../claude-store.js';

/**
 * Whether Claude Code has accepted its trust prompt for `cwd` or a parent folder. Background members
 * cannot answer that prompt, so a team needs a trusted folder. Unreadable config counts as trusted
 * (rein cannot tell, and the member's pane shows the prompt anyway).
 */
export function isFolderTrusted(cwd: string, configPath: string = claudeGlobalConfigPath()): boolean {
  return fsClaudeStore(process.env, { configPath }).isTrusted(cwd);
}
