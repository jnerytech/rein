/** What a document of the project's looks like before its Markdown is read (ADRs 0031 and 0034). Its text has `\n` alone. */

/** The frontmatter rein and ADRs open with: keys and values between two lines of `---`. */
export const FRONTMATTER = /^---\n(?=[A-Za-z_][\w-]*:)([\s\S]*?)\n---[ \t]*(?:\n|$)/;

/** A line that opens a hundred lists or quotes, one in another: no document does, and the reader takes long over a large one. */
export const TOO_DEEP = /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])[ \t])){100}/m;
