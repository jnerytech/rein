import { describe, expect, it } from 'vitest';
import { cleanCounter, cleanOver, DEFAULT_MODEL_CALLS, limitsOf, normalizeModelCalls, parseModelCalls, modelCallsLoosening } from '../../src/shared/model-calls.js';

describe('model-call limits', () => {
  it('means the defaults when the record says nothing, off for off, and the defaults for nonsense', () => {
    expect(limitsOf(undefined)).toEqual(DEFAULT_MODEL_CALLS);
    expect(limitsOf({ off: true })).toBeUndefined();
    expect(limitsOf({ warn: 10, stop: 20 })).toEqual({ warn: 10, stop: 20 });
    expect(limitsOf({ stop: 100 })).toEqual({ warn: 100, stop: 200 });
    for (const bad of [null, 'off', 7, { warn: 9, stop: 2 }, { warn: -1, stop: 5 }, { warn: 1.5 }, { warn: 'x' }]) expect(limitsOf(bad)).toEqual(DEFAULT_MODEL_CALLS);
  });

  it('reads the text of the option', () => {
    expect(parseModelCalls('off', undefined)).toEqual({ off: true });
    expect(parseModelCalls('warn=100,stop=200', undefined)).toEqual({ warn: 100, stop: 200 });
    expect(parseModelCalls('stop=900', { warn: 300, stop: 600 })).toEqual({ warn: 300, stop: 900 });
    expect(parseModelCalls('warn=50', { warn: 300, stop: 600 })).toEqual({ warn: 50, stop: 600 });
    for (const bad of ['', 'warn', 'warn=0', 'warn=x', 'stop=600,stop=700', 'warn=700', 'warn=5,stop=5', 'max=3', 'warn=1=2', 'warn=1000000', 'off,warn=1']) {
      expect(() => parseModelCalls(bad, undefined), bad).toThrow();
    }
  });

  it('knows a saved team file that holds nonsense', () => {
    expect(normalizeModelCalls({ off: true })).toEqual({ off: true });
    expect(normalizeModelCalls({ warn: 5, stop: 9 })).toEqual({ warn: 5, stop: 9 });
    for (const bad of [null, 3, [], { off: false }, { off: true, warn: 1 }, { warn: 9, stop: 3 }, { speed: 1 }, { warn: '3' }]) expect(() => normalizeModelCalls(bad)).toThrow();
  });

  it('says what a change loosens: a higher number or off', () => {
    const was = { warn: 300, stop: 600 };
    expect(modelCallsLoosening(was, undefined)).toBe('off');
    expect(modelCallsLoosening(was, { warn: 300, stop: 601 })).toBe('stop');
    expect(modelCallsLoosening(was, { warn: 301, stop: 600 })).toBe('warn');
    expect(modelCallsLoosening(was, { warn: 300, stop: 600 })).toBeUndefined();
    expect(modelCallsLoosening(was, { warn: 10, stop: 20 })).toBeUndefined();
    expect(modelCallsLoosening(undefined, was)).toBeUndefined();
  });

  it('keeps only valid counters and members', () => {
    expect(cleanCounter({ turn: 'a', calls: 3, over: 5, streak: 2, paused: true, pauseTurn: 'b', text: 'x' })).toEqual({ turn: 'a', calls: 3, over: 5, streak: 2, paused: true, pauseTurn: 'b' });
    expect(cleanOver({ 'dev-1': { at: 5, paused: true }, __proto__: { at: 1 }, '-x': { at: 1 }, 'a;b': { at: 1 }, ok: { at: 'n' }, fine: { at: 9, text: 'z' } })).toEqual({ 'dev-1': { at: 5, paused: true }, fine: { at: 9 } });
    expect(cleanOver('x')).toEqual({});
  });
});
