"""Find Astro Rig Monitor's relay for an ASIAIR on the home network.

The monitor announces itself by Bonjour (`_arm._tcp`, TXT relay=1 when it relays) and lists its relays at
GET /api/relay: [{"rig", "asiair", "4400", "4700"}]. Read-only; nothing is sent to a rig.
"""

from __future__ import annotations

import json
import socket
import time
import urllib.request

SERVICE = "_arm._tcp.local."


def _ips(host: str) -> set[str]:
    host = (host or "").strip().strip("[]")
    try:
        return {ai[4][0] for ai in socket.getaddrinfo(host, None)}
    except OSError:
        return {host}


def monitors(timeout: float = 3.0) -> list[tuple[str, int]]:
    """(address, web port) of each monitor that says it relays."""
    try:
        from zeroconf import ServiceBrowser, Zeroconf
    except ImportError:
        return []
    found: dict[str, tuple[str, int]] = {}
    zc = Zeroconf()

    class Listener:
        def add_service(self, zc, type_, name):
            info = zc.get_service_info(type_, name, timeout=1500)
            if not info or (info.properties or {}).get(b"relay") != b"1":
                return
            addrs = info.parsed_addresses()
            v4 = [a for a in addrs if ":" not in a]
            if v4 or addrs:
                found[name] = ((v4 or addrs)[0], info.port)

        def update_service(self, zc, type_, name):
            self.add_service(zc, type_, name)

        def remove_service(self, zc, type_, name):
            pass

    try:
        ServiceBrowser(zc, SERVICE, Listener())
        time.sleep(timeout)
    finally:
        zc.close()
    return list(found.values())


def relays_at(addr: str, port: int, timeout: float = 3.0) -> list[dict]:
    host = f"[{addr}]" if ":" in addr else addr
    try:
        with urllib.request.urlopen(f"http://{host}:{port}/api/relay", timeout=timeout) as r:
            data = json.loads(r.read().decode("utf-8"))
        return data if isinstance(data, list) else []
    except (OSError, ValueError):
        return []


def find_relay(asiair: str, timeout: float = 3.0, found=None) -> str | None:
    """'monitor-address:port' for this ASIAIR's port 4700 relay, or None."""
    want = _ips(asiair)
    for addr, port in (found if found is not None else monitors(timeout)):
        for entry in relays_at(addr, port):
            if entry.get("4700") and _ips(str(entry.get("asiair", ""))) & want:
                host = f"[{addr}]" if ":" in addr else addr
                return f"{host}:{entry['4700']}"
    return None
