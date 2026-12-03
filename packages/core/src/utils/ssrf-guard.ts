import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';

export type SsrfViolation =
  | 'INVALID_URL'
  | 'UNSUPPORTED_PROTOCOL'
  | 'BLOCKED_HOSTNAME'
  | 'DNS_FAILURE'
  | 'NO_ADDRESSES'
  | 'BLOCKED_ADDRESS';

export class SsrfError extends Error {
  public readonly reason: SsrfViolation;
  public readonly hostname: string | null;

  constructor(
    message: string,
    reason: SsrfViolation,
    hostname: string | null = null
  ) {
    super(message);
    this.name = 'SsrfError';
    this.reason = reason;
    this.hostname = hostname;
  }
}

export interface ResolvedAddress {
  address: string;
  family: number;
}

export type HostnameResolver = (
  hostname: string
) => Promise<ResolvedAddress[]>;

export interface SsrfGuardOptions {
  resolver?: HostnameResolver;
}

export interface SsrfValidationResult {
  url: URL;
  hostname: string;
  addresses: string[];
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
];

const IPV4_BLOCKED_RANGES: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function stripBrackets(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith('[') && trimmed.endsWith(']')
    ? trimmed.slice(1, -1)
    : trimmed;
}

function normalizeHostname(hostname: string): string {
  return stripBrackets(hostname).toLowerCase().replace(/\.$/, '');
}

function parseIpv4(address: string): number[] | null {
  const parts = address.split('.');

  if (parts.length !== 4) {
    return null;
  }

  const octets = parts.map(part =>
    /^\d{1,3}$/.test(part) ? Number(part) : Number.NaN
  );

  if (
    octets.some(
      octet => !Number.isInteger(octet) || octet < 0 || octet > 255
    )
  ) {
    return null;
  }

  return octets;
}

function ipv4ToInt(octets: number[]): number {
  return (
    (((octets[0] << 24) >>> 0) |
      (octets[1] << 16) |
      (octets[2] << 8) |
      octets[3]) >>>
    0
  );
}

function ipv4InRange(
  octets: number[],
  network: string,
  prefixLength: number
): boolean {
  const networkOctets = parseIpv4(network);

  if (!networkOctets) {
    return false;
  }

  const mask =
    prefixLength === 0 ? 0 : (0xffffffff << (32 - prefixLength)) >>> 0;

  return (
    (ipv4ToInt(octets) & mask) === (ipv4ToInt(networkOctets) & mask)
  );
}

function isBlockedIpv4(octets: number[]): boolean {
  return IPV4_BLOCKED_RANGES.some(([network, prefix]) =>
    ipv4InRange(octets, network, prefix)
  );
}

