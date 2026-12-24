/** The filter of sockets of an isolation (ADR 0021, section 5, item 6), read as the kernel reads it. */
import { describe, expect, it } from 'vitest';
import { PERL, socketFilter } from '../../../src/team/opencode/seccomp.js';

const ALLOW = 0x7fff0000;
const EPERM = 0x00050001;
const ENOSYS = 0x00050026;

/** What the filter answers to a call: its number, the processor mode it is made in and its first argument. */
function answer(hex: string, call: { nr: number; mode: number; first?: number }): number {
  const code = Buffer.from(hex, 'hex');
  const read: Record<number, number> = { 0: call.nr, 4: call.mode, 16: call.first ?? 0 };
  let held = 0;
  for (let at = 0; at < code.length / 8; at++) {
    const op = code.readUInt16LE(at * 8);
    const [yes, no] = [code.readUInt8(at * 8 + 2), code.readUInt8(at * 8 + 3)];
    const value = code.readUInt32LE(at * 8 + 4);
    if (op === 0x20) held = read[value]!;
    else if (op === 0x15) at += held === value ? yes : no;
    else if (op === 0x35) at += held >= value ? yes : no;
    else if (op === 0x06) return value;
    else throw new Error(`no such instruction: ${op}`);
  }
  throw new Error('the filter ran past its end');
}

describe.each([
  ['x64', 0xc000003e, 41, 0x40000003],
  ['arm64', 0xc00000b7, 198, 0x40000028],
] as const)('the filter of sockets on %s', (arch, mode, socket, mode32) => {
  const words = socketFilter(arch)!;
  const of = (nr: number, first?: number, as: number = mode): number => answer(words[4]!, { nr, mode: as, first });

  it('is installed by perl', () => {
    expect(words.slice(0, 2)).toEqual([PERL, '-e']);
  });

  it('opens a socket of UNIX, INET, INET6 and NETLINK and of no other kind', () => {
    const opened = Array.from({ length: 64 }, (_, family) => family).filter((family) => of(socket, family) === ALLOW);
    expect(opened).toEqual([1, 2, 10, 16]);
    for (const family of [0, 17, 38, 40, 44]) expect(of(socket, family)).toBe(EPERM);
  });

  it('refuses every call of another mode, and io_uring, and lets the other calls be', () => {
    // A call of 32 bits: `socketcall` and `socket` have numbers of their own there.
    for (const nr of [102, 359, socket]) expect(of(nr, 40, mode32)).toBe(ENOSYS);
    expect(of(425)).toBe(ENOSYS);
    expect(of(0)).toBe(ALLOW);
    expect(of(socket === 41 ? 198 : 41, 40)).toBe(ALLOW);
  });

  it('refuses the x32 mode', () => {
    expect(of(0x40000000 + socket, 40)).toBe(ENOSYS);
    expect(of(0x40000000)).toBe(ENOSYS);
  });
});

it('has no filter for a processor it has no numbers for', () => {
  expect(socketFilter('riscv64')).toBeUndefined();
});
