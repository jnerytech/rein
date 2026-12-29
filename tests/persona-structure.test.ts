import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isEffort } from '../src/options.js';
import { builtinPersonaDir, loadPersonas, parsePersonaFile, renderPersona } from '../src/personas.js';
import { builtinTemplateDir } from '../src/templates.js';
import { builtinBlockDir, readBlock } from '../src/blocks.js';

// Built-in personas follow docs/persona-methodology.md; this keeps them from drifting.
// Personas are prompt texts, and prompts are English (ADR 0016). The board and spec templates stay bilingual.
const LANGS = ['en'];
const TEMPLATE_LANGS = ['en', 'pt-BR'];
const HEADINGS = ['## Focus', '## Principles', '## How you work', '## Done means', '## Report'];
const AUTONOMY = '## Autonomy and safety';
// The persona creator does not act on the user's code, so it has no autonomy section.
const NO_AUTONOMY = new Set(['persona-creator']);
// Model and effort each built-in runs with in each team cost tier. `medium` is `model:`/`effort:`,
// what a solo session and a team without a tier run with; tiers use only opus and sonnet.
type Row = [low: string, medium: string, high: string];
const BUILTIN_TUNING: Record<string, Row> = {
  lead: ['sonnet high', 'opus medium', 'opus high'],
  // In no team: rein runs it by itself (ADR 0026), the same whatever the tier.
  'memory-curator': ['sonnet medium', 'sonnet medium', 'sonnet medium'],
  architect: ['sonnet high', 'opus medium', 'opus high'],
  debugger: ['sonnet high', 'opus medium', 'opus high'],
  reviewer: ['sonnet high', 'opus medium', 'opus xhigh'],
  security: ['sonnet high', 'opus medium', 'opus xhigh'],
  pm: ['sonnet medium', 'opus medium', 'opus high'],
  'persona-creator': ['sonnet medium', 'opus medium', 'opus high'],
  researcher: ['sonnet medium', 'opus medium', 'opus medium'],
  developer: ['sonnet medium', 'sonnet high', 'opus high'],
  'gameplay-developer': ['sonnet medium', 'sonnet high', 'opus high'],
  devops: ['sonnet medium', 'sonnet high', 'opus medium'],
  tester: ['sonnet medium', 'sonnet high', 'opus medium'],
  'tech-writer': ['sonnet low', 'sonnet high', 'sonnet high'],
  'game-designer': ['sonnet medium', 'opus medium', 'opus high'],
  'technical-artist': ['sonnet medium', 'sonnet high', 'opus medium'],
  '3d-artist': ['sonnet medium', 'sonnet high', 'opus medium'],
  'audio-designer': ['sonnet medium', 'sonnet high', 'opus medium'],
};

// Longest a persona's prompt may be, in words. The pm keeps the rules of the team's board and short
// specs beside the spec mode, so its cap is higher.
// The architect's is a little higher too: its ADR folder rules take words.
// The lead also names its one way to write past its lock, the team's notes, its one subagent and what a pause is (ADR 0023).
// The lead and the devops carry the worktree rules of ADR 0005 (merge, sweep, --discard). The lead also carries the fixed block
// it reports a member's message in. The devops and the persona-creator also carry the team
// workflow of ADR 0006 (the integrate message, asking through the lead); the persona-creator also has a second mode,
// the project's instructions for an existing persona, or a new persona with its place chosen, and in the first it reads the
// git history before it asks and keeps to what rein decides for a team. Each cap is just above the
// longest of the personas that share it.
const WORD_CAP = 1000;
const WORD_CAPS: Record<string, number> = { pm: 1200, architect: 1050, lead: 1500, devops: 1115, 'persona-creator': 2000 };

const dir = builtinPersonaDir();
const files = LANGS.flatMap((lang) =>
  readdirSync(join(dir, lang))
    .filter((f) => f.endsWith('.md'))
    .map((f) => ({ lang, name: f.slice(0, -3), text: readFileSync(join(dir, lang, f), 'utf8') })),
);

// Shared blocks a persona pulls in with a placeholder, e.g. `{{CLAUDE_CODE}}` → blocks/<lang>/claude-code.md.
const BLOCKS: Record<string, string> = { '{{CLAUDE_CODE}}': 'claude-code' };

describe('shared blocks', () => {
  for (const [placeholder, block] of Object.entries(BLOCKS)) {
    for (const lang of LANGS) {
      it(`${placeholder} has text in ${lang}`, () => {
        const text = readFileSync(join(builtinBlockDir(), lang, `${block}.md`), 'utf8');
        expect(text.trim().length).toBeGreaterThan(100);
        // Plain markdown, inserted as is: no frontmatter, no placeholders.
        expect(text).not.toMatch(/^---/);
        expect(text).not.toMatch(/\{\{[A-Z_]+\}\}/);
      });
    }
  }

  it('leave no placeholder unfilled when a built-in is rendered, and put each block in', () => {
    const catalog = loadPersonas(dir, '/nonexistent');
    for (const { lang, name, text } of files) {
      const rendered = renderPersona(parsePersonaFile(text).body, {
        userDir: '/u',
        projectDir: '/p',
        catalog,
        team: 'T',
        manual: 'M',
        lang,
      });
      expect(rendered, `${lang}/${name}`).not.toMatch(/\{\{[A-Z_]+\}\}/);
      for (const [placeholder, block] of Object.entries(BLOCKS)) {
        if (text.includes(placeholder)) expect(rendered, `${lang}/${name}`).toContain(readBlock(block, lang));
      }
    }
  });
});

