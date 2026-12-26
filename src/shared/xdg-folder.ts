/**
 * Which value of `XDG_CONFIG_HOME` or `XDG_STATE_HOME` counts: a full path, as the XDG Base Directory Specification has
 * it. A relative one is read from the folder a command runs in, so a repository could supply rein's configuration. rein
 * and its hub both ask here.
 */

/** The folder `value` names, or undefined when it is not set or not a full path. `windows` takes a drive or a backslash too. */
export function xdgFolder(value: string | undefined, windows = false): string | undefined {
  const full = windows ? /^(?:[A-Za-z]:)?[\\/]/ : /^\//;
  return value && full.test(value) ? value : undefined;
}
