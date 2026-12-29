import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMMANDS, LocalizedError, parseArgs } from '../src/args.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { shellQuote } from '../src/fs-util.js';
import { nearCommand } from '../src/near-command.js';
import { builtinPersonaNames } from '../src/personas.js';
import { RESERVED_TEAM_NAMES } from '../src/team/definition.js';
import { runTeam } from '../src/team/index.js';

// A word rein does not know goes to claude as the first prompt, with permissions skipped: a slip of the keyboard must not.

const PERSONAS = new Set(['architect']);

describe('a lone word that is almost a command of rein', () => {
  it.each([['tema', 'team'], ['taem', 'team'], ['teams', 'team'], ['Team', 'team'], ['contxt', 'context'], ['perosna', 'persona'], ['profiel', 'profile'], ['projects', 'project'], ['memroy', 'memory'], ['notes', 'note'], ['opncode', 'opencode'], ['mpc', 'mcp']])('%s stops, and names %s', (word, command) => {
    let said: LocalizedError | undefined;
    try {
      parseArgs([word], PERSONAS, {});
    } catch (err) {
      said = err as LocalizedError;
    }
    for (const lang of ['en', 'pt-BR'] as const) {
      expect(said?.localized(MENU_TEXTS[lang])).toContain(`rein ${command}?`);
      expect(said?.localized(MENU_TEXTS[lang])).toContain(`rein -- ${word}`);
    }
  });

  it.each([[['--safe', 'tema']], [['--lang', 'pt-BR', 'tema']], [['--print-cmd', 'tema']]])('stops with flags of rein around it too: %j', (argv) => {
    expect(() => parseArgs(argv, PERSONAS, {})).toThrow(LocalizedError);
  });

  it.each([[['test']], [['hi']], [['continue']], [['review']], [['fix the tema']], [['tema', 'de', 'hoje']], [['tema', 'statsu']], [['node', 'list']], [['--', 'tema']], [['--architect', 'tema']], [['-p', 'tema']], [['--resume=tema']]])('leaves a prompt alone: %j', (argv) => {
    expect(parseArgs(argv, PERSONAS, {}).action).toBe('launch');
  });
});

describe('a mistyped command before one of its subcommands', () => {
  it.each([[['tema', 'status'], 'rein team status?', "rein -- 'tema status'"], [['tema', 'stop', 'shop-team-01'], 'rein team stop?', "rein -- 'tema stop shop-team-01'"], [['profle', 'list'], 'rein profile list?', "rein -- 'profle list'"]])('stops: %j', (argv, meant, asPrompt) => {
    let said = '';
    try {
      parseArgs(argv, PERSONAS, {});
    } catch (err) {
      said = (err as LocalizedError).localized(MENU_TEXTS.en);
    }
    expect(said).toContain(meant);
    expect(said).toContain(asPrompt);
  });

  it('knows the subcommands of a team that a person types', () => {
    const read = /^export function parseTeamArgs[\s\S]*?^}/m.exec(readFileSync(new URL('../src/team/args.ts', import.meta.url), 'utf8'))![0];
    expect([...read.matchAll(/^    case '([a-z-]+)'/gm)].map(([, name]) => name!).filter((name) => !RESERVED_TEAM_NAMES.has(name))).toEqual([]);
    expect([...COMMANDS.team!, 'member', 'lead-session'].toSorted()).toEqual([...RESERVED_TEAM_NAMES].toSorted());
  });
});

