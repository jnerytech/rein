---
name: remember
description: "rein: records one fact of this project in its memory, for later sessions. Use when the user asks to remember something about the project, or when you found what would cost a later session time."
---

Record one fact for the later sessions of this project.

1. One fact at a time. Say where it comes from (a file and line, a command you ran, what the user said) and how to check it.
2. Leave out what the code, git or the docs already say, and keys and personal data.
3. Record it with the `write_note` tool, with a `subject`. Without that tool, run `rein note <subject>` and give it the text through a quoted here-document (`<<'NOTE'`), its first line the description.
4. With neither the tool nor the `rein` command, or when rein refuses, tell the user that nothing was recorded. Do not write a file in `.rein/memory/` yourself.
