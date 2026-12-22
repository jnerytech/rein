import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerWithin, ended, isOutOfTime, timeLeft } from '../src/deadline.js';

// What the programs asked during a query of `rein mcp` get (ADR 0020), and when their answer is missing.

afterEach(() => {
  answerWithin();
  vi.useRealTimers();
});

const killedForTime = () => spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { timeout: 50 }).error;

describe('the time of a query', () => {
  it('limits nothing outside a query', () => {
    expect(timeLeft()).toBeUndefined();
    ended(killedForTime());
    expect(isOutOfTime()).toBe(false);
  });

  it('gives what is left, at least a millisecond, and ends with it', () => {
    vi.useFakeTimers({ now: 1000 });
    answerWithin(500);
    vi.setSystemTime(1200);
    expect(timeLeft()).toBe(300);
    expect(isOutOfTime()).toBe(false);
    vi.setSystemTime(1600);
    expect(timeLeft()).toBe(1);
    expect(isOutOfTime()).toBe(true);
  });

  it('is out when a program was killed for time, whatever the clock says, until the next query', () => {
    const error = killedForTime();
    vi.useFakeTimers({ now: 1000 });
    answerWithin(500);
    ended(error);
    expect(isOutOfTime()).toBe(true);
    answerWithin(500);
    expect(isOutOfTime()).toBe(false);
  });

  it('takes another failure for an answer', () => {
    answerWithin(60_000);
    ended(spawnSync('a-program-that-is-not-there').error);
    ended(undefined);
    expect(isOutOfTime()).toBe(false);
  });
});
