---
name: memory-review
description: "rein: asks for a review of the candidate facts of this project's memory. Use when the user asks to review the memory, or what waits in it."
---

The review is rein's, not yours: it runs apart, with no tools. Do not write in `.rein/memory/` yourself.

1. Run `rein --help` and look for `rein memory`. When there is no `rein`, or its help does not name it, tell the user that nothing was reviewed, and stop: an older rein would take the words as a prompt and start a Claude session.
2. Run `rein memory status` to see what waits.
3. Run `rein memory review`, and tell the user what it reports, with the command that undoes it.