describe('a word of `rein team` typed without `team`', () => {
  const personas = new Set(['architect', 'developer', 'pm']);
  const said = (argv: string[], lang: 'en' | 'pt-BR' = 'en', builtins: ReadonlySet<string> = personas): string => {
    try {
      parseArgs(argv, new Set([...personas, ...builtins]), {}, builtins);
    } catch (err) {
      return (err as LocalizedError).localized(MENU_TEXTS[lang]);
    }
    return 'a session opened';
  };

  it.each(COMMANDS.team!.filter((word) => word !== 'help'))('rein %s stops, and names it with `team`', (word) => {
    for (const lang of ['en', 'pt-BR'] as const) {
      expect(said([word], lang)).toContain(`rein team ${word}?`);
      expect(said([word], lang)).toContain(`rein -- ${word}`);
    }
  });

  it.each([['staus', 'team status'], ['stauts', 'team status'], ['stpo', 'team stop'], ['stopp', 'team stop'], ['atach', 'team attach'], ['resme', 'team resume'], ['lsit', 'team list'], ['remvoe', 'team remove']])('rein %s alone stops, and names rein %s', (typed, meant) => {
    for (const lang of ['en', 'pt-BR'] as const) {
      expect(said([typed], lang)).toContain(`rein ${meant}?`);
      expect(said([typed], lang)).toContain(`rein -- ${typed}`);
    }
  });

  it('names the menu for a slip of `menu`', () => {
    expect(said(['meun'])).toContain('"meun" is not a command of rein. The menu opens with: rein.');
  });

  // Real words a letter from a subcommand, a slip with words after it, and what is too short to tell apart.
  it.each([[['lint']], [['step']], [['shop']], [['top']], [['last']], [['exit']], [['remote']], [['sleep']], [['call']], [['staus', 'of', 'the', 'build']], [['atach', 'lead']], [['stp']], [['--', 'staus']]])('leaves a prompt alone: %j', (argv) => {
    expect(said(argv)).toBe('a session opened');
  });

  it.each([
    [['attach', 'lead']],
    [['add', 'developer']],
    [['add', 'developer', '--run', 'shop-team-01']],
    [['add', 'developer', '--autocompact=400k']],
    [['remove', 'developer-02']],
    [['stop', 'shop-team-01']],
    [['resume', 'shop-calm-otter-01']],
    [['tell', 'developer-02', 'ship', 'it']],
    [['status', '--json']],
    [['set', '--tier', 'low']],
    [['prune', '--older', '30d']],
    [['refresh', 'developer', 'architect']],
  ])('stops with what the command takes: %j', (argv) => {
    expect(said(argv)).toContain(`rein team ${argv.join(' ')}?`);
    // One argument: claude takes one as the prompt.
    expect(said(argv)).toContain(`rein -- '${argv.join(' ')}'`);
  });

  it.each([
    [['add', 'a', 'login', 'page']],
    [['add', 'tests']],
    [['add', 'utf-16', 'support']],
    [['add', 'lead', 'time', 'chart']],
    [['add', 'a login page']],
    [['add', '--verbose', 'flag', 'to', 'the', 'CLI']],
    [['stop', 'the', 'server']],
    [['status', 'of', 'the', 'build']],
    [['list', 'all', 'TODOs']],
    [['resume', 'where', 'we', 'left', 'off']],
    [['set', 'up', 'CI']],
    [['edit', 'README.md']],
    [['remove', 'dead', 'code']],
    [['copy', 'src', 'to', 'dist']],
    [['tell', 'me', 'a', 'story']],
    [['menu', 'bar', 'is', 'broken']],
    // Quoted, or after `--`, as with the name of any command.
    [['help me']],
    [['--', 'help', 'me']],
    [['--safe', 'help', 'me']],
    [['--safe', '--', 'help', 'stop']],
    [['add a login page']],
    [['--', 'status']],
    [['--developer', 'status']],
    [['-p', 'status']],
  ])('opens a session for a sentence: %j', (argv) => {
    expect(said(argv)).toBe('a session opened');
  });

  // As `rein --safe team stop` is.
  it.each([
    [['--safe', 'help'], 'help'],
    [['--safe', 'help', 'stop'], 'help stop'],
    [['--safe', 'help', 'team', 'stop'], 'help team'],
    [['--print-cmd', 'help', 'context'], 'help context'],
  ])('stops at `help` typed after a flag: %j', (argv, meant) => {
    expect(said(argv)).toContain(`rein ${meant}?`);
    expect(said(argv)).toContain(`rein ${argv[0]} -- ${shellQuote(argv.slice(1).join(' '))}`);
  });

  it('says how to send to Claude the words after `help` that name no command', () => {
    expect(said(['help', 'me'])).toContain("rein -- 'help me'");
    expect(said(['help', "what's", 'new'])).toContain(String.raw`rein -- 'help what'\''s new'`);
    // What is suggested goes to claude whole.
    expect(parseArgs(['--', 'help me'], PERSONAS, {})).toMatchObject({ options: { passthrough: ['--', 'help me'] } });
    expect(said(['help', 'me'], 'pt-BR')).toContain('Não há ajuda para "me"');
  });

  it('names how the menu opens', () => {
    expect(said(['menu'])).toContain('opens with: rein.');
    expect(said(['menu'], 'pt-BR')).toContain('rein -- menu');
  });

  it('names the persona flag a slip stands for', () => {
    expect(said(['--developr'])).toContain('rein --developer?');
    // The line as typed, with the slip put right: no flag of it is lost.
    expect(said(['--architet', 'fix', 'it'], 'pt-BR')).toContain('rein --architect fix it?');
    expect(said(['--safe', '--developr', '--model', 'opus', "what's up"])).toContain(String.raw`rein --safe --developer --model opus 'what'\''s up'?`);
    expect(said(['--profile', 'work', '--no-env', '--developr'])).toContain('rein --profile work --no-env --developer?');
    // No line is shown where it would repeat what may be a key.
    for (const [option, value] of [['--settings', '{"env":{"K":"sk-1"}}'], ['--append-system-prompt', 'sk-1'], ['--plugin-url', 'https://u:sk-1@h/p']]) {
      const message = said(['--developr', option!, value!]);
      expect(message).toContain('Did you mean --developer? Type your line again with it.');
      expect(message).not.toContain('sk-1');
    }
    for (const argv of [['--debug'], ['--pn'], ['--', '--developr'], ['--developer', '--developr']]) expect(said(argv)).toBe('a session opened');
  });

  it("leaves a flag of claude alone, though a persona of the user's is a letter from it", () => {
    const own = new Set(['modeler', 'agent', 'printer']);
    const all = new Set([...personas, ...own]);
    for (const argv of [['--model', 'opus', 'fix it'], ['--agents', '{}'], ['--print', 'hi']]) expect(parseArgs(argv, all, {}, personas).action).toBe('launch');
    // Without the built-in names nothing is guessed.
    expect(parseArgs(['--developr'], personas, {}).action).toBe('launch');
  });

  it('holds no built-in persona a letter or two from a flag of claude that is known here', () => {
    const builtins = new Set(builtinPersonaNames());
    const flags = ['--add-dir', '--agent', '--agents', '--allowed-tools', '--append-system-prompt', '--bare', '--betas', '--brief', '--chrome', '--continue', '--debug', '--effort', '--fallback-model', '--file', '--fork-session', '--from-pr', '--ide', '--mcp-config', '--model', '--name', '--output-format', '--print', '--resume', '--session-id', '--settings', '--system-prompt', '--tmux', '--tools', '--verbose', '--version', '--worktree'];
    for (const flag of flags.filter((f) => f !== '--version')) expect(parseArgs([flag, 'x'], builtins, {}, builtins).action).toBe('launch');
  });
});

