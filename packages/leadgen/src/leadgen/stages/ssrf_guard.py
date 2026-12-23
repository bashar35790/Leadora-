"""SSRF firewall blocking loopback, private, link-local, and metadata IP addresses."""
from __future__ import annotations

import ipaddress
import socket
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlparse

BLOCKED_HOSTNAMES = frozenset({
    "localhost",
    "localhost.localdomain",
    "ip6-localhost",
    "ip6-loopback",
    "metadata.google.internal",
})

BLOCKED_HOSTNAME_SUFFIXES = (".localhost", ".local", ".internal", ".home.arpa")

_EXTRA_BLOCKED_NETS = (
    ipaddress.ip_network("100.64.0.0/10"),  # CGNAT
    ipaddress.ip_network("192.0.0.0/24"),
    ipaddress.ip_network("192.0.2.0/24"),
    ipaddress.ip_network("198.18.0.0/15"),
    ipaddress.ip_network("198.51.100.0/24"),
    ipaddress.ip_network("203.0.113.0/24"),
)


class SsrfError(Exception):
    def __init__(self, message: str, reason: str, hostname: str | None = None) -> None:
        super().__init__(message)
        self.reason = reason
        self.hostname = hostname


@dataclass
class SsrfValidationResult:
    url: str
    hostname: str
    addresses: list[str]


def is_blocked_ip_address(raw_ip: str) -> bool:
    """Return True for non-public or unparseable IP addresses (fail closed)."""
    cleaned = raw_ip.strip().strip("[]").split("%")[0]
    try:
        ip = ipaddress.ip_address(cleaned)
    except ValueError:
        return True

    if (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    ):
        return True

    if isinstance(ip, ipaddress.IPv4Address):
        if any(ip in net for net in _EXTRA_BLOCKED_NETS):
            return True
    elif isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return is_blocked_ip_address(str(ip.ipv4_mapped))
        if ip.sixtofour is not None:
            return True

    return False


def _default_resolver(hostname: str) -> list[str]:
    infos = socket.getaddrinfo(hostname, None, proto=socket.IPPROTO_TCP)
    addrs: list[str] = []
    for info in infos:
        sockaddr = info[4]
        if sockaddr and isinstance(sockaddr[0], str):
            addrs.append(sockaddr[0])
    return list(dict.fromkeys(addrs))


class SsrfGuard:
    def __init__(self, resolver: Callable[[str], list[str]] | None = None) -> None:
        self._resolver = resolver or _default_resolver

    def assert_safe_url(self, raw_url: str) -> SsrfValidationResult:
        if not isinstance(raw_url, str) or not raw_url.strip():
            raise SsrfError("The target URL is empty", "INVALID_URL")

        trimmed = raw_url.strip()
        if trimmed.startswith("//"):
            candidate = f"https:{trimmed}"
        elif "://" in trimmed:
            candidate = trimmed
        else:
            candidate = f"http://{trimmed}"

        try:
            parsed = urlparse(candidate)
        except ValueError as exc:
            raise SsrfError("The target URL is invalid", "INVALID_URL") from exc

        scheme = (parsed.scheme or "").lower()
        if scheme not in ("http", "https"):
            raise SsrfError(
                f'Unsupported protocol "{scheme}:" for outbound request',
                "UNSUPPORTED_PROTOCOL",
                parsed.hostname,
            )

        hostname = (parsed.hostname or "").strip().strip("[]").lower().rstrip(".")
        if not hostname:
            raise SsrfError("The target URL has no hostname", "INVALID_URL")

        # Literal IP check
        try:
            ipaddress.ip_address(hostname)
            is_literal_ip = True
        except ValueError:
            is_literal_ip = False

        if is_literal_ip:
            if is_blocked_ip_address(hostname):
                raise SsrfError(
                    f"Blocked SSRF target: {hostname} resolves to a non-public address",
                    "BLOCKED_ADDRESS",
                    hostname,
                )
            return SsrfValidationResult(url=parsed.geturl(), hostname=hostname, addresses=[hostname])

        if hostname in BLOCKED_HOSTNAMES or any(hostname.endswith(s) for s in BLOCKED_HOSTNAME_SUFFIXES):
            raise SsrfError(
                f"Blocked SSRF target: {hostname} is an internal hostname",
                "BLOCKED_HOSTNAME",
                hostname,
            )

        try:
            addresses = self._resolver(hostname)
        except OSError as exc:
            raise SsrfError(f"DNS resolution failed for {hostname}", "DNS_FAILURE", hostname) from exc

        if not addresses:
            raise SsrfError(f"DNS resolution returned no addresses for {hostname}", "NO_ADDRESSES", hostname)

        for addr in addresses:
            if is_blocked_ip_address(addr):
                raise SsrfError(
                    f"Blocked SSRF target: {hostname} resolves to non-public address {addr}",
                    "BLOCKED_ADDRESS",
                    hostname,
                )

        return SsrfValidationResult(url=parsed.geturl(), hostname=hostname, addresses=addresses)
