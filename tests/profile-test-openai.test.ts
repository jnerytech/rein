import { afterEach, describe, expect, it, vi } from 'vitest';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { addProfile, testProfile } from '../src/profile-command.js';
import { startFakeGateway, type FakeGateway } from './fakes/openai-gateway.js';
import { profileSetup, scripted } from './fakes/profile-io.js';

const KEY = 'sk-FAKE-test-key-0123456789';
const gateways: FakeGateway[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(gateways.splice(0).map((gateway) => gateway.close()));
});

/** A fake gateway of chat-completions, and a profile `acme` of `openai` that points at it; `model` is the default (opus) model name. */
async function setup(model: string, extra = '') {
  const gateway = await startFakeGateway();
  gateways.push(gateway);
  const w = profileSetup();
  w.put(
    w.userFile,
    `REIN_ACME_GATEWAY_URL='${gateway.url}'\nREIN_ACME_GATEWAY_KEY='${KEY}'\nREIN_ACME_GATEWAY_API='openai'\nREIN_ACME_MODEL_OPUS='${model}'\nREIN_ACME_MODEL_HAIKU='gw-haiku'\nREIN_ACME_MODEL_DEFAULT='opus'\n${extra}`,
  );
  return { w, gateway, out: () => w.lines.join('\n') };
}

