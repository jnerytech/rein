/**
 * The errors a command ends with when the user can fix what went wrong. args.ts exports them as well, for what already
 * takes them from there.
 */
import type { MenuTexts } from './menu-texts.js';
import type { Message } from './message.js';

/** How an error is worded from the catalog of a language; `say.ts` makes and reads these. */
export type Worded = (texts: MenuTexts) => string;

/** An error a person reads as a message in parts (ADR 0032). */
export type Drawn = (texts: MenuTexts) => Message;

export class UsageError extends Error {
  /** `message` is the English text; `localized`, when the catalog words it, says it in the user's language. */
  readonly localized?: Worded;
  /** What the CLI shows in its place, when it has it: `message` stays one sentence for logs, `rein mcp` and tests. */
  readonly drawn?: Drawn;

  constructor(message?: string, localized?: Worded, drawn?: Drawn) {
    super(message);
    this.localized = localized;
    this.drawn = drawn;
  }
}

/** A session could not start because its folder cannot be entered: nothing was started. */
export class FolderError extends UsageError {}

/** A usage error the menu's catalog also words: the CLI shows it in the chosen language. */
export class LocalizedError extends UsageError {
  declare readonly localized: Worded;

  constructor(message: string, localized: Worded) {
    super(message, localized);
  }
}

/** A command used right that rein will not carry out: exits like a usage error, without pointing at the help. */
export class RefusedError extends UsageError {}

/** Thrown when the user leaves the menu: Ctrl+C, or Esc where there is no step to go back to. */
export class MenuCancelled extends Error {
  override name = 'MenuCancelled';
}

/** A cancel at a question whose input ended (Ctrl+D): unlike clack's cancel, nothing has been said of it yet. */
export class InputClosed extends MenuCancelled {}

/** A refusal to start a member on another program, of a kind the lead is told by its code (ADR 0021, step 2a). */
export class StartRefused extends RefusedError {
  readonly reason: 'no-login' | 'not-allowed';

  constructor(message: string, reason: StartRefused['reason']) {
    super(message);
    this.reason = reason;
  }
}
