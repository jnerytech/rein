import { describe, expect, it } from 'vitest';
import { languageFlag, parseArgs, parseMcpArgs, UsageError } from '../src/args.js';

const personas = new Set(['architect', 'reviewer', 'persona-creator']);
const env = {};

function launch(argv: string[], e: NodeJS.ProcessEnv = env) {
  const parsed = parseArgs(argv, personas, e);
  if (parsed.action !== 'launch') throw new Error(`expected launch, got ${parsed.action}`);
  return parsed;
}

describe('parseArgs', () => {
  it('opens the menu with no arguments', () => {
    expect(parseArgs([], personas, env)).toEqual({ action: 'interactive' });
    expect(parseArgs(['-i'], personas, env)).toEqual({ action: 'interactive' });
  });

  it('opens the menu in a language given alone', () => {
    expect(parseArgs(['--pt'], personas, env)).toEqual({ action: 'interactive', lang: 'pt-BR' });
    expect(parseArgs(['--lang', 'es'], personas, env)).toEqual({ action: 'interactive', lang: 'es' });
    expect(parseArgs(['--lang=pt-BR'], personas, env)).toEqual({ action: 'interactive', lang: 'pt-BR' });
    expect(parseArgs(['-i', '--pt', '--safe'], personas, env)).toEqual({ action: 'interactive', lang: 'pt-BR' });
    // REIN_LANG is the menu's to read.
    expect(parseArgs(['-i'], personas, { REIN_LANG: 'pt-BR' })).toEqual({ action: 'interactive' });
  });

  it('launches, not the menu, when a language comes with anything else', () => {
    expect(launch(['--pt', '--safe']).options).toMatchObject({ lang: 'pt-BR', permission: 'default' });
    expect(launch(['--pt', '--plain']).options.lang).toBe('pt-BR');
    expect(launch(['--pt', 'olá']).options.passthrough).toEqual(['olá']);
  });

  it('takes a persona whose name starts with a digit', () => {
    const names = new Set(['3d-artist', 'architect']);
    for (const argv of [['--3d-artist', 'a chair'], ['--persona', '3d-artist', 'a chair']]) {
      expect(parseArgs(argv, names, env)).toMatchObject({ action: 'launch', options: { persona: '3d-artist', passthrough: ['a chair'] } });
    }
  });

  it('takes --<persona> and forwards the rest in order', () => {
    const { options } = launch(['--architect', '-c', '--model', 'opus', 'hello world']);
    expect(options.persona).toBe('architect');
    expect(options.permission).toBe('yolo');
    expect(options.lang).toBe('en');
    expect(options.passthrough).toEqual(['-c', '--model', 'opus', 'hello world']);
  });

  it('accepts --persona with a value', () => {
    expect(launch(['--persona', 'reviewer']).options.persona).toBe('reviewer');
    expect(launch(['--persona=reviewer']).options.persona).toBe('reviewer');
  });

  it('rejects two different personas', () => {
    expect(() => parseArgs(['--architect', '--reviewer'], personas, env)).toThrow(UsageError);
  });

  it('knows the lead as --lead; coordinator is no persona any more (ADR 0004)', () => {
    const builtins = new Set(['lead', 'architect']);
    expect(parseArgs(['--lead'], builtins, env)).toMatchObject({ action: 'launch', options: { persona: 'lead' } });
    expect(() => parseArgs(['--persona', 'coordinator'], builtins, env)).toThrow('Unknown persona "coordinator". Available: lead, architect.');
    // Like any other unknown name: not a persona, so it goes to claude as it is.
    expect(parseArgs(['--coordinator'], builtins, env)).toMatchObject({ options: { persona: undefined, passthrough: ['--coordinator'] } });
  });

  it('rejects an unknown --persona value', () => {
    expect(() => parseArgs(['--persona', 'nope'], personas, env)).toThrow(/Available: architect, reviewer/);
  });

  it('tells --persona-creator apart from --persona', () => {
    expect(launch(['--persona-creator']).options.persona).toBe('persona-creator');
    expect(launch(['--persona', 'persona-creator']).options.persona).toBe('persona-creator');
  });

  it('forwards unknown flags to claude', () => {
    expect(launch(['--plain', '--verbose']).options.passthrough).toEqual(['--verbose']);
  });

  it('handles permissions', () => {
    expect(launch(['--architect', '--safe']).options.permission).toBe('default');
    expect(launch(['--architect', '--mode', 'plan']).options.permission).toBe('plan');
    expect(() => parseArgs(['--mode', 'wild'], personas, env)).toThrow(/--mode must be/);
  });

  it('picks the language from flags, then REIN_LANG', () => {
    expect(launch(['--architect', '--pt']).options.lang).toBe('pt-BR');
    expect(launch(['--architect', '--lang=fr']).options.lang).toBe('fr');
    expect(launch(['--architect'], { REIN_LANG: 'pt-BR' }).options.lang).toBe('pt-BR');
    expect(launch(['--architect', '--lang', 'en'], { REIN_LANG: 'pt-BR' }).options.lang).toBe('en');
  });

  it('takes a language given by flag or REIN_LANG as chosen for the answers, English too', () => {
    expect(launch(['--architect', '--lang', 'en']).options.langChosen).toBe(true);
    expect(launch(['--architect'], { REIN_LANG: 'en' }).options.langChosen).toBe(true);
    expect(launch(['--architect']).options).not.toHaveProperty('langChosen');
  });

  it('stops parsing at --', () => {
    const { options } = launch(['--architect', '--', '--reviewer']);
    expect(options.persona).toBe('architect');
    expect(options.passthrough).toEqual(['--', '--reviewer']);
  });

  it('takes only a leading "context" as the subcommand', () => {
    expect(parseArgs(['context', 'link', 'shop-3fa9c1e2'], personas, env)).toEqual({ action: 'context', argv: ['link', 'shop-3fa9c1e2'] });
    expect(parseArgs(['context', 'link', '--help'], personas, env)).toEqual({ action: 'help', topic: 'context' });
    expect(parseArgs(['--architect', 'context'], personas, env)).toMatchObject({ action: 'launch' });
  });

  it('takes only a leading "project" as the subcommand', () => {
    expect(parseArgs(['project', 'store', 'repo', '--gitignore'], personas, env)).toEqual({ action: 'project', argv: ['store', 'repo', '--gitignore'] });
    expect(parseArgs(['project'], personas, env)).toEqual({ action: 'project', argv: [] });
    expect(parseArgs(['opencode', 'login', 'nvidia', '--pt'], personas, env)).toEqual({ action: 'opencode', argv: ['login', 'nvidia'], lang: 'pt-BR' });
    expect(parseArgs(['project', 'store', '--pt', '--gitignore'], personas, env)).toEqual({ action: 'project', argv: ['store', '--gitignore'], lang: 'pt-BR' });
    expect(parseArgs(['project', '--lang', 'pt-BR', 'store'], personas, env)).toEqual({ action: 'project', argv: ['store'], lang: 'pt-BR' });
    expect(parseArgs(['project', 'store', '--lang=en'], personas, env)).toEqual({ action: 'project', argv: ['store'], lang: 'en' });
    // The same after the words of every subcommand of these.
    for (const action of ['memory', 'context', 'persona', 'profile']) {
      expect(parseArgs([action, 'status', '--pt'], personas, env)).toEqual({ action, argv: ['status'], lang: 'pt-BR' });
      expect(parseArgs([action, '--lang', 'es', 'status', 'x'], personas, env)).toEqual({ action, argv: ['status', 'x'], lang: 'es' });
      expect(parseArgs(['--pt', action, 'status', '--lang=en'], personas, env)).toEqual({ action, argv: ['status'], lang: 'en' });
    }
    expect(parseArgs(['project', 'store', '--help'], personas, env)).toEqual({ action: 'help', topic: 'project' });
    expect(parseArgs(['--architect', 'project'], personas, env)).toMatchObject({ action: 'launch' });
  });

  it('takes the language after help and version as before them', () => {
    expect(parseArgs(['help', '--pt'], personas, env)).toEqual({ action: 'help' });
    expect(parseArgs(['version', '--lang', 'pt-BR'], personas, env)).toEqual({ action: 'version' });
    expect(parseArgs(['help', 'all', '--pt'], personas, env)).toEqual({ action: 'help', topic: 'all' });
    expect(parseArgs(['help', 'mcp'], personas, env)).toEqual({ action: 'help', topic: 'mcp' });
    expect(() => parseArgs(['help', 'all', 'of', 'us'], personas, env)).toThrow('No help for "all of us"');
    expect(parseArgs(['help', 'team', '--pt'], personas, env)).toEqual({ action: 'team', argv: ['--help'], lang: 'pt-BR' });
    expect(() => parseArgs(['help', 'me', '--pt'], personas, env)).toThrow('No help for "me"');
  });

  it('takes the language after a subcommand of the team, and leaves a start its own flags', () => {
    expect(parseArgs(['team', 'list', '--pt'], personas, env)).toEqual({ action: 'team', argv: ['list'], lang: 'pt-BR' });
    expect(parseArgs(['team', 'stop', 'shop-01', '--lang=pt-BR'], personas, env)).toEqual({ action: 'team', argv: ['stop', 'shop-01'], lang: 'pt-BR' });
    expect(parseArgs(['team', 'web', '--pt'], personas, env)).toEqual({ action: 'team', argv: ['web', '--pt'] });
  });

  it('handles --list, --help, --version and --print-cmd', () => {
    expect(parseArgs(['--list', '--pt'], personas, env)).toEqual({ action: 'list', lang: 'pt-BR' });
    expect(parseArgs(['--architect', '--help'], personas, env)).toEqual({ action: 'help' });
    expect(parseArgs(['--version'], personas, env)).toEqual({ action: 'version' });
    expect(launch(['--architect', '--print-cmd']).printCmd).toBe(true);
  });

  it('takes --last only with a persona', () => {
    expect(launch(['--architect', '--last']).last).toBe(true);
    expect(launch(['--architect']).last).toBe(false);
    expect(() => parseArgs(['--last'], personas, env)).toThrow(/--last needs a persona/);
  });

  it('requires a value for --lang', () => {
    expect(() => parseArgs(['--lang'], personas, env)).toThrow(/needs a value/);
  });
});