describe('rein profile test, profile of an OpenAI gateway', () => {
  it('goes through the translator: a request for each family, then a stream and a stream with a tool, all to /chat/completions', async () => {
    const { w, gateway, out } = await setup('gw-opus-TOOL');
    expect(await testProfile(w.io(), 'acme')).toBe(true);
    expect(gateway.requests.map((seen) => seen.url)).toEqual(Array(4).fill('/v1/chat/completions'));
    const bodies = gateway.requests.map((seen) => JSON.parse(seen.body) as { model: string; stream?: boolean; tools?: unknown[] });
    expect(bodies.map((body) => body.model)).toEqual(['gw-opus-TOOL', 'gw-haiku', 'gw-opus-TOOL', 'gw-opus-TOOL']);
    // The translator always asks the gateway for a stream; the tools are the third and the fourth ones' difference.
    expect(bodies.map((body) => Boolean(body.tools?.length))).toEqual([false, false, false, true]);
    expect(gateway.requests[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(out().split('\n')).toHaveLength(4);
    expect(out()).toContain('tool call (gw-opus-TOOL): answered.');
    expect(out()).not.toContain(KEY);
    expect(gateway.open()).toBe(0);
  });

  it('says plainly when the model did not call the tool', async () => {
    const { w, out } = await setup('gw-opus');
    expect(await testProfile(w.io(), 'acme')).toBe(false);
    expect(out()).toContain('this model does not seem to call tools: Claude Code will not do much');
  });

  it('says the same in Portuguese', async () => {
    const { w, out } = await setup('gw-opus');
    expect(await testProfile(w.io({ texts: MENU_TEXTS['pt-BR'] }), 'acme')).toBe(false);
    expect(out()).toContain('parece não chamar ferramentas');
  });

  it('gives the tool check room to reason, and says it could not tell when the answer is cut first', async () => {
    const { w, gateway, out } = await setup('gw-THINKLONG');
    expect(await testProfile(w.io(), 'acme')).toBe(false);
    expect(JSON.parse(gateway.requests.at(-1)!.body)).toMatchObject({ max_tokens: 2048 });
    expect(out()).toContain("could not tell whether this model calls tools");
    expect(out()).not.toContain('does not seem to call tools');
    expect(await testProfile(w.io({ texts: MENU_TEXTS['pt-BR'] }), 'acme')).toBe(false);
    expect(out()).toContain('não deu para saber se este modelo chama ferramentas');
  });

  it.each([
    ['no line', '', undefined],
    ['off', "REIN_ACME_THINKING='off'\n", { enable_thinking: false }],
    ['on', "REIN_ACME_THINKING='on'\n", { enable_thinking: true }],
  ])('sends the reasoning field only as the profile says: %s', async (_, line, sent) => {
    const { w, gateway, out } = await setup('gw-opus-TOOL', line);
    expect(await testProfile(w.io(), 'acme')).toBe(true);
    for (const seen of gateway.requests) expect(JSON.parse(seen.body).chat_template_kwargs).toEqual(sent);
    expect(out()).not.toContain('refused the field');
  });

  it('says once that the gateway refused the field that turns reasoning off, and tests without it', async () => {
    const { w, out } = await setup('gw-opus-TOOL-NOFIELD', "REIN_ACME_THINKING='off'\n");
    expect(await testProfile(w.io(), 'acme')).toBe(true);
    expect(out().match(/refused the field that turns reasoning off/g)).toHaveLength(1);
    expect(out()).not.toContain('SECRET-ECHO');
  });

  it.each([
    ['R401', 'the gateway refused the key of profile acme'],
    ['R403', 'access denied by the gateway'],
    ['R404', 'the address or the name of the model gw-R404 is wrong'],
    ['R405', 'the address does not look like an OpenAI gateway'],
    ['JSONBODY', 'something that is not a chat-completions answer'],
    ['R302', 'the gateway redirected the request'],
    ['R500', 'the gateway answered with status 500'],
    ['R400', 'the gateway answered with status 400'],
  ])('says the class of a gateway that answers %s, never its body', async (marker, text) => {
    const { w, gateway, out } = await setup(`gw-${marker}`);
    expect(await testProfile(w.io(), 'acme')).toBe(false);
    expect(out()).toContain(text);
    expect(out()).not.toContain('SECRET-ECHO');
    expect(out()).not.toContain(KEY);
    // The default model failed: the two checks that need it are not asked.
    expect(gateway.requests).toHaveLength(2);
  });

  it.each(['RESETMID', 'BADJSON', 'TOOLCUT', 'CTXCODE', 'STALL'])('says the answer was not finished, and no status, when the gateway breaks it in the middle (%s)', async (marker) => {
    const { w, out } = await setup(`gw-${marker}`);
    expect(await testProfile(w.io({ timeoutMs: 400 }), 'acme')).toBe(false);
    expect(out()).toContain('the gateway did not finish its answer properly');
    expect(out()).not.toContain('status');
    expect(out()).not.toContain('sk-FAKE-gateway-key-leak');
    expect(out()).not.toContain(KEY);
  });

  it('says it in Portuguese too', async () => {
    const { w, out } = await setup('gw-RESETMID');
    await testProfile(w.io({ texts: MENU_TEXTS['pt-BR'], timeoutMs: 400 }), 'acme');
    expect(out()).toContain('o gateway não terminou a resposta direito');
  });

  it('says it timed out when the gateway says nothing', async () => {
    const { w, out } = await setup('gw-MUTE');
    expect(await testProfile(w.io({ timeoutMs: 300 }), 'acme')).toBe(false);
    expect(out()).toContain('timed out');
    // The translator never uses a proxy either: the note must not say that a session would still work.
    expect(out()).toContain('does not work with this profile');
    expect(out()).not.toContain('still works in a session');
  });

  it('says it timed out in Portuguese too', async () => {
    const { w, out } = await setup('gw-MUTE');
    await testProfile(w.io({ texts: MENU_TEXTS['pt-BR'], timeoutMs: 300 }), 'acme');
    expect(out()).toContain('não funciona com este perfil');
  });

  it('says it could not reach a gateway that is not there', async () => {
    const { w, gateway, out } = await setup('gw-opus');
    await gateway.close();
    expect(await testProfile(w.io(), 'acme')).toBe(false);
    expect(out()).toContain('the gateway could not be reached');
  });

  it('does not send the key when the certificate check is off', async () => {
    const { w, gateway, out } = await setup('gw-opus');
    w.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    expect(await testProfile(w.io(), 'acme')).toBe(false);
    expect(out()).toContain('NODE_TLS_REJECT_UNAUTHORIZED=0');
    expect(gateway.requests).toEqual([]);
  });

  it('refuses an address the translator does not accept, and sends nothing', async () => {
    const { w, gateway, out } = await setup('gw-opus');
    w.put(w.userFile, `REIN_ACME_GATEWAY_URL='https://gateway.example.test/v1/%2e%2e/x'\nREIN_ACME_GATEWAY_KEY='${KEY}'\nREIN_ACME_GATEWAY_API='openai'\nREIN_ACME_MODEL_OPUS='gw-opus'\n`);
    expect(await testProfile(w.io(), 'acme')).toBe(false);
    expect(out()).toContain('is not one the translator accepts');
    expect(gateway.requests).toEqual([]);
  });

  it('is what answers "Test the models now?" after add', async () => {
    const gateway = await startFakeGateway();
    gateways.push(gateway);
    const w = profileSetup();
    const prompter = scripted(['gw-opus-TOOL', '', '', '', 'none', 'none', 'user', KEY, true, true]);
    await addProfile(w.io({ terminal: true, prompter }), 'acme', { url: gateway.url, api: 'openai', thinking: 'off', models: {}, overwrite: false });
    expect(prompter.asked.at(-1)).toBe(MENU_TEXTS.en.profileCmd.qTest);
    expect(gateway.requests.length).toBeGreaterThan(0);
    expect(gateway.requests.every((seen) => seen.url === '/v1/chat/completions')).toBe(true);
    expect(w.lines.join('\n')).toContain('tool call (gw-opus-TOOL): answered.');
    expect(w.lines.join('\n')).not.toContain(KEY);
  });
});