describe('help and version as words', () => {
  it('show them, as the flags do, and the help of the command named', () => {
    expect(parseArgs(['help'], PERSONAS, {})).toEqual({ action: 'help' });
    expect(parseArgs(['--pt', 'help'], PERSONAS, {})).toEqual({ action: 'help' });
    expect(parseArgs(['help', 'context'], PERSONAS, {})).toEqual({ action: 'help', topic: 'context' });
    expect(parseArgs(['help', 'team'], PERSONAS, {})).toEqual({ action: 'team', argv: ['--help'] });
    expect(parseArgs(['--pt', 'help', 'profile'], PERSONAS, {})).toEqual({ action: 'profile', argv: ['--help'], lang: 'pt-BR' });
    expect(parseArgs(['version'], PERSONAS, {})).toEqual({ action: 'version' });
  });

  it('show the help of a command of a command, a word of `rein team` with or without `team`', () => {
    for (const argv of [['help', 'stop'], ['help', 'team', 'stop'], ['help', 'stop', '--help']]) {
      expect(parseArgs(argv, PERSONAS, {})).toEqual({ action: 'team', argv: ['stop', '--help'] });
    }
    expect(parseArgs(['--pt', 'help', 'quota'], PERSONAS, {})).toEqual({ action: 'team', argv: ['quota', '--help'], lang: 'pt-BR' });
    expect(parseArgs(['help', 'context', 'new'], PERSONAS, {})).toEqual({ action: 'help', topic: 'context' });
    expect(parseArgs(['help', 'profile', 'add'], PERSONAS, {})).toEqual({ action: 'profile', argv: ['--help'] });
    expect(parseArgs(['help', 'version'], PERSONAS, {})).toEqual({ action: 'help', topic: 'version' });
    expect(parseArgs(['help', 'help'], PERSONAS, {})).toEqual({ action: 'help' });
  });

  it('show the help of every command and subcommand', () => {
    for (const [command, subs] of Object.entries(COMMANDS)) {
      for (const argv of [['help', command], ...subs.map((sub) => ['help', command, sub])]) expect(parseArgs(argv, PERSONAS, {}).action).not.toBe('launch');
    }
  });

  it.each([[['help', 'me']], [['help', 'me', 'fix', 'it']], [['help', 'constructor']], [['help', 'stop', 'the', 'server']], [['help', 'team', 'me']], [['help', 'context', 'me']], [['help', 'lead-session']], [['help', '--print-cmd']]])(
    'open nothing with words that name no command: %j',
    (argv) => {
      expect(() => parseArgs(argv, PERSONAS, {})).toThrow(`No help for "${argv.slice(1).join(' ')}".`);
    },
  );

  it.each([[['--', 'help']], [['help me fix it']], [['version', 'the', 'api']]])('stay a prompt quoted, after --, and for `version` with more words: %j', (argv) => {
    expect(parseArgs(argv, PERSONAS, {}).action).toBe('launch');
  });
});

