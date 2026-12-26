/**
 * The filter of sockets of everything that runs in an isolation (ADR 0021, section 5, item 6). A network namespace does
 * not hold every kind: in WSL, `AF_VSOCK` reaches services of the Windows host from any of them. So a seccomp filter
 * lets a process open sockets of UNIX, INET, INET6 and NETLINK only, and it holds for every child. `perl` installs it:
 * node and `unshare` cannot.
 */

export const PERL = '/usr/bin/perl';

interface Machine {
  /** The kernel's name of the processor's own call mode. */
  audit: number;
  /** The numbers of `socket` and `prctl`. */
  socket: number;
  prctl: number;
}

const MACHINES: Partial<Record<NodeJS.Architecture, Machine>> = {
  x64: { audit: 0xc000003e, socket: 41, prctl: 157 },
  arm64: { audit: 0xc00000b7, socket: 198, prctl: 167 },
};

// The four instructions of a filter that this one is made of (`linux/filter.h`).
const LOAD = 0x20;
const EQUAL = 0x15;
const AT_LEAST = 0x35;
const RETURN = 0x06;

const ALLOW = 0x7fff0000;
const EPERM = 0x00050001;
const ENOSYS = 0x00050026;

/** Where the call, its processor mode and its first argument are in what the filter reads. */
const CALL = 0;
const MODE = 4;
const FIRST_ARGUMENT = 16;

/** Calls from this number on are of the x32 mode. */
const X32 = 0x40000000;
/** It can open sockets with no call that a filter sees. */
const IO_URING_SETUP = 425;
/** AF_UNIX, AF_INET, AF_INET6 and AF_NETLINK. */
const FAMILIES = [1, 2, 10, 16];
/** AF_VSOCK: what the filter is tried with. */
const VSOCK = 40;

/** One instruction: what it does, how many it skips where it is true or false, and its number. */
type Instruction = readonly [code: number, yes: number, no: number, value: number];

function instructions({ audit, socket }: Machine): Instruction[] {
  return [
    // Another processor mode, 32 bits among them: no call at all.
    [LOAD, 0, 0, MODE],
    [EQUAL, 1, 0, audit],
    [RETURN, 0, 0, ENOSYS],
    [LOAD, 0, 0, CALL],
    [AT_LEAST, 0, 1, X32],
    [RETURN, 0, 0, ENOSYS],
    [EQUAL, 0, 1, IO_URING_SETUP],
    [RETURN, 0, 0, ENOSYS],
    [EQUAL, 1, 0, socket],
    [RETURN, 0, 0, ALLOW],
    [LOAD, 0, 0, FIRST_ARGUMENT],
    ...FAMILIES.map((family, i): Instruction => [EQUAL, FAMILIES.length - i, 0, family]),
    [RETURN, 0, 0, EPERM],
    [RETURN, 0, 0, ALLOW],
  ];
}

/** The filter as the kernel reads it, in hexadecimal. */
function encoded(machine: Machine): string {
  return instructions(machine)
    .map(([code, yes, no, value]) => {
      const one = Buffer.alloc(8);
      one.writeUInt16LE(code, 0);
      one.writeUInt8(yes, 2);
      one.writeUInt8(no, 3);
      one.writeUInt32LE(value, 4);
      return one.toString('hex');
    })
    .join('');
}

/** `close_range`, with the same number on every processor. */
const CLOSE_RANGE = 436;

/**
 * No new privileges, then the filter; a socket it refuses is tried before the program takes this process. No open file
 * but the standard ones passes to it: an open socket would be used past the filter.
 */
const INSTALL = String.raw`
my ($prctl, $hex) = (shift, shift);
my $code = pack('H*', $hex);
my $filter = pack('Sx6P', length($code) / 8, $code);
syscall($prctl + 0, 38, 1, 0, 0, 0) == 0 && syscall($prctl + 0, 22, 2, $filter, 0, 0) == 0 or die "rein: the filter of sockets cannot be installed: $!\n";
die "rein: the filter of sockets let one through\n" if socket(my $tried, ${VSOCK}, 1, 0);
syscall(${CLOSE_RANGE}, 3, 0xffffffff, 0) == 0 or die "rein: the filter of sockets cannot be installed: the open files cannot be closed: $!\n";
exec { $ARGV[0] } @ARGV or die "rein: $ARGV[0] cannot be run: $!\n";
`;

/** The words that, put before a command, run it under the filter. Undefined on a processor rein has no numbers for. */
export function socketFilter(arch: NodeJS.Architecture = process.arch): readonly string[] | undefined {
  const machine = MACHINES[arch];
  return machine && [PERL, '-e', INSTALL, String(machine.prctl), encoded(machine)];
}