describe('a language before a subcommand', () => {
  it('goes to the team, and stays out of the way of the argv', () => {
    expect(parseArgs(['--pt', 'team'], personas, env)).toEqual({ action: 'team', argv: [], lang: 'pt-BR' });
    expect(parseArgs(['--lang', 'es', 'team', 'list'], personas, env)).toEqual({ action: 'team', argv: ['list'], lang: 'es' });
    expect(parseArgs(['--lang=pt-BR', 'team', 'list'], personas, env)).toEqual({ action: 'team', argv: ['list'], lang: 'pt-BR' });
    expect(parseArgs(['team', 'list'], personas, env)).toEqual({ action: 'team', argv: ['list'] });
  });

  it('reads note as a command of its own, with what follows as its arguments', () => {
    expect(parseArgs(['note'], personas, env)).toEqual({ action: 'note', argv: [] });
    expect(parseArgs(['--pt', 'note', 'how-to-build'], personas, env)).toEqual({ action: 'note', argv: ['how-to-build'] });
    expect(parseArgs(['note', '--profile', 'x'], personas, env)).toEqual({ action: 'note', argv: ['--profile', 'x'] });
    expect(parseArgs(['note', '--help'], personas, env)).toEqual({ action: 'help', topic: 'note' });
    expect(parseArgs(['memory', 'status'], personas, env)).toEqual({ action: 'memory', argv: ['status'] });
    expect(parseArgs(['memory', '--help'], personas, env)).toEqual({ action: 'help', topic: 'memory' });
  });

  it('rein setup takes its own words, and any other word makes it a request', () => {
    expect(parseArgs(['setup', 'facts'], personas, env)).toEqual({ action: 'setup', argv: ['facts'] });
    expect(parseArgs(['--pt', 'setup', 'show', 'all'], personas, env)).toEqual({ action: 'setup', argv: ['show', 'all'], lang: 'pt-BR' });
    expect(parseArgs(['setup', '-h'], personas, env)).toEqual({ action: 'help', topic: 'setup' });
    expect(parseArgs(['setup', 'the', 'tests'], personas, env)).toMatchObject({ action: 'launch' });
  });

  it('runs context and project in the subcommand, not as a launch', () => {
    expect(parseArgs(['--pt', 'context'], personas, env)).toMatchObject({ action: 'context', argv: [] });
    expect(parseArgs(['--pt', 'project', 'store'], personas, env)).toMatchObject({ action: 'project', lang: 'pt-BR' });
    expect(parseArgs(['project', 'store', '--pt'], personas, env)).toMatchObject({ action: 'project', lang: 'pt-BR' });
  });

  it('takes the language out of the arguments of rein profile, and leaves it its own -h', () => {
    expect(parseArgs(['profile', 'list', '--pt'], personas, env)).toEqual({ action: 'profile', argv: ['list'], lang: 'pt-BR' });
    expect(parseArgs(['--pt', 'profile', '--lang', 'en', 'list'], personas, env)).toEqual({ action: 'profile', argv: ['list'], lang: 'en' });
    expect(parseArgs(['profile', '--lang=es', '-h'], personas, env)).toEqual({ action: 'profile', argv: ['-h'], lang: 'es' });
    expect(parseArgs(['profile'], personas, env)).toEqual({ action: 'profile', argv: [] });
  });

  it('is still a launch when no subcommand follows', () => {
    expect(launch(['--pt', '--architect']).options).toMatchObject({ lang: 'pt-BR', persona: 'architect' });
  });
});

