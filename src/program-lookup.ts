/**
 * On Windows, a program named without a folder is looked up in PATH only, never in the current folder first. Windows reads
 * this from the process that starts the program, and `claude` and its hooks inherit it. Importing this module sets it: it
 * is the first import of `cli.ts`, so it runs before any module that could start a program. It imports nothing.
 */
export function lookUpOnPathOnly(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): void {
  if (platform === 'win32') env.NoDefaultCurrentDirectoryInExePath ??= '1';
}

lookUpOnPathOnly();
