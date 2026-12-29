/** What the curator may be sent (ADR 0026): no item with a key or a .env value, and that filter runs before the slice. */
import { describe, expect, it } from 'vitest';
import { type Item, MAX_PROPOSALS, sendableItems } from '../../src/memory/curator-items.js';

const item = (text: string): Item => ({ kind: 'candidate', file: { name: text, text, body: text }, why: 'x' }) as unknown as Item;

describe('sendableItems leaves .env items out before the slice', () => {
  it('keeps a good item that MAX_PROPOSALS .env ones would otherwise crowd out', () => {
    const V = 'aB3dE5gH7jK9mN2pQ4';
    // 15 (= MAX_PROPOSALS) items that each hold the value, then one good item: 16 in all.
    const items = [...Array.from({ length: MAX_PROPOSALS }, (_, i) => item(`fact ${i} shows ${V}`)), item('keep the port 8080')];
    expect(items).toHaveLength(MAX_PROPOSALS + 1);
    // With the values, the .env items drop before the slice, so the good one survives.
    expect(sendableItems(items, [V]).map((one) => one.file.text)).toEqual(['keep the port 8080']);
    // Without them nothing filters the value, so the good one is pushed past the slice: the bug this fixes.
    expect(sendableItems(items).map((one) => one.file.text)).not.toContain('keep the port 8080');
  });
});
