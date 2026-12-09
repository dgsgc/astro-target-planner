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
        # is_plan_started stays true on a plan that was run once, even after a reset in the app;
        # only the selected ("enable") plan can be the one running now.
        for p in (result(self.call("get_plan", [{"id": 1}])) or []):
            if p.get("is_plan_started") and p.get("enable"):
                return True
        return False

    def next_free_id(self) -> int:
        used = {p["id"] for p in self.list_plans()}
        i = 1
        while i in used:
            i += 1
        return i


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
