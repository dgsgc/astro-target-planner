"""Direct send to an ASIAIR over its native JSON-RPC port 4700 (Windows).

The same thing the Mac Plan Sender's AirRPC.swift/DirectSend.swift do, in Python:
parse a planner send file, do the ASIAIR's RSA handshake with the user's own key,
and write each plan with `import_plan` — created but not started.

Standard library only, except `cryptography` for the RSA signature.
"""

from __future__ import annotations

import base64
import json
import re
import socket
import time
from dataclasses import dataclass, field

# ---- the planner send file ---------------------------------------------------

@dataclass
class Exposure:
    type: str
    exposure: float
    count: int
    bin: int
    gain: int | None = None          # None -> the ASIAIR's "Default Gain"
    filter: str | None = None

    @property
    def filter_name(self) -> str | None:
        f = (self.filter or "").strip()
        if not f or self.type in ("Dark", "Bias"):
            return None
        return f


@dataclass
class Target:
    name: str
    ra: float                        # degrees
    dec: float                       # degrees


@dataclass
class Plan:
    name: str
    targets: list[Target] = field(default_factory=list)
    exposures: list[Exposure] = field(default_factory=list)

    @property
    def filters(self) -> list[str]:
        out: list[str] = []
        for e in self.exposures:
            f = e.filter_name
            if f and f not in out:
                out.append(f)
        return out


class PlanError(Exception):
    pass


def parse_plan_file(data: bytes, source: str = "the send file") -> list[Plan]:
    """Parse the planner's .asiairplan JSON (format "asiair-plan-sender", v1)."""
    try:
        f = json.loads(data)
    except ValueError as e:
        raise PlanError(f"{source} isn't valid JSON: {e}") from e
    if f.get("format") != "asiair-plan-sender":
        raise PlanError(f"{source} isn't an Astro Plan Sender file.")
    if f.get("version") != 1:
        raise PlanError(f"{source} was made by a newer planner (version {f.get('version')}).")
    plans: list[Plan] = []
    for p in f.get("plans", []):
        targets = [Target(t["name"], float(t["ra"]), float(t["dec"])) for t in p.get("targets", [])]
        if not targets:
            raise PlanError(f"Plan {p.get('name')} in {source} has no targets.")
        exps = []
        for e in p.get("exposures", []):
            exp = Exposure(
                type=e.get("type", "Light"),
                exposure=float(e["exposure"]),
                count=int(e["count"]),
                bin=int(e.get("bin", 1)),
                gain=None if e.get("gain") is None else int(e["gain"]),
                filter=e.get("filter"),
            )
            if exp.type not in ("Light", "Dark", "Flat", "Bias") or not (1 <= exp.bin <= 4) \
               or exp.exposure <= 0 or exp.count <= 0:
                raise PlanError(f"Plan {p.get('name')} has an exposure line the ASIAIR can't take.")
            exps.append(exp)
        plans.append(Plan(p["name"], targets, exps))
    return plans


def file_rig_name(data: bytes) -> str | None:
    """The rig's name the planner carried in the send file (rig.name), or None."""
    try:
        f = json.loads(data)
    except ValueError:
        return None
    name = ((f.get("rig") or {}).get("name") or "").strip()
    return name or None


def file_host(data: bytes) -> str | None:
    """The ASIAIR address the planner carried in the send file (rig.host), or None."""
    try:
        f = json.loads(data)
    except ValueError:
        return None
    host = ((f.get("rig") or {}).get("host") or "").strip()
    return host or None


def decode_link(url: str) -> bytes | None:
    """`asiairplan://send#p=<base64url JSON>` -> the send-file bytes, as the Mac
    app's PlanLink does. Nothing goes over the network; the plan is in the link."""
    frag = url.split("#", 1)[1] if "#" in url else ""
    b64 = None
    for part in frag.split("&"):
        if part.startswith("p="):
            b64 = part[2:]
    if not b64:
        return None
    s = b64.replace("-", "+").replace("_", "/")
    s += "=" * (-len(s) % 4)
    try:
        return base64.b64decode(s)
    except (ValueError, base64.binascii.Error):
        return None


# ---- matching planner filters to wheel slots (port of FilterMatch.swift) -----