describe('built-in personas', () => {
  it('exist in English only, under the declared names', () => {
    const names = (lang: string) => files.filter((f) => f.lang === lang).map((f) => parsePersonaFile(f.text).name).sort();
    expect(readdirSync(dir)).toEqual(['en']);
    expect(names('en')).toEqual(Object.keys(BUILTIN_TUNING).sort());
  });

  for (const { lang, name, text } of files) {
    describe(`${lang}/${name}`, () => {
      it('has a short description and the method sections', () => {
        const description = /^---\nname: .+\ndescription: (.+)\nmodel: .+\neffort: .+\ntier-low: .+\ntier-high: .+\n(?:workspace: .+\n)?---\n/.exec(text)?.[1];
        expect(description).toBeDefined();
        expect(description!.length).toBeLessThanOrEqual(120);
        expect(description).toMatch(/^[^-]+ - /);
        for (const heading of HEADINGS) expect(text).toContain(`\n${heading}\n`);
        if (!NO_AUTONOMY.has(name)) expect(text).toContain(`\n${AUTONOMY}\n`);
      });

      it('declares its file name as `name:`', () => {
        expect(parsePersonaFile(text).name).toBe(name);
      });

      it('declares the model and effort of each tier, the same in every language', () => {
        const { model, effort, tiers, invalid } = parsePersonaFile(text);
        expect(invalid).toEqual([]);
        const [low, medium, high] = BUILTIN_TUNING[name]!.map((pair) => {
          const [m, e] = pair.split(' ');
          expect(['opus', 'sonnet']).toContain(m);
          expect(isEffort(e!)).toBe(true);
          return { model: m, effort: e };
        });
        expect({ model, effort }).toEqual(medium);
        expect(tiers).toEqual({ low, high });
      });

      it('stays within the length budget', () => {
        // Only the body is the prompt. Placeholders are not instructions, and neither are fenced examples
        // (the persona creator's file template).
        const body = parsePersonaFile(text).body.replace(/\{\{[A-Z_]+\}\}/g, '');
        const prose = body.replace(/```[\s\S]*?```/g, '');
        const words = prose.split(/\s+/).filter(Boolean).length;
        expect(words).toBeGreaterThanOrEqual(400);
        expect(words).toBeLessThanOrEqual(WORD_CAPS[name] ?? WORD_CAP);
      });
    });
  }
});

describe('team board and short spec templates', () => {
  const template = (name: 'board' | 'spec', lang: string) => readFileSync(join(builtinTemplateDir(), lang, `${name}.md`), 'utf8');
  const headings = (text: string) => text.split('\n').filter((l) => /^#+ /.test(l)).map((l) => l.split(' ')[0]!);
  const keys = (spec: string) => spec.split('---')[1]!.split('\n').filter(Boolean).map((l) => l.split(':')[0]!);
  const columns = (board: string) => board.split('\n').find((l) => l.startsWith('| ID'))!.split('|').length;
  const statuses = (board: string) => /Status: (.+)$/m.exec(board)![1]!;

  it('keep the same structure in every language', () => {
    for (const lang of TEMPLATE_LANGS) {
      expect(keys(template('spec', lang)), lang).toEqual(['id', 'title', 'size', 'priority', 'depends', 'run', 'task']);
      expect(headings(template('spec', lang)), lang).toEqual(headings(template('spec', 'en')));
      expect(headings(template('board', lang)), lang).toEqual(headings(template('board', 'en')));
      expect(columns(template('board', lang)), lang).toBe(columns(template('board', 'en')));
      expect(statuses(template('board', lang)), lang).toBe('todo · doing · review · integrating · done · blocked · dropped');
      expect(template('board', lang), lang).toContain('{{RUN}}');
      expect(template('board', lang), lang).toContain('{{DATE}}');
    }
  });

  it('give a spec no status and no decisions of its own: both live only on the board', () => {
    for (const lang of TEMPLATE_LANGS) {
      const spec = template('spec', lang);
      expect(keys(spec)).not.toContain('status');
      expect(spec).not.toMatch(/^## Decis/m);
    }
    const pm = files.find((f) => f.name === 'pm')!.text;
    expect(pm).toMatch(/`D1 \(user, /);
  });

  it("have the lead pass on a change of state in the six-field block, and speak in four cases when asked for silence", () => {
    const lead = files.find((f) => f.name === 'lead')!.text;
    expect(lead).toContain('AskUserQuestion');
    expect(lead).toContain('task · who · state · next step');
    expect(lead).toContain('**Needs you:**');
    expect(lead).toContain('wins over this default');
  });
});