function parseIpv6(address: string): number[] | null {
  let value = normalizeHostname(address);
  const zoneIndex = value.indexOf('%');

  if (zoneIndex >= 0) {
    value = value.slice(0, zoneIndex);
  }

  if (!value) {
    return null;
  }

  if (value.includes('.')) {
    const lastColon = value.lastIndexOf(':');

    if (lastColon < 0) {
      return null;
    }

    const ipv4 = parseIpv4(value.slice(lastColon + 1));

    if (!ipv4) {
      return null;
    }

    const high = ((ipv4[0] << 8) | ipv4[1]).toString(16);
    const low = ((ipv4[2] << 8) | ipv4[3]).toString(16);
    value = `${value.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const doubleColon = value.indexOf('::');

  if (doubleColon >= 0 && value.indexOf('::', doubleColon + 2) >= 0) {
    return null;
  }

  const head =
    doubleColon >= 0
      ? value.slice(0, doubleColon).split(':').filter(Boolean)
      : value.split(':');
  const tail =
    doubleColon >= 0
      ? value.slice(doubleColon + 2).split(':').filter(Boolean)
      : [];

  if (doubleColon < 0 && head.length !== 8) {
    return null;
  }

  if (doubleColon >= 0 && head.length + tail.length >= 8) {
    return null;
  }

  const parseGroup = (group: string): number | null =>
    /^[0-9a-f]{1,4}$/.test(group) ? Number.parseInt(group, 16) : null;

  const groups: number[] = [];

  for (const group of head) {
    const parsed = parseGroup(group);

    if (parsed === null) {
      return null;
    }

    groups.push(parsed);
  }

  if (doubleColon >= 0) {
    const zeroGroups = 8 - head.length - tail.length;

    for (let index = 0; index < zeroGroups; index += 1) {
      groups.push(0);
    }
  }

  for (const group of tail) {
    const parsed = parseGroup(group);

    if (parsed === null) {
      return null;
    }

    groups.push(parsed);
  }

  return groups.length === 8 ? groups : null;
}

function ipv4FromGroups(high: number, low: number): number[] {
  return [high >> 8, high & 0xff, low >> 8, low & 0xff];
}

function isBlockedIpv6(groups: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;

  if (groups.every(group => group === 0)) {
    return true;
  }

  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0 &&
    g6 === 0 &&
    g7 === 1
  ) {
    return true;
  }

  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0) {
    return isBlockedIpv4(ipv4FromGroups(g6, g7));
  }

  if ((g0 & 0xfe00) === 0xfc00) {
    return true;
  }

  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) {
    return true;
  }

  if ((g0 & 0xff00) === 0xff00) {
    return true;
  }

  if (g0 === 0x2001 && g1 === 0x0db8) {
    return true;
  }

  if (g0 === 0x2001 && g1 === 0x0000) {
    return true;
  }

  if (g0 === 0x0064 && g1 === 0xff9b) {
    return true;
  }

  if (g0 === 0x2002) {
    return true;
  }

  return false;
}

function isBlockedHostname(hostname: string): boolean {
  if (BLOCKED_HOSTNAMES.has(hostname)) {
    return true;
  }

  return BLOCKED_HOSTNAME_SUFFIXES.some(suffix =>
    hostname.endsWith(suffix)
  );
}

/**
 * Returns `true` when the address is a loopback, private, link-local,
 * multicast, reserved, or otherwise non-public address. Invalid addresses fail
 * closed so callers never probe an unclassified target.
 */
export function isBlockedIpAddress(address: string): boolean {
  const normalized = stripBrackets(address).split('%')[0].trim();
  const family = isIP(normalized);

  if (family === 4) {
    const octets = parseIpv4(normalized);
    return octets ? isBlockedIpv4(octets) : true;
  }

  if (family === 6) {
    const groups = parseIpv6(normalized);
    return groups ? isBlockedIpv6(groups) : true;
  }

  return true;
}

async function defaultResolver(
  hostname: string
): Promise<ResolvedAddress[]> {
  return dns.lookup(hostname, { all: true, verbatim: true });
}

/**
 * SSRF firewall used before any outbound request. It restricts protocols to
 * HTTP(S), blocks internal hostnames, resolves DNS through an injectable
 * resolver, and rejects any target that maps to a non-public IP address.
 */
export class SsrfGuard {
  private readonly resolver: HostnameResolver;

  constructor(options: SsrfGuardOptions = {}) {
    this.resolver = options.resolver ?? defaultResolver;
  }

  async assertSafeUrl(input: string | URL): Promise<SsrfValidationResult> {
    const url = this.parseTarget(input);
    const hostname = normalizeHostname(url.hostname);

    if (!hostname) {
      throw new SsrfError('The target URL has no hostname', 'INVALID_URL');
    }

    if (isIP(hostname) !== 0) {
      if (isBlockedIpAddress(hostname)) {
        throw new SsrfError(
          `Blocked SSRF target: ${hostname} resolves to a non-public address`,
          'BLOCKED_ADDRESS',
          hostname
        );
      }

      return { url, hostname, addresses: [hostname] };
    }

    if (isBlockedHostname(hostname)) {
      throw new SsrfError(
        `Blocked SSRF target: ${hostname} is an internal hostname`,
        'BLOCKED_HOSTNAME',
        hostname
      );
    }

    let resolved: ResolvedAddress[];

    try {
      resolved = await this.resolver(hostname);
    } catch {
      throw new SsrfError(
        `DNS resolution failed for ${hostname}`,
        'DNS_FAILURE',
        hostname
      );
    }

    const addresses = resolved
      .map(entry => stripBrackets(entry?.address ?? ''))
      .filter(Boolean);

    if (addresses.length === 0) {
      throw new SsrfError(
        `DNS resolution returned no addresses for ${hostname}`,
        'NO_ADDRESSES',
        hostname
      );
    }

    const blocked = addresses.find(address => isBlockedIpAddress(address));

    if (blocked) {
      throw new SsrfError(
        `Blocked SSRF target: ${hostname} resolves to non-public address ${blocked}`,
        'BLOCKED_ADDRESS',
        hostname
      );
    }

    return { url, hostname, addresses };
  }

  private parseTarget(input: string | URL): URL {
    if (input instanceof URL) {
      this.assertSupportedProtocol(input);
      return input;
    }

    if (typeof input !== 'string') {
      throw new SsrfError('The target URL is invalid', 'INVALID_URL');
    }

    const trimmed = input.trim();

    if (!trimmed) {
      throw new SsrfError('The target URL is empty', 'INVALID_URL');
    }

    const candidate = trimmed.startsWith('//')
      ? `https:${trimmed}`
      : /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
        ? trimmed
        : `http://${trimmed}`;

    let url: URL;

    try {
      url = new URL(candidate);
    } catch {
      throw new SsrfError('The target URL is invalid', 'INVALID_URL');
    }

    this.assertSupportedProtocol(url);
    return url;
  }

  private assertSupportedProtocol(url: URL): void {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new SsrfError(
        `Unsupported protocol "${url.protocol}" for outbound request`,
        'UNSUPPORTED_PROTOCOL',
        url.hostname
      );
    }
  }
}