_ALIASES = {
    "l": ["l", "lum", "luminance", "lumi", "lu"],
    "r": ["r", "red"],
    "g": ["g", "green", "grn", "gr", "gree"],
    "b": ["b", "blue", "blu", "bl"],
    "ha": ["ha", "h", "halpha", "hα", "hydrogenalpha", "h_alpha", "hal", "halp"],
    "oiii": ["oiii", "o", "o3", "oxygen", "oxygeniii", "oxy"],
    "sii": ["sii", "s", "s2", "sulfur", "sulphur", "sulfurii", "sulphurii", "sul", "sulf"],
}


def _key(name: str) -> str:
    s = name.lower()
    s = re.sub(r"^\s*(slot\s*)?#?\d+\s*[:.)\-–]?\s*", "", s)
    s = re.sub(r"\s*\(\s*\d+\s*\)\s*$", "", s)
    s = s.replace("filter", "")
    s = re.sub(r"[\s\-.]", "", s)
    return s


def pick_filter(wanted: str, options: list[str]) -> str | None:
    """The wheel slot name to use for a planner filter, or None if none matches
    or more than one does."""
    w = _key(wanted)
    if not w:
        return None
    same = [o for o in options if _key(o) == w]
    if len(same) == 1:
        return same[0]
    if len(same) > 1:
        return None
    group = None
    for k, v in _ALIASES.items():
        if k == w or w in v:
            group = v
            break
    if not group:
        return None
    hits = [o for o in options if _key(o) in group]
    return hits[0] if len(hits) == 1 else None


# ---- the 4700 JSON-RPC client ------------------------------------------------

class RPCError(Exception):
    pass


TOO_MANY_DEVICES = ("The ASIAIR already has as many devices connected as it allows (two: usually the ASIAIR app "
                    "and one other). Close the ASIAIR app on another phone or tablet, or send from the computer "
                    "running Astro Rig Monitor, then try again.")


def refused_by_device_limit(msg) -> None:
    """The ASIAIR turns away a third device with one Alert line, then hangs up."""
    if isinstance(msg, dict) and msg.get("Event") == "Alert" \
            and "maximum number of connections" in str(msg.get("Msg", "")).lower():
        raise RPCError(TOO_MANY_DEVICES)


class Air:
    def __init__(self, host: str, port: int = 4700, timeout: float = 10):
        self.host, self.port, self.timeout = host, port, timeout
        self.sock: socket.socket | None = None
        self.buf = b""
        self.rid = 0

    def connect(self):
        try:
            self.sock = socket.create_connection((self.host, self.port), timeout=self.timeout)
        except OSError as e:
            raise RPCError(f"Couldn't reach {self.host} on port {self.port}. "
                           f"Is the ASIAIR on and on the network?") from e
        self.sock.settimeout(self.timeout)

    def close(self):
        if self.sock:
            try:
                self.sock.close()
            except OSError:
                pass
            self.sock = None

    def call(self, method: str, params=None, timeout: float = 12):
        self.rid += 1
        rid = self.rid
        req = {"id": rid, "method": method}
        if params is not None:
            req["params"] = params
        self.sock.sendall((json.dumps(req) + "\r\n").encode())
        deadline = time.time() + timeout
        while time.time() < deadline:
            while b"\n" not in self.buf:
                try:
                    chunk = self.sock.recv(65536)
                except socket.timeout:
                    return None
                if not chunk:
                    return None
                self.buf += chunk
            line, self.buf = self.buf.split(b"\n", 1)
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line.decode("utf-8", "replace"))
            except ValueError:
                continue
            refused_by_device_limit(msg)
            if msg.get("id") == rid:
                return msg
        return None

    def verify(self, key_pem: str):
        """The ASIAIR's RSA challenge handshake, with the user's own key."""
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import padding
        try:
            key = serialization.load_pem_private_key(key_pem.encode(), password=None)
        except Exception as e:
            raise RPCError(f"Couldn't read the RSA key: {e}") from e
        self.call("test_connection")
        vs = result(self.call("get_verify_str"))
        challenge = vs.get("str") if isinstance(vs, dict) else vs
        if not challenge:
            raise RPCError("The ASIAIR didn't send a verification challenge.")
        sig = base64.b64encode(key.sign(challenge.encode(), padding.PKCS1v15(), hashes.SHA1())).decode()
        self.call("verify_client", [sig, challenge])
        if result(self.call("pi_is_verified")) is not True:
            raise RPCError("The ASIAIR rejected the key. Is it the right key for this firmware?")

    def list_plans(self):
        return result(self.call("list_plan")) or []

    def wheel_names(self) -> list[str]:
        s = result(self.call("get_wheel_setting"))
        return list(s.get("names", [])) if isinstance(s, dict) else []

    def any_plan_running(self) -> bool:
        return any(plan_running(p) for p in (result(self.call("get_plan", [{"id": 1}])) or []))

    def next_free_id(self) -> int:
        used = {p["id"] for p in self.list_plans()}
        i = 1
        while i in used:
            i += 1
        return i


