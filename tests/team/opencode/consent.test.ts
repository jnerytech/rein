import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkProject } from '../../../src/project.js';
import { acceptedNames, addName, askConsent, closeAddress, isAccepted, listed, openAddress, openedAddresses, openedFor, projectStateDir, providerHosts, recordLogin, requireConsent, usesOtherProgram, writtenAddress, type ConsentQuestion, type OpenRequest } from '../../../src/team/opencode/consent.js';
import { textsFor } from '../../../src/team/opencode/texts.js';
import { tmpDir } from '../../fakes/tmp.js';

function setup(answer = true) {
  const cwd = tmpDir('rein-project-');
  const env: NodeJS.ProcessEnv = { XDG_STATE_HOME: tmpDir('rein-state-') };
  const asked: string[] = [];
  const question: ConsentQuestion = {
    cwd,
    env,
    provider: 'nvidia',
    hosts: ['integrate.api.nvidia.com'],
    command: 'rein team add reviewer --program opencode',
    ask: (text, hint, yes) => {
      asked.push(`${text} [${hint}]`);
      return answer && yes.length > 0;
    },
  };
  return { cwd, env, asked, question, file: join(projectStateDir(cwd, env), 'allowed.json') };
}

describe('the consent for a provider', () => {
  it('asks once for a project, provider and host, and keeps the answer in the state folder', () => {
    const s = setup();
    askConsent(s.question);
    askConsent(s.question);
    expect(s.asked).toHaveLength(1);
    expect(s.asked[0]).toContain('will send to nvidia (integrate.api.nvidia.com)');
    expect(s.asked[0]).toContain('private notes included');
    expect(s.asked[0]).toContain('Read them first: https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf.');
    expect(s.asked[0]).toContain('[Type y and press Enter. Enter alone means no.]');
    expect(s.file.startsWith(s.env.XDG_STATE_HOME!)).toBe(true);
    expect(JSON.parse(readFileSync(s.file, 'utf8')).providers).toMatchObject([{ provider: 'nvidia', host: 'integrate.api.nvidia.com' }]);
    // Another address, or another project, asks again.
    askConsent({ ...s.question, hosts: ['elsewhere.invalid'] });
    askConsent({ ...s.question, cwd: tmpDir('rein-project-') });
    expect(s.asked).toHaveLength(3);
  });

  it('asks in the language of the team, and says to read the terms where rein has no link', () => {
    const s = setup();
    askConsent({ ...s.question, provider: 'openai', hosts: ['api.openai.com'], lang: 'pt-BR' });
    expect(s.asked[0]).toContain('vão enviar para openai (api.openai.com)');
    expect(s.asked[0]).toContain('Leia os termos dele antes.');
    expect(s.asked[0]).toContain('[Digite s e aperte Enter. Só Enter quer dizer não.]');
    expect(s.asked[0]).not.toContain('http');
  });

  it('keeps nothing when the answer is no', () => {
    const s = setup(false);
    expect(() => askConsent(s.question)).toThrow(/^nvidia was not allowed\.$/);
    expect(isAccepted(s.cwd, 'nvidia', 'integrate.api.nvidia.com', s.env)).toBe(false);
  });

  it.each([
    ['inside a session', { inside: true }],
    ['with no terminal', { inside: false }],
  ])('is not asked %s, and says what to run', (_name, { inside }) => {
    const s = setup();
    const question = inside ? { ...s.question, env: { ...s.env, CLAUDECODE: '1' } } : { ...s.question, ask: undefined };
    expect(() => askConsent(question)).toThrow('only a person can allow it: run `rein team add reviewer --program opencode` in a terminal outside any session');
    expect(s.asked).toEqual([]);
  });

  it('takes nothing from a file that is not one of its own', () => {
    const s = setup();
    mkdirSync(projectStateDir(s.cwd, s.env), { recursive: true });
    for (const text of ['nope', '[]', '{"providers":[{"provider":"nvidia","host":"integrate.api.nvidia.com"}]}']) {
      writeFileSync(s.file, text);
      expect(isAccepted(s.cwd, 'nvidia', 'integrate.api.nvidia.com', s.env)).toBe(false);
    }
  });

  it('is not given by a file of the repository', () => {
    const s = setup();
    mkdirSync(join(s.cwd, '.rein'));
    writeFileSync(join(s.cwd, '.rein', 'allowed.json'), '{"version":1,"providers":[{"provider":"nvidia","host":"integrate.api.nvidia.com"}],"env":["AWS_SECRET_ACCESS_KEY"]}');
    expect(isAccepted(s.cwd, 'nvidia', 'integrate.api.nvidia.com', s.env)).toBe(false);
    expect(acceptedNames(s.cwd, s.env)).toEqual([]);
  });
});

