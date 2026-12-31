"""Offline self-test: no rig, no key. Proves the engine parses a plan, maps
filters to wheel slots, and builds the import_plan calls correctly. Run by the
build (and CI) to check the bundled Python works.

    pythonw -s -B -m sendwin._selftest    (exit 0 = OK)
"""

import json
import sys

from . import core

SAMPLE = {
    "format": "asiair-plan-sender", "version": 1,
    "plans": [{
        "name": "Sender test RPC",
        "importText": "Name,RA,DEC,Angle\nNGC 7000,20h58m18s,+44d31m12s,0",
        "targets": [{"name": "NGC 7000", "ra": 314.578, "dec": 44.52}],
        "exposures": [
            {"type": "Light", "exposure": 300, "gain": 100, "count": 20, "bin": 1, "filter": "Ha"},
            {"type": "Light", "exposure": 300, "gain": 100, "count": 20, "bin": 1, "filter": "OIII"},
        ],
    }],
}
WHEEL = ["L", "R", "G", "B", "S", "H", "O", "8"]


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)


def main() -> int:
    plans = core.parse_plan_file(json.dumps(SAMPLE).encode(), "self-test")
    check(len(plans) == 1 and plans[0].name == "Sender test RPC", "plan parse")
    check(plans[0].filters == ["Ha", "OIII"], "filters")

    check(core.pick_filter("Ha", WHEEL) == "H", "Ha -> H")
    check(core.pick_filter("OIII", WHEEL) == "O", "OIII -> O")
    check(core.pick_filter("Lum", ["Lum", "Red"]) == "Lum", "Lum -> Lum")
    check(core.pick_filter("Z", WHEEL) is None, "unknown -> None")

    calls = core.build_calls(plans[0], 7, WHEEL)
    # envelope, targets, then one seqs call per target
    check(calls[0][0] == "import_plan" and calls[0][1][0]["enable"] is False, "envelope not selected")
    tgt = calls[1][1][0]["targets"][0]
    check(abs(tgt["target_coord"][0] - 314.578 / 15.0) < 1e-6, "RA -> hours")
    check(tgt["target_coord"][1] == 44.52, "Dec kept")
    seqs = calls[2][1][0]["targets"][0]["seqs"]
    check(seqs[0]["filter"] == 5 and seqs[1]["filter"] == 6, "filter slots 5/6")
    check(seqs[0]["gain"] == 100, "per-line gain kept")

    # a filter with no slot must be refused clearly
    bad = core.Plan("x", plans[0].targets, [core.Exposure("Light", 60, 1, 1, filter="SII")])
    try:
        core.build_calls(bad, 1, ["L", "R", "G", "B"])
        raise AssertionError("unmatched filter should raise")
    except core.RPCError:
        pass

    # link round-trip
    import base64
    data = json.dumps(SAMPLE).encode()
    url = "asiairplan://send#p=" + base64.urlsafe_b64encode(data).decode().rstrip("=")
    check(core.decode_link(url) == data, "link decode")

    # reading plans for the planner (no rig: the conversion and the links)
    got = core.plans_to_projects([
        {"id": 1, "plan_name": "NGC 7000", "enable": True, "targets": [
            {"target_name": "NGC 7000_1-1", "target_coord": [20.9, 44.0], "seqs": [
                {"type": "light", "filter": 4, "exp": 300, "gain": -10000, "bin": 1, "repeat": 20, "lapsed": 7, "enable": True},
                {"type": "dark", "filter": 0, "exp": 300, "repeat": 10}]},
            {"target_name": "NGC 7000_1-2", "target_coord": [21.0, 44.0], "seqs": []}]},
        {"id": 2, "plan_name": "Plan 2", "targets": [{"target_name": "M 31", "target_coord": [0.712, 41.27], "seqs": [
            {"type": "light", "filter": 9, "exp": 60, "gain": 0, "repeat": 5, "lapsed": 9}]}]},
        {"id": 3, "plan_name": "Empty", "targets": []}], WHEEL)
    check(len(got) == 2 and got[0]["name"] == "NGC 7000" and got[0]["isMosaic"], "read: mosaic plan")
    line = got[0]["targets"][0]["plans"]
    check(len(line) == 1 and line[0]["filter"] == "S" and "gain" not in line[0] and line[0]["accepted"] == 7, "read: light line")
    check(abs(got[0]["targets"][0]["ra"] - 313.5) < 1e-9, "read: RA hours -> degrees")
    check(got[1]["name"] == "M 31" and got[1]["targets"][0]["plans"][0]["filter"] == "" and got[1]["targets"][0]["plans"][0]["gain"] == 0, "read: single target")
    check(core.allowed_back("https://astroimagingtools.com/astro-target-planner/app/?a#b") == "https://astroimagingtools.com/astro-target-planner/app/", "read: back address")
    check(core.allowed_back("https://astroimagingtools.com.evil.example/") is None, "read: look-alike refused")
    rl = {"v": 1, "id": "abc", "rig": {"id": "r1", "name": "RC6", "host": "air.local"}, "back": "http://localhost:8765/"}
    req = core.decode_read_link("asiairplan://read#r=" + base64.urlsafe_b64encode(json.dumps(rl).encode()).decode().rstrip("="))
    check(req and req["host"] == "air.local" and req["back"] == "http://localhost:8765/", "read: link parsed")
    bad = dict(rl, back="https://evil.example/")
    check(core.decode_read_link("asiairplan://read#r=" + base64.urlsafe_b64encode(json.dumps(bad).encode()).decode().rstrip("=")) is None, "read: other site refused")
    import zlib
    packed = core.encode_payload({"projects": got})
    raw = zlib.decompress(base64.urlsafe_b64decode(packed + "=" * (-len(packed) % 4)), -15)
    check(json.loads(raw)["projects"][0]["name"] == "NGC 7000", "read: payload round trip")

    # is a plan running? The first is what the RC6 held the morning after a plan finished (31 Dec 2026)
    def plan(*lines, enable=True, started=True):
        return {"enable": enable, "is_plan_started": started, "targets": [{"enable": True, "seqs": [
            {"type": "light", "lapsed": got, "repeat": want, "enable": on} for got, want, on in lines]}]}
    run = core.plan_running
    check(not run(plan((10, 10, True), (10, 10, True), (10, 10, True))), "running: finished plan, still selected")
    check(not run(plan((20, 20, True), (30, 30, True), (0, 30, False))), "running: a line switched off doesn't count")
    check(run(plan((10, 10, True), (3, 10, True))), "running: frames left")
    check(run(plan((0, 5, True))), "running: nothing taken yet")
    check(not run(plan((3, 10, True), enable=False)), "running: not selected")
    check(not run(plan((0, 10, True), started=False)), "running: not started")
    check(run(plan()) and run({"enable": True, "is_plan_started": True}), "running: can't tell")
    check(run({"enable": True, "is_plan_started": True, "targets": [{"seqs": [{"repeat": 5}]}]}), "running: no frame count")
    check(run({"enable": True, "is_plan_started": True, "targets": [
        {"seqs": [{"repeat": 5, "lapsed": 5}]}, {"seqs": [{"repeat": 5, "lapsed": 0}]}]}), "running: second panel to do")

    print("sendwin self-test OK, version", __import__("sendwin").__version__)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # noqa: BLE001
        print("SELF-TEST FAILED:", e)
        sys.exit(1)