// Claude Code takes one argument as the prompt and drops the rest.
describe('the words of a request', () => {
  const sent = (...argv: string[]) => launch(argv).options.passthrough;

  it('reach claude as one argument', () => {
    expect(sent('add', 'a', 'login', 'page')).toEqual(['add a login page']);
    expect(sent('--safe', 'fix', '--pt', 'it')).toEqual(['fix it']);
    expect(sent('--architect', 'fix', 'the', 'login')).toEqual(['fix the login']);
    expect(sent('fix', 'the login page')).toEqual(['fix the login page']);
  });

  it.each(['-p', '--print', '-c', '--continue', '--verbose', '--dangerously-skip-permissions'])('do so after %s, which takes no value', (flag) => {
    expect(sent(flag, 'fix', 'it')).toEqual([flag, 'fix it']);
    expect(sent('--verbose', flag, 'fix', 'it')).toEqual(['--verbose', flag, 'fix it']);
  });

  it('do so after --, whatever stands before it, and cannot become options there', () => {
    expect(sent('--', 'fix', '-p', '--model', 'x')).toEqual(['--', 'fix -p --model x']);
    expect(sent('--add-dir', 'a', 'b', '--', 'fix', 'it')).toEqual(['--add-dir', 'a', 'b', '--', 'fix it']);
    expect(sent('--', 'mcp', 'list')).toEqual(['--', 'mcp list']);
  });

  it.each([
    [['  fix\nthe  bug ']],
    [['update the docs']],
    [['-p', 'two words']],
    [['--', 'two words']],
    [['--']],
    [[]],
  ])('stay byte for byte when they are one argument already: %j', (argv) => {
    expect(sent('--safe', ...argv)).toEqual(argv);
  });

  it.each([
    // A word may be the value of an option that claude reads.
    [['--add-dir', 'a', 'b']],
    [['--model', 'opus', 'fix', 'it']],
    [['--debug', 'fix', 'it']],
    [['-pc', 'fix', 'it']],
    // A flag that is not listed, as one a later claude adds.
    [['--new-flag', 'fix', 'it']],
    [['-p', '--new-flag', 'fix', 'it']],
    [['fix', '--verbose', 'it']],
    [['fix', 'it', '-c']],
  ])('are left as typed beside an option that may take them: %j', (argv) => {
    expect(sent(...argv)).toEqual(argv);
  });

  it.each(['agents', 'auth', 'doctor', 'install', 'mcp', 'plugin', 'project', 'remote-control', 'update', 'upgrade'])('leave claude its command %s', (command) => {
    expect(sent('--safe', command, 'some', 'thing')).toEqual([command, 'some', 'thing']);
    expect(sent('--verbose', command, 'some')).toEqual(['--verbose', command, 'some']);
    // With -p claude runs no command, so these are words of a request.
    expect(sent('-p', command, 'some', 'thing')).toEqual(['-p', `${command} some thing`]);
  });

  // claude runs these only as its first argument, and rein puts a flag ahead of the words.
  it('are joined after a word such as stop or rm', () => {
    expect(sent('stop', 'the', 'server')).toEqual(['stop the server']);
    expect(sent('rm', 'dead', 'code')).toEqual(['rm dead code']);
  });
});