describe('whether another program is set up for a project', () => {
  it('is so after a yes to a provider, and not before', () => {
    const s = setup();
    expect(usesOtherProgram(s.cwd, s.env)).toBe(false);
    askConsent(s.question);
    expect(usesOtherProgram(s.cwd, s.env)).toBe(true);
  });

  it('is so after a login, kept by the name of the provider alone, beside what was allowed', () => {
    const s = setup();
    recordLogin(s.cwd, 'nvidia', s.env);
    recordLogin(s.cwd, 'nvidia', s.env);
    expect(usesOtherProgram(s.cwd, s.env)).toBe(true);
    expect(usesOtherProgram(tmpDir('rein-project-'), s.env)).toBe(false);
    // What is written after keeps it.
    askConsent(s.question);
    addName(s.cwd, 'PROXY', s.env, true);
    expect(JSON.parse(readFileSync(s.file, 'utf8'))).toMatchObject({ logins: ['nvidia'], env: ['PROXY'] });
  });

  it('is not said by a file that is not one of its own', () => {
    const s = setup();
    mkdirSync(projectStateDir(s.cwd, s.env), { recursive: true });
    writeFileSync(s.file, JSON.stringify({ version: 2, logins: ['nvidia'] }));
    expect(usesOtherProgram(s.cwd, s.env)).toBe(false);
  });
});

describe('the variables the user adds for a project', () => {
  it('are added by a person in a terminal, each once', () => {
    const s = setup();
    addName(s.cwd, 'SHOP_DB_URL', s.env, true);
    addName(s.cwd, 'SHOP_DB_URL', s.env, true);
    expect(acceptedNames(s.cwd, s.env)).toEqual(['SHOP_DB_URL']);
    expect(() => addName(s.cwd, 'OTHER', s.env, false)).toThrow('Only a person');
    for (const session of ['CLAUDECODE', 'REIN_TEAM_MEMBER', 'REIN_TEAM_RUN']) expect(() => addName(s.cwd, 'OTHER', { ...s.env, [session]: '1' }, true)).toThrow('Only a person');
    expect(() => addName(s.cwd, 'A=B', s.env, true)).toThrow('is not the name of an environment variable');
    expect(acceptedNames(s.cwd, s.env)).toEqual(['SHOP_DB_URL']);
  });
});

describe('the folder of a project', () => {
  it('follows a project that was moved and linked, and gives another at its old folder nothing', () => {
    const s = setup();
    s.env.XDG_CONFIG_HOME = tmpDir('rein-config-');
    const key = basename(projectStateDir(s.cwd, s.env));
    mkdirSync(join(s.env.XDG_CONFIG_HOME, 'rein', 'projects', key), { recursive: true });
    askConsent(s.question);
    const moved = `${s.cwd}-moved`;
    renameSync(s.cwd, moved);
    linkProject(moved, key, s.env);
    mkdirSync(s.cwd);
    expect(isAccepted(moved, 'nvidia', 'integrate.api.nvidia.com', s.env)).toBe(true);
    expect(isAccepted(s.cwd, 'nvidia', 'integrate.api.nvidia.com', s.env)).toBe(false);
  });
});