def plan_running(p: dict) -> bool:
    """is_plan_started stays true on a plan that was run once, even after a reset in the app or
    when it has finished. So only the selected ("enable") plan counts, and only while it still
    has frames to take."""
    return bool(p.get("is_plan_started") and p.get("enable") and not all_frames_taken(p))


def all_frames_taken(p: dict) -> bool:
    """True when every line that's switched on has all its frames (lapsed = taken, repeat = asked for).
    False when that can't be told, so a plan is then still treated as running."""
    lines = 0
    for t in p.get("targets") or []:
        if t.get("enable") is False:
            continue
        if not isinstance(t.get("seqs"), list):
            return False
        for q in t["seqs"]:
            if q.get("enable") is False:
                continue
            want, got = q.get("repeat"), q.get("lapsed")
            if not isinstance(want, int) or not isinstance(got, int) or want <= 0 or got < want:
                return False
            lines += 1
    return lines > 0


def result(msg):
    if not msg:
        return None
    return msg.get("result", msg)


# ---- building the import_plan calls (mirror of DirectSend.swift) -------------

TEST_PREFIXES = ("sender test", "test ", "test plan", "planner test")


def is_test_name(name: str) -> bool:
    low = (name or "").strip().lower()
    return any(low.startswith(p) for p in TEST_PREFIXES)


def build_calls(plan: Plan, plan_id: int, wheel_names: list[str]):
    """Ordered (method, params) calls that create `plan` as `plan_id`, not selected and not started."""
    slot_of: dict[str, int] = {}
    unmatched: list[str] = []
    for f in plan.filters:
        pick = pick_filter(f, wheel_names)
        if pick is not None and pick in wheel_names:
            slot_of[f] = wheel_names.index(pick)
        else:
            unmatched.append(f)
    if unmatched:
        if wheel_names:
            raise RPCError(f"The wheel has no slot matching {', '.join(unmatched)}. "
                           f"Its slots are: {', '.join(wheel_names)}. Rename to match, or set filters on the rig.")
        raise RPCError(f"The plan uses filters ({', '.join(unmatched)}) but no filter wheel was found on the rig.")

    calls = []
    # "enable" marks the ASIAIR's one selected plan; set on several, the app
    # lists them but won't open them. So the new plan is created not selected
    # and the user picks it in the ASIAIR app.
    calls.append(("import_plan", [{
        "id": plan_id, "plan_name": plan.name, "enable": False,
        "merid_flip": True, "start_guide": True, "close_cooler": True,
        "wait_cooling": False, "shutdown_pi": False, "mount_end_action": "home",
        "start_time": {"type": "none"}, "end_time": {"type": "none"},
    }]))

    targets = []
    for i, t in enumerate(plan.targets, start=1):
        targets.append({
            "id": i, "target_name": t.name, "target_original_name": t.name,
            "target_coord": [t.ra / 15.0, t.dec], "obj_type": "",
            "capture_index": 1, "enable": True,
        })
    calls.append(("import_plan", [{"id": plan_id, "targets": targets}]))

    seqs = []
    for j, e in enumerate(plan.exposures, start=1):
        fn = e.filter_name
        seqs.append({
            "id": j, "type": e.type.lower(),
            "filter": slot_of.get(fn, 0) if fn else 0,
            "suffix": "", "exp": e.exposure,
            "gain": -10000 if e.gain is None else e.gain,
            "bin": e.bin, "repeat": e.count, "enable": True,
            "autoexp": False, "capture_index": j,
        })
    for i, _ in enumerate(plan.targets, start=1):
        calls.append(("import_plan", [{"id": plan_id, "targets": [{"id": i, "seqs": seqs}]}]))
    return calls


RELAY_PORT = 14700


def parse_relay(relay: str | None) -> tuple[str, int] | None:
    """'computer:14701' (or just 'computer', port 14700) -> (host, port); None when blank."""
    relay = (relay or "").strip()
    if not relay:
        return None
    host, sep, port = relay.rpartition(":")
    if sep and port.isdigit() and host and not host.endswith(":"):
        return host.strip("[]"), int(port)
    return relay.strip("[]"), RELAY_PORT


