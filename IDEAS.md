# Ideas

Possible improvements, not yet planned. Move an item into an issue or a commit when it is picked up.

## Interactive menu

- **Try `@clack/prompts` instead of `@inquirer/prompts`.** Mainly a look-and-feel upgrade (connected,
  framed prompts) with a smaller dependency. Only `src/interactive.ts` would change; it needs a select
  with descriptions, a text input with an editable default and a confirm. Build a prototype and compare
  both in the terminal before switching.
