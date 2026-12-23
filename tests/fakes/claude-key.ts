/** A folder as Claude Code writes it in the `projects` of `.claude.json`: with `/` on Windows. */
export const claudeKey = (folder: string): string => (process.platform === 'win32' ? folder.replaceAll('\\', '/') : folder);