def open_air(host: str, relay: str | None = None) -> tuple["Air", str]:
    """Connect through Astro Rig Monitor's relay when one is set, else (or if the relay
    doesn't answer) straight to the ASIAIR. Returns the connection and how it got there."""
    r = parse_relay(relay)
    if r:
        air = Air(r[0], r[1], timeout=6)
        try:
            air.connect()
            # The relay accepts first and then dials the ASIAIR: a reply proves the whole path.
            if air.call("test_connection", timeout=6) is not None:
                return air, f"through Astro Rig Monitor at {r[0]}:{r[1]}"
        except RPCError as e:
            if str(e) == TOO_MANY_DEVICES:
                air.close()
                raise
        except OSError:
            pass
        air.close()
        direct = Air(host)
        direct.connect()
        return direct, f"straight to the ASIAIR (Astro Rig Monitor at {r[0]}:{r[1]} didn't answer)"
    air = Air(host)
    air.connect()
    return air, "straight to the ASIAIR"


def send_plan(plan: Plan, host: str, key_pem: str, allow_any_name: bool = True,
              relay: str | None = None) -> dict:
    """Connect, verify, and create the plan (not started). Never starts anything."""
    if not allow_any_name and not is_test_name(plan.name):
        raise RPCError(f'For safety this only creates a plan named like a test. Rename "{plan.name}".')
    air, route = open_air(host, relay)
    try:
        air.verify(key_pem)
        if air.any_plan_running():
            raise RPCError("A plan is running on the rig. Direct send is refused while it's busy.")
        wheel = air.wheel_names() if plan.filters else []
        plan_id = air.next_free_id()
        for method, params in build_calls(plan, plan_id, wheel):
            reply = air.call(method, params)
            code = (reply or {}).get("code")
            if code not in (0, None):
                err = (reply or {}).get("error", f"code {code}")
                raise RPCError(f"The ASIAIR rejected the plan ({method}: {err}).")
        return {"plan_id": plan_id, "name": plan.name, "targets": len(plan.targets), "route": route}
    finally:
        air.close()


def delete_test_plan(plan_id: int, host: str, key_pem: str):
    air = Air(host)
    air.connect()
    try:
        air.verify(key_pem)
        match = [p for p in air.list_plans() if p.get("id") == plan_id]
        if not match:
            raise RPCError(f"No plan with id {plan_id}.")
        if not is_test_name(match[0].get("plan_name", "")):
            raise RPCError(f"Plan {plan_id} isn't a test plan; refusing to delete it.")
        air.call("delete_plan", [{"plan_id": plan_id}])
    finally:
        air.close()


# ---- reading plans for the planner's Import targets (mirror of PlanRead.swift) --
# Read-only: test_connection, the key handshake, get_plan and get_wheel_setting.
# The planner opens `asiairplan://read#r=<base64url JSON {v, id, rig: {id, name, host}, back}>`;
# the plans go back by opening `back` with `#asiair=<raw DEFLATE, base64url JSON>`.

MAX_LINK = 30000   # Windows hands links to the browser on a command line


def _b64url_decode(s: str) -> bytes | None:
    s = s.replace("-", "+").replace("_", "/")
    s += "=" * (-len(s) % 4)
    try:
        return base64.b64decode(s)
    except (ValueError, base64.binascii.Error):
        return None


def allowed_back(s: str) -> str | None:
    """The planner's address to hand the plans back to, without query or #; None for any other site."""
    from urllib.parse import urlsplit, urlunsplit
    try:
        u = urlsplit(s or "")
        host = (u.hostname or "").lower()
    except ValueError:
        return None
    if u.username or u.password:
        return None
    ok = (u.scheme == "https" and host in ("astroimagingtools.com", "dgsgc.github.io")) \
        or (u.scheme == "http" and host in ("localhost", "127.0.0.1"))
    return urlunsplit((u.scheme, u.netloc, u.path or "/", "", "")) if ok else None


def decode_read_link(url: str) -> dict | None:
    """`asiairplan://read#r=…` -> {id, rig_id, rig_name, host, back}, or None if damaged or pointing elsewhere."""
    if not url.lower().startswith("asiairplan://read"):
        return None
    frag = url.split("#", 1)[1] if "#" in url else ""
    b64 = next((p[2:] for p in frag.split("&") if p.startswith("r=")), None)
    data = _b64url_decode(b64) if b64 else None
    try:
        o = json.loads(data) if data else None
    except ValueError:
        return None
    if not isinstance(o, dict) or not isinstance(o.get("id"), str) or len(o["id"]) > 40:
        return None
    back = allowed_back(o.get("back") if isinstance(o.get("back"), str) else "")
    if not back:
        return None
    rig = o.get("rig") if isinstance(o.get("rig"), dict) else {}
    host = (rig.get("host") or "").strip() if isinstance(rig.get("host"), str) else ""
    return {"id": o["id"], "rig_id": str(rig.get("id") or ""), "rig_name": str(rig.get("name") or ""),
            "host": host or None, "back": back}