describe('the nearest command', () => {
  it('is the closest one, and none for a word that is far from all', () => {
    expect(nearCommand('statsu', ['stop', 'status', 'set'])).toBe('status');
    expect(nearCommand('resme', ['remove', 'resume'])).toBe('resume');
    expect(nearCommand('payments', ['stop', 'status', 'set'])).toBeUndefined();
  });
});

describe('a team that is not saved', () => {
  it('is told apart from a mistyped subcommand, never one that rein gives itself', async () => {
    await expect(runTeam(['statsu'], new Map(), 'en')).rejects.toSatisfy((err) => err instanceof LocalizedError && err.localized(MENU_TEXTS.en).includes('rein team status?'));
    for (const name of ['payments', 'members']) await expect(runTeam([name], new Map(), 'en')).rejects.toThrow(`No saved team "${name}". See rein team list.`);
  });
});

describe('a suggested command and the options typed with the mistyped one', () => {
  const said = (argv: string[]): string => {
    try {
      parseArgs(argv, PERSONAS, {});
    } catch (err) {
      return (err as LocalizedError).localized(MENU_TEXTS.en);
    }
    throw new Error('not refused');
  };
  const request = (argv: string[]): string => said(argv).split('as the prompt: ')[1]!;

  it.each([
    [['--safe', 'tema'], 'rein --safe -- tema'],
    [['tema', '--safe'], 'rein --safe -- tema'],
    [['--mode', 'plan', 'tema', 'status'], "rein --mode plan -- 'tema status'"],
    [['--pt', '--with-my-setup', '--print-cmd', 'staus'], 'rein --pt --with-my-setup --print-cmd -- staus'],
    [['--lang=es', 'menu'], 'rein --lang es -- menu'],
    [['--profile', 'work', '--no-env', '--safe', 'tema'], 'rein --safe --profile work --no-env -- tema'],
    [['help', 'me'], "rein -- 'help me'"],
    [['help', 'me', '--safe'], "rein --safe -- 'help me'"],
    [['--pt', 'help', 'me'], "rein --pt -- 'help me'"],
    [['--profile', 'work', 'help', 'me'], "rein --profile work -- 'help me'"],
  ])('are in the line that sends the words: %j', (argv, line) => {
    expect(request(argv)).toBe(line);
  });

  /** The arguments of a suggested line as a shell reads it, for a line with no apostrophe. */
  const pasted = (line: string): string[] => [...line.matchAll(/'([^']*)'|(\S+)/g)].map(([, quoted, bare]) => quoted ?? bare!).slice(1);

  it.each([
    [['--safe', 'tema'], 'default', ['--', 'tema']],
    [['help', 'me', '--mode', 'plan'], 'plan', ['--', 'help me']],
    [['help', 'me', '--mode=plan'], 'plan', ['--', 'help me']],
    [['help', 'me', '--safe'], 'default', ['--', 'help me']],
    [['help', 'me', '--version', '--safe'], 'default', ['--', 'help me']],
    // claude's own flag stays an option, so it is claude that reads it.
    [['help', 'me', '--permission-mode', 'plan'], 'yolo', ['--permission-mode', 'plan', '--', 'help me']],
    [['status', '--permission-mode', 'plan'], 'yolo', ['--permission-mode', 'plan', '--', 'status']],
    [['status', '--permission-mode=plan'], 'yolo', ['--permission-mode=plan', '--', 'status']],
    // After `--` it is text of the request.
    [['help', 'me', '--', '--permission-mode', 'plan'], 'yolo', ['--', 'help me -- --permission-mode plan']],
  ])('asks for permission when pasted as the person did: %j', (argv, permission, passthrough) => {
    expect(parseArgs(pasted(request(argv)), PERSONAS, {})).toMatchObject({ options: { permission, passthrough } });
  });

  it('keeps the other options of rein typed after `help`', () => {
    expect(request(['help', 'me', '--with-my-setup'])).toBe("rein --with-my-setup -- 'help me'");
    expect(request(['help', 'me', '--print-cmd'])).toBe("rein --print-cmd -- 'help me'");
    expect(request(['help', 'me', '--architect'])).toBe("rein --architect -- 'help me'");
  });

  it('keeps the language on a command, and the permission only where the command takes it', () => {
    expect(said(['--safe', '--pt', 'contxt', 'new'])).toContain('rein --pt context new --safe?');
    expect(said(['--mode', 'plan', 'persona', 'copy'])).toContain('rein persona copy --mode plan?');
    expect(said(['--safe', 'context', 'status'])).toContain('rein context status?');
    expect(said(['--safe', 'resume'])).toContain('rein team resume?');
    expect(said(['--pt', 'tema', 'status'])).toContain('rein --pt team status?');
    expect(said(['--pt', 'status'])).toContain('rein --pt team status?');
    // `rein team --safe` alone does not run: a start takes the mode with the team's name.
    expect(said(['--safe', 'tema'])).toContain('rein team? A team is started by name, and the mode goes with it: rein team <name> --safe.');
    expect(said(['--mode', 'plan', 'tema'])).toContain('rein team <name> --mode plan.');
    expect(said(['tema'])).toContain('rein team? To send');
    expect(said(['contxt', 'new', '--permission-mode=plan'])).toContain('rein context new --mode plan?');
  });

  it.each([[['--safe', 'resume']], [['--mode', 'plan', 'tema', 'resume']], [['add', 'architect', '--permission-mode', 'plan']], [['--safe', 'refrseh']]])('says that a team keeps its own mode: %j', (argv) => {
    expect(said(argv)).toContain('? A team starts its members in the mode saved with it, not in the one you typed. To send');
  });

  it.each([[['resume']], [['--safe', 'status']], [['--mode', 'yolo', 'resume']]])('says nothing of it otherwise: %j', (argv) => {
    expect(said(argv)).not.toContain('saved with it');
  });
});


