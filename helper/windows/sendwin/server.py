"""A tiny localhost web server that backs the Windows Plan Sender window.

It serves the send page and a small JSON API. It binds to 127.0.0.1 only, so the
page and the key never touch the network, and every API call carries a one-time
token the page was opened with, so no other local page can drive it.
"""

import json
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from . import core, paths

HERE = Path(__file__).resolve().parent


class State:
    def __init__(self, plans, link_host=None, read=None, link_name=None):
        self.plans = plans
        self.link_name = (link_name or "").strip()  # the rig's name the planner carried ("RC6")
        self.read = read  # the planner's read request (asiairplan://read), or None
        self.link_host = (link_host or "").strip()  # address the planner carried in the link
        self.source = "From the planner" if plans else ""
        self.token = secrets.token_urlsafe(16)
        self.last_activity = time.time()
        self.shutdown = threading.Event()

    def touch(self):
        self.last_activity = time.time()


_state: State | None = None


def plan_summary(p: core.Plan) -> str:
    secs = sum(e.exposure * e.count for e in p.exposures) * len(p.targets)
    h, m = int(secs) // 3600, (int(secs) % 3600) // 60
    lines = []
    for e in p.exposures:
        g = f"gain {e.gain}" if e.gain is not None else "default gain"
        exp = int(e.exposure) if e.exposure == int(e.exposure) else e.exposure
        fn = f" {e.filter_name}" if e.filter_name else ""
        lines.append(f"{e.type}{fn} {exp}s × {e.count}, {g}, bin {e.bin}")
    n = len(p.targets)
    return f"{n} target{'' if n == 1 else 's'}, {h}h {m}m\n" + "\n".join(lines)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, body: bytes, ctype="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, code=200):
        self._send(code, json.dumps(obj).encode("utf-8"))

    def _ok_token(self) -> bool:
        from urllib.parse import urlparse, parse_qs
        q = parse_qs(urlparse(self.path).query)
        return q.get("t", [""])[0] == _state.token

    def do_GET(self):
        _state.touch()
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            html = (HERE / "page.html").read_text(encoding="utf-8")
            self._send(200, html.encode("utf-8"), "text/html; charset=utf-8")
        elif path == "/api/state":
            if not self._ok_token():
                return self._json({"error": "bad token"}, 403)
            cfg = paths.load_config()
            key_path = cfg.get("key_path", "")
            self._json({
                "version": paths.version(),
                # The planner's address for this send wins over the last one used.
                "host": _state.link_host or cfg.get("host", ""),
                # Astro Rig Monitor relay per ASIAIR address (optional), e.g. {"air.local": "mac:14700"}
                "relays": cfg.get("relays", {}),
                "recents": cfg.get("host_recents", []),
                "keyName": Path(key_path).name if key_path else "",
                # Rig names by ASIAIR address, from the planner's files.
                "names": cfg.get("names", {}),
                # The first-time check is done, or direct send was already set up before it existed.
                "setupDone": bool(cfg.get("setup_done") or (cfg.get("host") and key_path)),
                "fromFile": _state.source,
                "keyPath": key_path,
                "hasKey": bool(key_path),
                "read": None if not _state.read else (
                    {"bad": True} if _state.read.get("bad") else {"rigName": _state.read.get("rig_name", "")}),
                "plans": [{"name": p.name, "targets": len(p.targets),
                           "filters": p.filters, "summary": plan_summary(p)}
                          for p in _state.plans],
            })
        else:
            self._send(404, b"not found", "text/plain")

    def do_POST(self):
        _state.touch()
        path = self.path.split("?", 1)[0]
        if not self._ok_token():
            return self._json({"error": "bad token"}, 403)
        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length) or b"{}")

        if path == "/api/ping":
            self._json({"ok": True})
        elif path == "/api/close":
            _state.shutdown.set()
            self._json({"ok": True})
        elif path == "/api/pick-key":
            p = paths.pick_key_file()
            if p:
                cfg = paths.load_config()
                cfg["key_path"] = p
                paths.save_config(cfg)
                self._json({"path": p, "name": Path(p).name})
            else:
                self._json({})
        elif path == "/api/save-host":
            cfg = paths.load_config()
            cfg["host"] = (body.get("host") or "").strip()
            if "relay" in body and cfg["host"]:
                relays = dict(cfg.get("relays", {}))
                relay = (body.get("relay") or "").strip()
                if relay:
                    relays[cfg["host"].lower()] = relay
                else:
                    relays.pop(cfg["host"].lower(), None)
                cfg["relays"] = relays
            paths.save_config(cfg)
            self._json({"ok": True})
        elif path == "/api/setup-done":
            cfg = paths.load_config()
            host = (body.get("host") or "").strip()
            cfg["setup_done"] = True
            if host:
                _remember(cfg, host, (body.get("relay") or "").strip())
            else:
                paths.save_config(cfg)
            self._json({"ok": True})
        elif path == "/api/forget-host":
            cfg = paths.load_config()
            host = (body.get("host") or "").strip().lower()
            cfg["host_recents"] = [h for h in cfg.get("host_recents", []) if h.lower() != host]
            relays = dict(cfg.get("relays", {})); relays.pop(host, None); cfg["relays"] = relays
            paths.save_config(cfg)
            self._json({"ok": True})
        elif path == "/api/find-relay":
            from . import discover
            relay = discover.find_relay((body.get("host") or "").strip())
            self._json({"relay": relay} if relay else {})
        elif path == "/api/send":
            self._do_send(body)
        elif path == "/api/read":
            self._do_read(body)
        else:
            self._send(404, b"not found", "text/plain")

    def _do_send(self, body):
        host = (body.get("host") or "").strip()
        relay = (body.get("relay") or "").strip()
        names = set(body.get("names") or [])
        cfg = paths.load_config()
        key_path = cfg.get("key_path", "")
        log = []
        if not host:
            return self._json({"error": "Enter the ASIAIR's address.", "log": log})
        if not key_path:
            return self._json({"error": "Choose your key file in Settings.", "log": log})
        try:
            key_pem = Path(key_path).read_text(encoding="utf-8")
        except OSError:
            return self._json({"error": f"Couldn't read your key file ({key_path}). It may have moved: choose it again in Settings.", "log": log})
        # keep the address for next time
        cfg["host"] = host
        relays = dict(cfg.get("relays", {}))
        if relay:
            relays[host.lower()] = relay
        else:
            relays.pop(host.lower(), None)
        cfg["relays"] = relays
        paths.save_config(cfg)

        todo = [p for p in _state.plans if p.name in names]
        if not todo:
            return self._json({"error": "No plans ticked.", "log": log})
        try:
            for p in todo:
                r = core.send_plan(p, host, key_pem, allow_any_name=True, relay=relay)
                log.append(f"✓ {r['name']}: plan {r['plan_id']}, "
                           f"{r['targets']} target{'' if r['targets'] == 1 else 's'}, created (not started), "
                           f"{r['route']}")
            # Remember the address for next time (newest first, no duplicates, capped).
            recents = [h for h in cfg.get("host_recents", []) if h.lower() != host.lower()]
            recents.insert(0, host)
            cfg["host_recents"] = recents[:6]
            paths.save_config(cfg)
            self._json({"ok": True, "count": len(todo), "host": host, "log": log})
        except core.RPCError as e:
            log.append(f"Stopped: {e}")
            self._json({"error": str(e), "log": log})
        except Exception as e:  # noqa: BLE001 - surface anything else to the window
            log.append(f"Stopped: {e}")
            self._json({"error": str(e), "log": log})

    def _do_read(self, body):
        """Read the plans on the ASIAIR for the planner (read-only) and open the planner with them."""
        req = _state.read
        host = (body.get("host") or "").strip()
        relay = (body.get("relay") or "").strip()
        cfg = paths.load_config()
        key_path = cfg.get("key_path", "")
        if not req or req.get("bad"):
            return self._json({"error": "The planner's link to read plans was damaged. Press Read plans in the planner's Import targets again."})
        if not host:
            return self._json({"error": "Enter the ASIAIR's address."})
        if not key_path or not Path(key_path).exists():
            return self._json({"error": f"Couldn't read your key file ({key_path or 'none chosen'}). Choose it again in Settings."})
        try:
            key_pem = Path(key_path).read_text(encoding="utf-8")
            r = core.read_plans(req, host, key_pem, relay=relay)
        except (core.RPCError, OSError) as e:
            return self._json({"error": str(e), "log": [f"Stopped: {e}"]})
        except Exception as e:  # noqa: BLE001 - surface anything else to the window
            return self._json({"error": str(e), "log": [f"Stopped: {e}"]})
        _remember(cfg, host, relay)
        import webbrowser
        webbrowser.open(r["url"])
        _state.read = None
        return self._json({"ok": True, "plans": r["plans"], "targets": r["targets"], "host": host,
                           "log": [f"✓ {r['plans']} plan{'' if r['plans'] == 1 else 's'}, "
                                   f"{r['targets']} target{'' if r['targets'] == 1 else 's'}, read {r['route']}"]})


def _remember(cfg, host, relay):
    cfg["host"] = host
    relays = dict(cfg.get("relays", {}))
    if relay:
        relays[host.lower()] = relay
    else:
        relays.pop(host.lower(), None)
    cfg["relays"] = relays
    recents = [h for h in cfg.get("host_recents", []) if h.lower() != host.lower()]
    recents.insert(0, host)
    cfg["host_recents"] = recents[:6]
    paths.save_config(cfg)


def serve(plans, link_host=None, read=None, link_name=None) -> tuple[str, "ThreadingHTTPServer", State]:
    """Start the server on a free localhost port. Returns (url, server, state)."""
    global _state
    _state = State(plans, link_host=link_host, read=read, link_name=link_name)
    if _state.link_host and _state.link_name:
        # Remember the rig's name for its address, so the window can say "RC6".
        cfg = paths.load_config()
        names = dict(cfg.get("names", {}))
        names[_state.link_host.lower()] = _state.link_name
        cfg["names"] = names
        paths.save_config(cfg)
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{port}/?t={_state.token}", httpd, _state
