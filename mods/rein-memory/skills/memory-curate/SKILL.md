---
name: memory-curate
description: "rein: has rein look after this project's memory now. Use when the user asks to look after, clean up or review the memory, or what waits in it."
---

The work is rein's, not yours: it runs apart. Do not write in `.rein/memory/` yourself.

1. Run `rein --help` and look for `rein memory curate`. When there is no `rein`, or its help does not name it, tell the user that nothing was done, and stop: an older rein would take the words as a prompt and start a Claude session.
2. Run `rein memory status` to see what waits.
3. Run `rein memory curate`. It calls Claude with the user's account and takes a few minutes, so give it 15. Tell the user what it reports, what it cost and the command that undoes it. What it leaves is for the user, who runs `rein memory` in a terminal.