describe('a mistyped line that may hold a key', () => {
  const said = (argv: string[], lang: 'en' | 'pt-BR'): string => {
    try {
      parseArgs(argv, new Set(['developer']), {});
    } catch (err) {
      const { message } = err as LocalizedError;
      return `${message} ${(err as LocalizedError).localized(MENU_TEXTS[lang])}`;
    }
    throw new Error('not refused');
  };
  // Made up, and put together here so that no scanner takes the file for one that holds a key.
  const known = `sk-ant-${'made-up-'.repeat(3)}`;
  const unknown = 'a1b2c3d4'.repeat(5);

  it.each([
    [['profil', 'key', 'work', known], known, 'rein profile key?'],
    [['profil', 'key', 'work', unknown], unknown, 'rein profile key?'],
    [['profil', 'key', 'work', `API_KEY=madeup`], 'madeup', 'rein profile key?'],
    [['--safe', 'tell', 'developer-01', known], known, 'rein team tell?'],
    [['add', '--system-prompt', 'madeup'], 'madeup', 'rein team add?'],
    [['profil', 'add', '--mcp-config={"env":{"K":"madeup"}}'], 'madeup', 'rein profile add?'],
    [['menu', '--plugin-url', 'https://u:madeup@h/p'], 'madeup', 'rein'],
    [['help', 'me', known], known, ''],
    [['help', 'me', '--append-system-prompt', 'madeup'], 'madeup', ''],
    // What follows the profile's name of `profile key` is a key, whatever its form.
    [['profil', 'key', 'work', 'zz9'], 'zz9', 'rein profile key?'],
    [['profil', 'key', 'work', 'only/letters'], 'only/letters', 'rein profile key?'],
    [['help', 'profile', 'key', 'work', 'zz9'], 'zz9', ''],
    [['help', 'open', `https://host/hooks/${unknown}`], unknown, ''],
    [['help', 'me', 'DB_PASS=madeup'], 'madeup', ''],
    [['help', 'me', 'pwd=madeup'], 'madeup', ''],
    [['help', 'me', 'AUTH=madeup'], 'madeup', ''],
    [['help', 'me', 'api_key: madeup'], 'madeup', ''],
    [['tell', 'developer-01', 'api_key:', 'madeup'], 'madeup', 'rein team tell?'],
    // The name of a profile is written back with the line.
    [['--profile', known, 'stauts'], known, 'rein team status?'],
    [['--profile', known, 'help', 'me'], known, ''],
    [[`--profile=${known}`, 'menu'], known, 'rein'],
    // And so is the language.
    [['--lang', known, 'profil', 'add'], known, 'rein profile add?'],
    [['--lang', known, 'staus'], known, 'rein team status?'],
    [['--lang', known, 'add'], known, 'rein team add?'],
    [['--lang', known, 'help', 'me'], known, ''],
  ])('is not written again: %j', (argv, key, command) => {
    for (const lang of ['en', 'pt-BR'] as const) {
      const message = said(argv, lang);
      expect(message, message).not.toContain(key);
      expect(message).toContain(command);
      // No line to paste for the prompt: it is said in words.
      expect(message).not.toMatch(/rein (?:--\S+ )*-- /);
      expect(message).toMatch(lang === 'en' ? /may hold a key, so rein does not write/ : /(?:pode|podem) conter uma chave, então o rein não/);
    }
  });

  it('leaves the line in where no word can be a key', () => {
    expect(said(['profil', 'key', 'work'], 'en')).toContain("as the prompt: rein -- 'profil key work'");
    expect(said(['tell', 'developer-01', 'run the tests of claude-sonnet-4-5-20250929'], 'en')).toContain('as the prompt: rein -- ');
    expect(said(['help', 'me'], 'en')).toContain('rein -- \'help me\'');
    // A long file name is no token.
    expect(said(['help', 'fix', 'docs/adr/0028-only-the-repository-gives-context.md'], 'en')).toContain('rein -- ');
  });

  it.each(['--profile', '--lang'])('is not written again with the value of %s, in the warning of an unquoted request', (flag) => {
    const argv = [flag, known, '--model', 'opus', 'fix', 'it'];
    expect((parseArgs(argv, new Set(['developer']), {}) as { cut: object }).cut).toEqual({});
  });
});