describe('a request that claude would cut short', () => {
  const cut = (...argv: string[]) => launch(argv).cut;

  it.each([
    [['--model', 'opus', 'fix', 'it', 'now'], 'fix', ['--model', 'opus', 'fix it now']],
    [['--safe', '--pt', '--architect', '--model=opus', 'fix', 'it'], 'fix', ['--pt', '--safe', '--architect', '--model=opus', 'fix it']],
    [['--mode', 'plan', '--print-cmd', '--profile', 'work', '--effort', 'low', 'fix', 'it'], 'fix', ['--mode', 'plan', '--print-cmd', '--profile', 'work', '--effort', 'low', 'fix it']],
    [['fix', 'it', '-p'], 'fix', ['fix it', '-p']],
    [['--add-dir', 'a', 'b', '--verbose', 'fix', 'it'], 'fix', ['--add-dir', 'a', 'b', '--verbose', 'fix it']],
    [['-p', '--strict-mcp-config', 'add', 'a', 'page'], 'add', ['-p', '--strict-mcp-config', 'add a page']],
    [['-p', '--model', 'opus', 'mcp', 'list'], 'mcp', ['-p', '--model', 'opus', 'mcp list']],
  ])('gives the line that sends it whole: %j', (argv, first, args) => {
    expect(cut(...argv)).toEqual({ first, args });
    // That line is not cut in turn.
    expect(cut(...args)).toBeUndefined();
  });

  it.each([
    [['fix', 'it']],
    [['--model', 'opus', 'fix it']],
    // The words may be values: of an option that takes many, or one that may be left out, or one rein does not know.
    [['--add-dir', 'a', 'b']],
    [['--add-dir=a', 'fix', 'it']],
    [['--debug', 'fix', 'the', 'bug']],
    [['--resume', 'fix', 'it']],
    [['--new-flag', 'fix', 'it']],
    [['-pc', 'fix', 'it']],
    // Words apart from each other, a command of claude's, and what may hold a key.
    [['fix', '--verbose', 'it']],
    [['--model', 'opus', 'mcp', 'list']],
    [['--add-dir', 'a', '--', 'fix', 'it']],
    [['--model', 'opus', 'fix', '--', 'it']],
  ])('says nothing where rein cannot tell: %j', (argv) => {
    expect(cut(...argv)).toBeUndefined();
  });

  it.each([
    // A printed line would hide the value of the settings, or repeat what may be a key.
    [['--settings', 's.json', 'fix', 'it']],
    [['--settings=s.json', 'fix', 'it']],
    [['--settings', '{"env":{}}', 'fix', 'it']],
    [['--agents={}', 'fix', 'it']],
    [['--plugin-url', 'https://h/p.zip', 'fix', 'it']],
    [['--append-system-prompt', 'the key is k', 'fix', 'it']],
    [['--system-prompt=the key is k', 'fix', 'it']],
    [['--model', 'opus', 'open', 'https://user:key@h/x']],
    [['--model', 'opus', 'open', 'https://h/x?key=1']],
  ])('warns with no line, and repeats no word, where one cannot be shown: %j', (argv) => {
    expect(cut(...argv)).toEqual({});
  });
});

