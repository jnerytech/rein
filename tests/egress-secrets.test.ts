/** The .env values the curator (ADR 0026) and the document translator (ADR 0034) keep out of what they send. */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { envSecretValues } from '../src/egress-secrets.js';
import { holdsEnvValue, splitsEnvValue } from '../src/secret-env.js';
import { memoryProject } from './fakes/memory.js';
import { write } from './fakes/repo.js';

describe('envSecretValues', () => {
  it('lists the .env values the vault withholds, as they are and URL-encoded, and leaves common values out', () => {
    const p = memoryProject();
    write(
      join(p.root, '.env'),
      ['API_SECRET=aB3dE5gH7jK9mN2pQ4', 'DATABASE_URL=postgres://u:pa%23ss-word9@db/x', 'HOST=localhost', 'NODE_ENV=development', 'REGION=us-east-1'].join('\n') + '\n',
    );
    const values = envSecretValues(p.root);
    // The machine-made secret and both spellings of an address password are kept out.
    expect(values).toContain('aB3dE5gH7jK9mN2pQ4');
    expect(values).toContain('pa%23ss-word9');
    expect(values).toContain('pa#ss-word9');
    // Common values are not, so ordinary text is never held back for them.
    for (const common of ['localhost', 'development', 'us-east-1']) expect(values).not.toContain(common);
    expect(holdsEnvValue('deploy to us-east-1 at localhost in development', values)).toBe(false);
    // A text that holds a value, as it is or URL-encoded, is caught.
    expect(holdsEnvValue('the token aB3dE5gH7jK9mN2pQ4 leaked', values)).toBe(true);
    expect(holdsEnvValue('the password is pa#ss-word9 here', values)).toBe(true);
    expect(holdsEnvValue('the url carries pa%23ss-word9', values)).toBe(true);
  });

  it('is empty with no .env, so the curator and the translator go on as before', () => {
    const p = memoryProject();
    expect(envSecretValues(p.root)).toEqual([]);
    expect(holdsEnvValue('anything at all', [])).toBe(false);
  });
});

describe('splitsEnvValue: a value broken over lines', () => {
  const V = 'aB3dE5gH7jK9mN2pQ4';
  const W = 'zY9xW7vU5tS3rQ1pO6';
  const values = [V, W];

  it('is caught even when another value stands whole on a line', () => {
    expect(splitsEnvValue(`${V.slice(0, 9)}\n${V.slice(9)}`, values)).toBe(true);
    // reviewer-01's case: W whole on one line must not mask V split over the next two.
    const text = `token=${W}\nkey=${V.slice(0, 9)}\n${V.slice(9)}`;
    expect(splitsEnvValue(text, values)).toBe(true);
    expect(holdsEnvValue(text, values)).toBe(true);
  });

  it('is caught when the next line is indented', () => {
    expect(splitsEnvValue(`key=${V.slice(0, 9)}\n      ${V.slice(9)}`, values)).toBe(true);
  });

  it('does not fire on a value whole on one line (the per-line check holds that), on prose, or with no values', () => {
    expect(splitsEnvValue(`the secret is ${V} today`, values)).toBe(false);
    expect(splitsEnvValue('an ordinary sentence\nthat wraps over two lines', values)).toBe(false);
    expect(splitsEnvValue('', values)).toBe(false);
    expect(splitsEnvValue(`${V.slice(0, 9)}\n${V.slice(9)}`, [])).toBe(false);
  });
});
