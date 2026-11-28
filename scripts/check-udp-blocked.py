#!/usr/bin/env python3
"""Check whether the current network blocks outgoing UDP for calls.

Run it on a laptop joined to the network under test (for example the campus
Wi-Fi). It sends STUN binding requests over UDP to two public STUN servers
and opens TCP connections to the TURN relay's TCP and TLS ports (the relay
does not answer an unauthenticated STUN request, so it is not probed over
UDP). No address is printed, only whether each path answered.

    python3 scripts/check-udp-blocked.py

Exit code 0 when UDP STUN works, 2 when every UDP probe timed out while the
TCP relay ports were reachable (the network blocks UDP but a relayed call can
still connect over TCP or TLS), 1 otherwise.
"""
import datetime
import os
import socket
import struct
import sys

UDP_STUN = [
    ("stun.l.google.com", 19302),
    ("stun.cloudflare.com", 3478),
]
TCP_RELAY = [("global.relay.metered.ca", 80), ("global.relay.metered.ca", 443)]
MAGIC_COOKIE = 0x2112A442


def stun_over_udp(host, port, attempts=3, timeout=2.0):
    try:
        address = socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_DGRAM)[0][4]
    except OSError as error:
        return f"dns failed ({error.__class__.__name__})"
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(timeout)
        for _ in range(attempts):
            transaction = os.urandom(12)
            sock.sendto(struct.pack("!HHI12s", 0x0001, 0, MAGIC_COOKIE, transaction), address)
            try:
                data, _ = sock.recvfrom(2048)
            except socket.timeout:
                continue
            if len(data) >= 20 and data[8:20] == transaction and data[0:2] == b"\x01\x01":
                return "ok"
        return "timeout"


def tcp_connect(host, port, timeout=4.0):
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return "ok"
    except OSError as error:
        return f"failed ({error.__class__.__name__})"


def main():
    print(f"UDP/TCP reachability check, {datetime.datetime.now().astimezone():%Y-%m-%d %H:%M %Z}")
    udp = {f"{h}:{p}": stun_over_udp(h, p) for h, p in UDP_STUN}
    tcp = {f"{h}:{p}": tcp_connect(h, p) for h, p in TCP_RELAY}
    for name, result in udp.items():
        print(f"  UDP STUN  {name:32} {result}")
    for name, result in tcp.items():
        print(f"  TCP       {name:32} {result}")
    if any(r == "ok" for r in udp.values()):
        print("Result: outgoing UDP works on this network.")
        return 0
    if all(r == "timeout" for r in udp.values()) and any(r == "ok" for r in tcp.values()):
        print("Result: UDP is blocked; the TURN relay is reachable over TCP/TLS.")
        return 2
    print("Result: inconclusive (DNS or TCP also failed).")
    return 1


if __name__ == "__main__":
    sys.exit(main())