describe('languageFlag', () => {
  it('finds --lang or --pt wherever they are, and nothing after --', () => {
    expect(languageFlag(['team', 'build', '--pt'])).toBe('pt-BR');
    expect(languageFlag(['--developer', '--lang', 'es', '--lang=pt-BR'])).toBe('pt-BR');
    expect(languageFlag(['--developer', '--', '--pt'])).toBeUndefined();
    expect(languageFlag(['team', 'stop'])).toBeUndefined();
  });
});

describe('rein mcp config', () => {
  it('reads the client, the folders and the language flags, the client being Claude Desktop by default', () => {
    expect(parseMcpArgs(['config'])).toEqual({ client: 'claude-desktop' });
    expect(parseMcpArgs(['config', '--client=claude-code', '--only', '/a', '--only=/b', '--pt', '--lang', 'en'])).toEqual({ client: 'claude-code', only: ['/a', '/b'] });
    expect(parseMcpArgs(['config', '-h'])).toEqual({ help: true });
  });

  it('refuses what it does not know, and keeps the options of config off the server', () => {
    for (const argv of [['config', '--client'], ['config', '--client', 'cursor'], ['config', '--allow', 'stop'], ['config', 'shop'], ['--client', 'claude-code'], ['--pt']]) expect(() => parseMcpArgs(argv)).toThrow();
  });
});