def _int(v, default=0):
    return v if isinstance(v, int) and not isinstance(v, bool) else default


def _num(v):
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def plans_to_projects(plans, wheel: list[str]) -> list[dict]:
    """ASIAIR plans in the planner's import shape: one project per plan, its targets with
    J2000 RA/Dec in degrees, and the light lines with frames asked for and taken."""
    import math
    out = []
    for p in plans or []:
        if not isinstance(p, dict):
            continue
        targets = []
        for t in p.get("targets") or []:
            c = t.get("target_coord") if isinstance(t, dict) else None
            if not isinstance(c, list) or len(c) < 2:
                continue
            ra_h, dec = _num(c[0]), _num(c[1])
            if ra_h is None or dec is None or not math.isfinite(ra_h) or not math.isfinite(dec) or abs(dec) > 90:
                continue
            lines = []
            for q in t.get("seqs") or []:
                if not isinstance(q, dict) or str(q.get("type") or "light").lower() != "light":
                    continue
                exp = _num(q.get("exp"))
                if not exp or exp <= 0:
                    continue
                slot = _int(q.get("filter"))
                line = {
                    "filter": wheel[slot] if 0 <= slot < len(wheel) else "",
                    "exposure": exp,
                    "bin": _int(q.get("bin"), 1),
                    "desired": max(0, _int(q.get("repeat"))),
                    "accepted": max(0, _int(q.get("lapsed"))),
                    "enabled": q.get("enable") is not False,
                }
                g = q.get("gain")
                if isinstance(g, int) and not isinstance(g, bool) and g != -10000:
                    line["gain"] = g
                lines.append(line)
            name = str(t.get("target_name") or "").strip()
            targets.append({"name": name or f"Target {len(targets) + 1}", "ra": (ra_h * 15) % 360, "dec": dec,
                            "enabled": t.get("enable") is not False, "plans": lines})
        if not targets:
            continue
        plan_name = str(p.get("plan_name") or "").strip()
        # A plan with one target is that target: use the object's name.
        name = targets[0]["name"] if len(targets) == 1 else (plan_name or f"Plan {_int(p.get('id'))}")
        out.append({"name": name, "plan": plan_name, "isMosaic": len(targets) > 1,
                    "selected": p.get("enable") is True, "targets": targets})
    return out


def encode_payload(obj) -> str:
    """JSON -> raw DEFLATE -> base64url (the planner undoes it with DecompressionStream('deflate-raw'))."""
    import zlib
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    packed = c.compress(json.dumps(obj, separators=(",", ":"), sort_keys=True).encode("utf-8")) + c.flush()
    return base64.urlsafe_b64encode(packed).decode().rstrip("=")


def read_plans(req: dict, host: str, key_pem: str, relay: str | None = None) -> dict:
    """Connect (through the relay when set), verify, read every plan and the wheel's names,
    and build the link back to the planner. Reads only; nothing on the ASIAIR changes."""
    air, route = open_air(host, relay)
    try:
        air.verify(key_pem)
        reply = air.call("get_plan", [{"id": 1}])
        if reply is None:
            raise RPCError("The ASIAIR didn't answer when asked for its plans.")
        plans = result(reply) or []
        # A sequence's filter is the wheel's slot, 0-based; with no wheel it means "as it is".
        try:
            wheel = air.wheel_names()
        except (RPCError, OSError):
            wheel = []
    finally:
        air.close()
    projects = plans_to_projects(plans if isinstance(plans, list) else [], wheel)
    payload = {"v": 1, "app": "astro-plan-sender", "id": req["id"],
               "rig": {"id": req.get("rig_id", ""), "name": req.get("rig_name", "")},
               "at": int(time.time()), "projects": projects}
    url = req["back"] + "#asiair=" + encode_payload(payload)
    if len(url) > MAX_LINK:
        raise RPCError(f"The ASIAIR has too many plans to hand back in one go ({len(plans)} plans). "
                       "Delete old plans in the ASIAIR app, then read again.")
    return {"url": url, "plans": len(projects), "targets": sum(len(p["targets"]) for p in projects), "route": route}
