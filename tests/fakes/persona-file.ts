/** `text`, a persona's body with or without frontmatter, declaring the `name:` rein requires. */
export function personaText(name: string, text: string): string {
  return text.startsWith('---\n') ? `---\nname: ${name}\n${text.slice(4)}` : `---\nname: ${name}\n---\n${text}`;
}
