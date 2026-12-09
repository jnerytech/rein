import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isFolderTrusted } from '../../src/team/trust.js';

describe('folder trust', () => {
  it('accepts a trusted folder or parent, refuses the rest', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rein-trust-'));
    const config = join(dir, '.claude.json');
    writeFileSync(config, JSON.stringify({ projects: { '/repos/imgx': { hasTrustDialogAccepted: true }, '/repos/no': {} } }));
    expect(isFolderTrusted('/repos/imgx', config)).toBe(true);
    expect(isFolderTrusted('/repos/imgx/src', config)).toBe(true);
    expect(isFolderTrusted('/repos/no', config)).toBe(false);
    expect(isFolderTrusted('/elsewhere', config)).toBe(false);
    expect(isFolderTrusted('/elsewhere', join(dir, 'missing.json'))).toBe(true);
  });
});