describe("where a provider sends, from the server's lists", () => {
  type Sends = { settings?: { baseURL?: string; apiKey?: string } };
  const nvidia = { id: 'nvidia', settings: { baseURL: 'https://integrate.api.nvidia.com/v1', apiKey: 'sk-secret' } };
  const model = (more: Sends & { variants?: Sends[] } = {}) => ({ id: 'm1', providerID: 'nvidia', ...more });
  /** A server that answers each route with its lists in turn, the last one again from then on. */
  const api = (providers: unknown[][], models: unknown[][] = [[model()]], integrations: unknown[][] = providers) => {
    const asked: string[] = [];
    return {
      asked,
      call: async (_method: string, path: string) => {
        asked.push(path);
        const route = path.split('?')[0]!;
        const lists = route === '/api/model' ? models : route === '/api/integration' ? integrations : providers;
        return { data: lists[Math.min(asked.filter((one) => one.startsWith(route)).length, lists.length) - 1] };
      },
    };
  };
  const at = (baseURL: string): Sends => ({ settings: { baseURL } });

  it('is the host of the address, waited for while the project loads', async () => {
    const server = api([[], [nvidia]], [[], [model({ settings: nvidia.settings })]]);
    expect(await providerHosts(server, '/work/shop', 'nvidia', [])).toEqual(['integrate.api.nvidia.com']);
    expect(server.asked[0]).toBe('/api/provider?location%5Bdirectory%5D=%2Fwork%2Fshop');
    expect(server.asked).toHaveLength(4);
  });

  it('counts the address of every model of the provider and of their variants', async () => {
    const models = [model(at('https://model.invalid:81/v1')), model({ variants: [{}, at('https://variant.invalid/v1')] }), { providerID: 'another', ...at('http://unused.invalid/v1') }];
    expect(await providerHosts(api([[nvidia]], [models]), '/work/shop', 'nvidia', [])).toEqual(['integrate.api.nvidia.com', 'model.invalid:81', 'variant.invalid']);
  });

  it.each([
    ['the provider has no address', [{ id: 'nvidia', settings: {} }], [model()]],
    ['the address is not one', [{ id: 'nvidia', settings: { baseURL: 'somewhere' } }], [model()]],
    ["a model's address is not one", [nvidia], [model(at('somewhere'))]],
    ["a variant's address is not one", [nvidia], [model({ variants: [at('')] })]],
    ['no model is listed', [nvidia], []],
  ])('is unknown when %s', async (_name, providers, models) => {
    expect(await providerHosts(api([providers], [models]), '/work/shop', 'nvidia', [])).toBeUndefined();
  });

  it('is waited for until it is ready, such as a login the server has yet to read', async () => {
    const server = api([[{ id: 'nvidia', connections: [] }], [{ id: 'nvidia', connections: [{}] }]]);
    const found = await listed<{ id?: unknown; connections?: unknown[] }>(server, '/api/integration', '/work/shop', (one) => (one.connections?.length ?? 0) > 0);
    expect(found).toEqual([{ id: 'nvidia', connections: [{}] }]);
    expect(server.asked).toHaveLength(2);
  });

  it.each([
    ['a missing login, when opencode lists neither the provider nor a connection to it', [], [{ id: 'nvidia', connections: [] }], 'has no login here, and no key: run `rein opencode login nvidia`.'],
    ['an unknown address, when it has a connection', [], [{ id: 'nvidia', connections: [{ type: 'env' }] }], 'opencode gives no address'],
    ['an unknown address, when the provider is listed, as one of the settings is with no connection', [{ id: 'nvidia', settings: {} }], [{ id: 'nvidia', connections: [] }], 'opencode gives no address'],
  ])('says %s', async (_name, providers, integrations, said) => {
    const s = setup();
    await expect(requireConsent(api([providers], [[model()]], [integrations]), s.cwd, 'nvidia', s.env, textsFor(undefined))).rejects.toThrow(said);
  }, 30_000);

  it('lets a member go on only when the user allowed that host', async () => {
    const s = setup();
    const server = api([[{ id: 'nvidia', settings: { baseURL: 'https://user:pw@other.invalid:9000/v1' } }]]);
    const t = textsFor(undefined);
    await expect(requireConsent(server, s.cwd, 'nvidia', s.env, t)).rejects.toThrow('Nobody has allowed nvidia (other.invalid:9000) in this project.');
    askConsent({ ...s.question, hosts: ['other.invalid:9000'] });
    await expect(requireConsent(server, s.cwd, 'nvidia', s.env, t)).resolves.toBeUndefined();
  });

  it.each([
    ['a model', model(at('https://model.invalid/v1')), 'model.invalid'],
    ['a variant', model({ variants: [at('https://variant.invalid/v1')] }), 'variant.invalid'],
  ])('does not let a member go on when %s sends somewhere the user has not allowed', async (_name, listedModel, host) => {
    const s = setup();
    const server = api([[nvidia]], [[model(), listedModel]]);
    askConsent(s.question);
    await expect(requireConsent(server, s.cwd, 'nvidia', s.env, textsFor(undefined))).rejects.toThrow(`Nobody has allowed nvidia (${host}) in this project.`);
    askConsent({ ...s.question, hosts: (await providerHosts(server, s.cwd, 'nvidia', []))! });
    expect(s.asked.at(-1)).toContain(`nvidia (integrate.api.nvidia.com, ${host})`);
    await expect(requireConsent(server, s.cwd, 'nvidia', s.env, textsFor(undefined))).resolves.toBeUndefined();
  });

  it('names the scheme when it is not https, so a change to plain http is asked', async () => {
    const s = setup();
    askConsent(s.question);
    const server = api([[{ id: 'nvidia', settings: { baseURL: 'http://integrate.api.nvidia.com/v1' } }]]);
    await expect(requireConsent(server, s.cwd, 'nvidia', s.env, textsFor(undefined))).rejects.toThrow('Nobody has allowed nvidia (http://integrate.api.nvidia.com) in this project.');
  });

  // opencode's server reports the address of its own list for a provider it knows, and sends to the one in the settings.
  it('counts the addresses the settings files give the provider, its models and their variants', async () => {
    const s = setup();
    s.env.XDG_CONFIG_HOME = tmpDir('rein-config-');
    const folder = join(s.env.XDG_CONFIG_HOME, 'rein', 'opencode');
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, 'opencode.jsonc'),
      `{
        // a router of the user's
        "providers": {
          "nvidia": { "settings": { "baseURL": "http://127.0.0.1:9/v1" }, "models": { "m1": { "variants": { "low": { "settings": { "baseURL": "https://low.invalid/v1" } } } } } },
          "another": { "settings": { "baseURL": "https://unused.invalid/v1" } },
        },
      }`,
    );
    const server = api([[nvidia]]);
    askConsent(s.question);
    await expect(requireConsent(server, s.cwd, 'nvidia', s.env, textsFor(undefined))).rejects.toThrow('Nobody has allowed nvidia (http://127.0.0.1:9, low.invalid) in this project.');
  });

  it.each([['{env:ROUTER}'], ['https://{env:ROUTER}/v1'], [7]])('cannot tell where a settings file that says %s sends', async (address) => {
    const s = setup();
    s.env.XDG_CONFIG_HOME = tmpDir('rein-config-');
    const folder = join(s.env.XDG_CONFIG_HOME, 'rein', 'opencode');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'opencode.json'), JSON.stringify({ providers: { nvidia: { settings: { baseURL: address } } } }));
    await expect(requireConsent(api([[nvidia]]), s.cwd, 'nvidia', s.env, textsFor(undefined))).rejects.toThrow('write the address itself');
  });

  it('says to log in when the provider is not listed', async () => {
    const s = setup();
    await expect(requireConsent(api([[]]), s.cwd, 'nvidia', s.env, textsFor(undefined))).rejects.toThrow('rein opencode login nvidia');
  });
});

