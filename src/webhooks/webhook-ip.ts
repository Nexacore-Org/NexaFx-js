import { BlockList, isIPv4, isIPv6 } from 'net';
import { promises as dns } from 'dns';

/**
 * IP classification for webhook endpoints (#1608). Used both when an endpoint
 * is registered and immediately before every delivery, so a DNS answer that
 * changed after registration cannot reach internal services.
 */

/** IANA special-purpose ranges a delivery must never reach. */
const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24], // 6to4 relay anycast
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3], // multicast and reserved
];

const BLOCKED_V6: Array<[string, number]> = [
  ['::', 96], // unspecified, loopback, IPv4-compatible
  ['100::', 64], // discard-only
  ['2001::', 32], // Teredo
  ['2001:2::', 48], // benchmarking
  ['2001:10::', 28], // ORCHID
  ['2001:20::', 28], // ORCHIDv2
  ['2001:db8::', 32], // documentation
  ['64:ff9b:1::', 48], // local-use NAT64
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link local
  ['fec0::', 10], // site local
  ['ff00::', 8], // multicast
];

const blockedV4 = new BlockList();
BLOCKED_V4.forEach(([net, bits]) => blockedV4.addSubnet(net, bits, 'ipv4'));
const blockedV6 = new BlockList();
BLOCKED_V6.forEach(([net, bits]) => blockedV6.addSubnet(net, bits, 'ipv6'));

function isBlockedIpv4(ip: string): boolean {
  return blockedV4.check(ip, 'ipv4');
}

/** Expands a textual IPv6 address into eight 16-bit groups. */
function expandIpv6(ip: string): number[] | null {
  if (!isIPv6(ip)) return null;
  const address = (ip.split('%')[0] ?? ip).toLowerCase();
  const halves = address.split('::');
  if (halves.length > 2) return null;

  const groupsOf = (part: string): number[] | null => {
    if (!part) return [];
    const groups: number[] = [];
    for (const token of part.split(':')) {
      if (token.includes('.')) {
        if (!isIPv4(token)) return null;
        const [a, b, c, d] = token.split('.').map(Number) as [
          number,
          number,
          number,
          number,
        ];
        groups.push(((a << 8) | b) & 0xffff, ((c << 8) | d) & 0xffff);
      } else {
        const value = parseInt(token, 16);
        if (Number.isNaN(value) || value > 0xffff) return null;
        groups.push(value);
      }
    }
    return groups;
  };

  const head = groupsOf(halves[0] ?? '');
  const tail = halves.length === 2 ? groupsOf(halves[1] ?? '') : [];
  if (!head || !tail) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  return [...head, ...new Array(missing).fill(0), ...tail];
}

function isBlockedIpv6(ip: string): boolean {
  const expanded = expandIpv6(ip);
  if (!expanded) return true;
  if (blockedV6.check(expanded.map((g) => g.toString(16)).join(':'), 'ipv6')) {
    return true;
  }
  const [a, b, c, d, e, f, h, i] = expanded as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const embedded = (high: number, low: number) =>
    isBlockedIpv4(`${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`);

  // IPv4-mapped and NAT64 carry the IPv4 address in the last 32 bits.
  if (!a && !b && !c && !d && !e && f === 0xffff) return embedded(h, i);
  if (a === 0x0064 && b === 0xff9b && c === 0) return embedded(h, i);
  // 6to4 carries it in the next 32 bits.
  if (a === 0x2002) return embedded(b, c);
  return false;
}

/** True for any address a customer-controlled webhook must never reach. */
export function isBlockedWebhookIp(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '');
  if (isIPv4(ip)) return isBlockedIpv4(ip);
  if (isIPv6(ip)) return isBlockedIpv6(ip);
  return true;
}

/** Resolve both A and AAAA records; a literal IP is returned unchanged. */
export async function resolveWebhookAddresses(hostname: string): Promise<string[]> {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (isIpAddress(host)) return [host];

  const [v4, v6] = await Promise.allSettled([
    dns.resolve4(host),
    dns.resolve6(host),
  ]);
  const addresses = [
    ...(v4.status === 'fulfilled' ? v4.value : []),
    ...(v6.status === 'fulfilled' ? v6.value : []),
  ];
  if (addresses.length === 0) {
    throw new Error(`Unable to resolve webhook host "${hostname}"`);
  }
  return addresses;
}

export function isIpAddress(value: string): boolean {
  return isIPv4(value) || isIPv6(value);
}

/** Throws when any resolved address is unsafe. */
export function assertPublicWebhookAddresses(addresses: string[]): string {
  let first: string | undefined;
  for (const address of addresses) {
    if (isBlockedWebhookIp(address)) {
      throw new Error(
        `Webhook host resolves to a private/internal address (${address}) — SSRF not permitted`,
      );
    }
    first ??= address;
  }
  if (!first) throw new Error('Webhook host resolved to no addresses');
  return first;
}
