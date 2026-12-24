import { describe, expect, it } from 'vitest';
import { canonicalHost, isNeverOpened, isPrivate } from '../../../src/team/opencode/address.js';

describe('the address of a host', () => {
  it.each([
    ['127.1', '127.0.0.1'],
    ['2130706433', '127.0.0.1'],
    ['0x7f000001', '127.0.0.1'],
    ['0177.0.0.1', '127.0.0.1'],
    ['127.0.0.1.', '127.0.0.1'],
    ['LocalHost.', 'localhost'],
    ['Example.COM', 'example.com'],
    ['[0:0:0:0:0:0:0:1]', '::1'],
    ['::FFFF:127.0.0.1', '::ffff:7f00:1'],
    ['fe80::1%eth0', 'fe80::1'],
  ])('reads %s as %s, one way whatever the spelling', (written, host) => {
    expect(canonicalHost(written)).toBe(host);
  });

  it.each(['', 'a b', 'a/b', 'user@host', 'host:80', 'a?b', 'a#b', 'a\\b', '[nothing]', '.'])('takes %j as no host', (written) => {
    expect(canonicalHost(written)).toBeUndefined();
  });

  it.each([
    '0.0.0.0', '10.0.0.1', '100.64.0.1', '100.127.255.255', '127.0.0.1', '127.255.255.254', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '224.0.0.1', '239.1.2.3', '255.255.255.255', '240.0.0.1',
    '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'febf::1', 'ff02::1', '64:ff9b:1::1',
    // An IPv4 address of this machine or of a private network inside an IPv6 one.
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::127.0.0.1', '64:ff9b::192.168.0.1', '2002:7f00:1::', '2002:a00:1::1',
    // What cannot be told.
    'example.com', '',
  ])('takes %s as private', (address) => {
    expect(isPrivate(address, [])).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '100.63.255.255', '100.128.0.1', '172.15.255.255', '172.32.0.1', '192.167.0.1', '223.255.255.255', '2606:4700:4700::1111', '::ffff:8.8.8.8', '64:ff9b::8.8.8.8', '2002:808:808::1', 'fec0::1'])('takes %s as of the internet', (address) => {
    expect(isPrivate(address, [])).toBe(false);
  });

  it('takes every address of an interface of this machine as private, in whatever form', () => {
    const own = ['203.0.113.7', '2001:db8::7%eth0'];
    for (const address of ['203.0.113.7', '::ffff:203.0.113.7', '2001:0db8:0:0:0:0:0:7']) expect(isPrivate(address, own), address).toBe(true);
    expect(isPrivate('203.0.113.8', own)).toBe(false);
  });

  it('never opens what gives logins of a machine in a cloud', () => {
    for (const address of ['169.254.169.254', '::ffff:169.254.169.254', '64:ff9b::a9fe:a9fe', 'fe80::1', 'fd00:ec2::254', 'nothing']) expect(isNeverOpened(address), address).toBe(true);
    for (const address of ['127.0.0.1', '10.0.0.1', 'fd00:ec2::253', '8.8.8.8']) expect(isNeverOpened(address), address).toBe(false);
  });
});