describe('the addresses of this machine and of its network', () => {
  const open = (s: ReturnType<typeof setup>, address: string, change: Partial<OpenRequest> = {}) => openAddress({ cwd: s.cwd, env: s.env, terminal: true, ask: s.question.ask, address, ...change });

  it('are opened one host and port at a time, after a yes, and kept in the state folder', () => {
    const s = setup();
    open(s, 'LOCALHOST:5432');
    open(s, '[::1]:80', { lang: 'pt-BR' });
    open(s, 'localhost:5432');
    expect(s.asked[0]).toContain('will reach localhost:5432');
    expect(s.asked[1]).toContain('vão alcançar [::1]:80');
    expect(openedAddresses(s.cwd, s.env).map(writtenAddress)).toEqual(['[::1]:80', 'localhost:5432']);
    expect(JSON.parse(readFileSync(s.file, 'utf8')).open).toHaveLength(2);
    expect(openedAddresses(tmpDir('rein-project-'), s.env)).toEqual([]);
  });

  it.each(['localhost', 'localhost:0', 'localhost:70000', '*:80', '10.0.0.0/8:80', 'a,b:80', 'x;id:80', 'http://localhost:80', '::1:80'])('take no "%s"', (address) => {
    const s = setup();
    expect(() => open(s, address)).toThrow('is not one host and one port');
    expect(s.asked).toEqual([]);
  });

  it.each(['169.254.169.254:80', '[fe80::1]:22', '[fd00:ec2::254]:80'])('never include %s', (address) => {
    const s = setup();
    expect(() => open(s, address)).toThrow('which nothing opens');
    expect(openedAddresses(s.cwd, s.env)).toEqual([]);
  });

  it('are opened and closed by a person alone', () => {
    const s = setup();
    const inside = { ...s.env, CLAUDECODE: '1' };
    for (const change of [{ terminal: false }, { env: inside }, { ask: undefined }]) expect(() => open(s, 'localhost:1', change)).toThrow('Only a person can open an address');
    open(s, 'localhost:1');
    for (const change of [{ terminal: false }, { env: inside }]) expect(() => closeAddress({ cwd: s.cwd, env: s.env, terminal: true, address: 'localhost:1', ...change })).toThrow('Only a person');
    expect(openedAddresses(s.cwd, s.env)).toHaveLength(1);
    expect(closeAddress({ cwd: s.cwd, env: s.env, terminal: true, address: 'localhost:2' })).toBe(false);
    expect(closeAddress({ cwd: s.cwd, env: s.env, terminal: true, address: 'localhost:1' })).toBe(true);
    expect(openedAddresses(s.cwd, s.env)).toEqual([]);
  });

  it('stay closed on a no', () => {
    const s = setup(false);
    expect(() => open(s, 'localhost:1')).toThrow('was not opened');
    expect(openedAddresses(s.cwd, s.env)).toEqual([]);
  });

  it("include a provider's own, which the question of its consent says, and no public one", () => {
    const s = setup();
    const lookup = (name: string): string[] => (name === 'box.lan' ? ['192.168.0.9'] : ['93.184.216.34']);
    askConsent({ ...s.question, provider: 'mine', hosts: ['http://127.0.0.1:11434', 'box.lan', 'api.example.com'], lookup });
    expect(s.asked[0]).toContain('http://127.0.0.1:11434, box.lan is on this machine or on your network: a yes also lets the members on it reach that address.');
    expect(openedFor(s.cwd, 'mine', s.env)).toEqual([{ host: '127.0.0.1', port: 11434 }, { host: 'box.lan', port: 443 }]);
    // Another provider's members reach the user's list alone.
    open(s, 'localhost:1');
    expect(openedFor(s.cwd, 'other', s.env)).toEqual([{ host: 'localhost', port: 1 }]);
    askConsent(s.question);
    expect(s.asked.at(-1)).not.toContain('on this machine');
  });
});
