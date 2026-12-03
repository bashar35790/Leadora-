import { describe, expect, it, vi } from 'vitest';
import {
  SsrfError,
  SsrfGuard,
  isBlockedIpAddress,
  type HostnameResolver,
} from './ssrf-guard.js';

function resolverReturning(
  addresses: Array<{ address: string; family: number }>
): HostnameResolver & ReturnType<typeof vi.fn> {
  return vi.fn(async () => addresses) as unknown as HostnameResolver &
    ReturnType<typeof vi.fn>;
}

describe('isBlockedIpAddress', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '192.0.2.10',
    '198.51.100.7',
    '203.0.113.9',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
  ])('blocks private/reserved IPv4 address %s', address => {
    expect(isBlockedIpAddress(address)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '93.184.216.34',
    '172.32.0.1',
    '192.169.0.1',
    '11.0.0.1',
  ])('allows public IPv4 address %s', address => {
    expect(isBlockedIpAddress(address)).toBe(false);
  });

  it.each([
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456:789a::1',
    'fec0::1',
    'ff02::1',
    '2001:db8::1',
    '2001::1',
    '64:ff9b::1',
    '2002::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::127.0.0.1',
  ])('blocks private/reserved IPv6 address %s', address => {
    expect(isBlockedIpAddress(address)).toBe(true);
  });

  it.each([
    '2001:4860:4860::8888',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
    '[2606:4700:4700::1111]',
  ])('allows public IPv6 address %s', address => {
    expect(isBlockedIpAddress(address)).toBe(false);
  });

  it('fails closed for malformed addresses', () => {
    expect(isBlockedIpAddress('not-an-ip')).toBe(true);
    expect(isBlockedIpAddress('999.999.999.999')).toBe(true);
    expect(isBlockedIpAddress('')).toBe(true);
  });
});

describe('SsrfGuard', () => {
  it.each([
    'http://localhost',
    'localhost',
    'http://10.0.0.1',
    '10.0.0.1',
    'http://169.254.169.254/latest/meta-data',
    '169.254.169.254',
  ])('rejects built-in private targets without DNS lookup: %s', async input => {
    const resolver = resolverReturning([
      { address: '93.184.216.34', family: 4 },
    ]);
    const guard = new SsrfGuard({ resolver });

    await expect(guard.assertSafeUrl(input)).rejects.toBeInstanceOf(SsrfError);
    expect(resolver).not.toHaveBeenCalled();
  });

  it('rejects an IPv6 loopback literal', async () => {
    const guard = new SsrfGuard();

    await expect(guard.assertSafeUrl('http://[::1]:8080/')).rejects.toMatchObject(
      { name: 'SsrfError', reason: 'BLOCKED_ADDRESS' }
    );
  });

  it('resolves hostnames and rejects when any address is private', async () => {
    const resolver = resolverReturning([
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.42', family: 4 },
    ]);
    const guard = new SsrfGuard({ resolver });

    await expect(
      guard.assertSafeUrl('https://internal.example.com/path')
    ).rejects.toMatchObject({ name: 'SsrfError', reason: 'BLOCKED_ADDRESS' });

    expect(resolver).toHaveBeenCalledWith('internal.example.com');
  });

  it('allows a hostname that resolves only to public addresses', async () => {
    const resolver = resolverReturning([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ]);
    const guard = new SsrfGuard({ resolver });

    const result = await guard.assertSafeUrl('http://www.example.com/page');

    expect(result.hostname).toBe('www.example.com');
    expect(result.addresses).toEqual([
      '93.184.216.34',
      '2606:4700:4700::1111',
    ]);
    expect(result.url.pathname).toBe('/page');
  });

  it('rejects internal hostname suffixes without resolution', async () => {
    const resolver = resolverReturning([]);
    const guard = new SsrfGuard({ resolver });

    await expect(
      guard.assertSafeUrl('http://service.internal/')
    ).rejects.toMatchObject({ reason: 'BLOCKED_HOSTNAME' });
    expect(resolver).not.toHaveBeenCalled();
  });

  it('rejects unsupported protocols', async () => {
    const guard = new SsrfGuard();

    await expect(
      guard.assertSafeUrl('ftp://example.com/file')
    ).rejects.toMatchObject({ reason: 'UNSUPPORTED_PROTOCOL' });
  });

  it('rejects invalid and empty URLs', async () => {
    const guard = new SsrfGuard();

    await expect(guard.assertSafeUrl('   ')).rejects.toMatchObject({
      reason: 'INVALID_URL',
    });
    await expect(
      guard.assertSafeUrl('http://exa mple.com')
    ).rejects.toMatchObject({ reason: 'INVALID_URL' });
  });

  it('rejects when DNS resolution fails', async () => {
    const resolver = vi.fn(async () => {
      throw new Error('ENOTFOUND');
    }) as unknown as HostnameResolver;
    const guard = new SsrfGuard({ resolver });

    await expect(
      guard.assertSafeUrl('https://missing.example.com')
    ).rejects.toMatchObject({ reason: 'DNS_FAILURE' });
  });

  it('rejects when DNS resolution returns no addresses', async () => {
    const resolver = resolverReturning([]);
    const guard = new SsrfGuard({ resolver });

    await expect(
      guard.assertSafeUrl('https://empty.example.com')
    ).rejects.toMatchObject({ reason: 'NO_ADDRESSES' });
  });

  it('exposes the SSRF error name for security handling', async () => {
    const guard = new SsrfGuard();

    await expect(guard.assertSafeUrl('http://127.0.0.1')).rejects.toThrow(
      SsrfError
    );

    try {
      await guard.assertSafeUrl('http://127.0.0.1');
    } catch (error) {
      expect((error as SsrfError).name).toBe('SsrfError');
      expect((error as SsrfError).reason).toBe('BLOCKED_ADDRESS');
    }
  });
});
