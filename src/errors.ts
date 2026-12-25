/**
 * The errors a command ends with when the user can fix what went wrong. args.ts exports them as well, for what already
 * takes them from there.
 */
import type { MenuTexts } from './menu-texts.js';

export class UsageError extends Error {}

/** A session could not start because its folder cannot be entered: nothing was started. */
export class FolderError extends UsageError {}

/** A usage error the menu's catalog also words: the CLI shows it in the chosen language. */
export class LocalizedError extends UsageError {
  constructor(
    message: string,
    readonly localized: (texts: MenuTexts) => string,
  ) {
    super(message);
  }
}

/** A command used right that rein will not carry out: exits like a usage error, without pointing at the help. */
export class RefusedError extends UsageError {}
