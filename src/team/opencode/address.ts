/**
 * What the address of a host is, for the proxy of an isolated member (ADR 0021, section 5, item 6): of the internet, or
 * of this machine or a private network, which the member does not reach unless the user opened it. An address is always
 * compared by its bytes, never as text.
 */
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

/** A host as a URL writes it: lower case, an IPv4 address in its usual form, no brackets and no dot at the end. */
export function canonicalHost(host: string): string | undefined {
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  const six = isIP(bare.split('%')[0]!) === 6;
  // Brackets are for an IPv6 address alone.
  if (bare !== host && !six) return undefined;
  const written = six ? `[${bare.split('%')[0]}]` : bare;
  // What could be read as more than a host: a port, a path, a user.
  if (written === '' || /[\s/?#@\\]/.test(written) || (!written.startsWith('[') && written.includes(':'))) return undefined;
  if (!URL.canParse(`http://${written}/`)) return undefined;
  const { hostname } = new URL(`http://${written}/`);
  return hostname.startsWith('[') ? hostname.slice(1, -1) : hostname.replace(/\.$/, '') || undefined;
}

/** The 4 or 16 bytes of an IP address; undefined for anything else. */
function bytesOf(address: string): number[] | undefined {
  const bare = address.split('%')[0]!;
  if (isIP(bare) === 4) return bare.split('.').map(Number);
  if (isIP(bare) !== 6) return undefined;
  // A URL writes it with hexadecimal groups only, an IPv4 ending too.
  const [head, tail] = new URL(`http://[${bare}]/`).hostname.slice(1, -1).split('::') as [string, string?];
  const groups = (part: string | undefined): number[] => (part ? part.split(':').map((group) => Number.parseInt(group, 16)) : []);
  const before = groups(head);
  const after = groups(tail);
  const all = [...before, ...new Array<number>(8 - before.length - after.length).fill(0), ...after];
  return all.flatMap((group) => [group >> 8, group & 0xff]);
}

/** A network: its address and how many bits of it name it. */
type Range = readonly [string, number];

function inRange(bytes: readonly number[], [network, bits]: Range): boolean {
  const of = bytesOf(network)!;
  if (of.length !== bytes.length) return false;
  for (let i = 0; i * 8 < bits; i++) {
    const mask = bits - i * 8 >= 8 ? 0xff : (0xff << (8 - (bits - i * 8))) & 0xff;
    if ((bytes[i]! & mask) !== (of[i]! & mask)) return false;
  }
  return true;
}

const within = (bytes: readonly number[], ranges: readonly Range[]): boolean => ranges.some((range) => inRange(bytes, range));

/** Never opened: in a cloud these give logins of the machine. */
const NEVER: readonly Range[] = [
  ['169.254.0.0', 16],
  ['fe80::', 10],
  ['fd00:ec2::254', 128],
];

const PRIVATE: readonly Range[] = [
  ...NEVER,
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['ff00::', 8],
  // The translation of a local network's own, which ends in an IPv4 address of it.
  ['64:ff9b:1::', 48],
];

/** IPv6 addresses that stand for an IPv4 one, and where in them it is. */
const CARRIES: readonly (readonly [Range, number])[] = [
  [['::ffff:0:0', 96], 12],
  [['::', 96], 12],
  [['64:ff9b::', 96], 12],
  [['2002::', 16], 2],
];

/** The address, and the IPv4 one it stands for when it does. */
function forms(address: string): number[][] {
  const bytes = bytesOf(address);
  if (!bytes) return [];
  const carried = CARRIES.find(([range]) => inRange(bytes, range));
  // `::` and `::1` are addresses of their own, not an IPv4 one.
  const own = within(bytes, [['::', 128], ['::1', 128]]);
  return carried && !own ? [bytes, bytes.slice(carried[1], carried[1] + 4)] : [bytes];
}

/** The addresses of this machine's interfaces, as they are now. */
export const ownAddresses = (): string[] => Object.values(networkInterfaces()).flatMap((list) => (list ?? []).map((one) => one.address));

/**
 * Whether the address is of this machine or of a private network. What is not an IP address is taken as one: nothing is
 * let through that cannot be told.
 */
export function isPrivate(address: string, own: readonly string[] = ownAddresses()): boolean {
  const checked = forms(address);
  if (checked.length === 0) return true;
  const mine = new Set(own.flatMap((one) => forms(one).map((bytes) => bytes.join('.'))));
  return checked.some((bytes) => within(bytes, PRIVATE) || mine.has(bytes.join('.')));
}

/** Whether the address may not be reached even where the user opened its name. */
export const isNeverOpened = (address: string): boolean => {
  const checked = forms(address);
  return checked.length === 0 || checked.some((bytes) => within(bytes, NEVER));
};
