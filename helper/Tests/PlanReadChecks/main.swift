// Checks for PlanRead (no rig needed). Run from helper/:
//   swiftc Sources/Core/*.swift Tests/PlanReadChecks/main.swift -o /tmp/prcheck && /tmp/prcheck
// With --print it prints an encoded sample for the planner's own test to unpack.

import Foundation

var fails = 0
func check(_ ok: Bool, _ what: String) { if !ok { fails += 1; print("FAIL \(what)") } }

// A get_plan reply in the shape the RC6 sent (3 Dec 2026): a 2-panel mosaic with a
// filter wheel, a single target, a plan with no targets, and a dark line to skip.
let plans: [[String: Any]] = [
    ["id": 1, "plan_name": "NGC 7000", "enable": true, "is_plan_started": false, "targets": [
        ["id": 1, "target_name": "NGC 7000_1-1", "target_coord": [20.9, 44.0], "enable": true, "seqs": [
            ["id": 1, "type": "light", "filter": 4, "exp": 300, "gain": -10000, "bin": 1, "repeat": 20, "lapsed": 7, "enable": true],
            ["id": 2, "type": "light", "filter": 0, "exp": 120.5, "gain": 100, "bin": 2, "repeat": 10, "lapsed": 0, "enable": false],
            ["id": 3, "type": "dark", "filter": 0, "exp": 300, "gain": 100, "bin": 1, "repeat": 10, "lapsed": 0, "enable": true],
        ]],
        ["id": 2, "target_name": "NGC 7000_1-2", "target_coord": [21.0, 44.0], "enable": true, "seqs": []],
    ]],
    ["id": 2, "plan_name": "Plan 2", "enable": false, "targets": [
        ["id": 1, "target_name": "M 31", "target_coord": [0.712, 41.27], "enable": true, "seqs": [
            ["id": 1, "type": "light", "filter": 9, "exp": 60, "gain": 0, "bin": 1, "repeat": 5, "lapsed": 9, "enable": true],
        ]],
    ]],
    ["id": 3, "plan_name": "Empty", "enable": false, "targets": []],
    ["id": 4, "plan_name": "Bad", "targets": [["target_name": "x", "target_coord": [1.0, 120.0]]]],
]
let wheel = ["Lum", "Red", "Grn", "Blu", "SII", "Ha", "OIII"]
let out = PlanRead.projects(plans, wheel: wheel)
check(out.count == 2, "two plans with targets (got \(out.count))")
let mosaic = out[0], single = out[1]
check(mosaic["name"] as? String == "NGC 7000" && mosaic["isMosaic"] as? Bool == true && mosaic["selected"] as? Bool == true, "mosaic plan")
let t0 = (mosaic["targets"] as! [[String: Any]])[0]
check(abs((t0["ra"] as! Double) - 313.5) < 1e-9 && t0["dec"] as? Double == 44.0, "RA hours → degrees")
let lines = t0["plans"] as! [[String: Any]]
check(lines.count == 2, "dark line skipped (got \(lines.count))")
check(lines[0]["filter"] as? String == "SII" && lines[0]["gain"] == nil && lines[0]["desired"] as? Int == 20 && lines[0]["accepted"] as? Int == 7, "line 1: \(lines[0])")
check(lines[1]["filter"] as? String == "Lum" && lines[1]["gain"] as? Int == 100 && lines[1]["bin"] as? Int == 2 && lines[1]["enabled"] as? Bool == false, "line 2: \(lines[1])")
check(single["name"] as? String == "M 31" && single["plan"] as? String == "Plan 2" && single["isMosaic"] as? Bool == false, "single target takes the object's name")
let sl = ((single["targets"] as! [[String: Any]])[0]["plans"] as! [[String: Any]])[0]
check(sl["filter"] as? String == "" && sl["gain"] as? Int == 0, "slot past the wheel → no filter; gain 0 kept")

// Hand-back addresses
check(PlanRead.allowedBack("https://astroimagingtools.com/astro-target-planner/app/?x=1#y")?.absoluteString == "https://astroimagingtools.com/astro-target-planner/app/", "live address, query and # dropped")
check(PlanRead.allowedBack("http://localhost:8765/") != nil, "local copy")
check(PlanRead.allowedBack("https://evil.example/") == nil, "other sites refused")
check(PlanRead.allowedBack("https://astroimagingtools.com.evil.example/") == nil, "look-alike refused")
check(PlanRead.allowedBack("http://astroimagingtools.com/") == nil, "plain http to the site refused")
check(PlanRead.allowedBack("file:///etc/passwd") == nil, "file refused")

// Read links
func link(_ o: [String: Any]) -> URL {
    let d = try! JSONSerialization.data(withJSONObject: o)
    let b = d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    return URL(string: "asiairplan://read#r=\(b)")!
}
let good = ReadRequest.from(link(["v": 1, "id": "abc", "rig": ["id": "r1", "name": "RC6", "host": "air.local"], "back": "https://astroimagingtools.com/astro-target-planner/app/"]))
check(good?.id == "abc" && good?.host == "air.local" && good?.rigName == "RC6", "read link parsed")
check(ReadRequest.from(link(["id": "abc", "back": "https://evil.example/"])) == nil, "read link to another site refused")
check(ReadRequest.from(URL(string: "asiairplan://send#r=e30")!) == nil, "send link isn't a read link")

// Is a plan running? The first is what the RC6 held the morning after a plan finished (31 Dec 2026).
func plan(_ lines: [(Int, Int, Bool)], enable: Bool = true, started: Bool = true) -> [String: Any] {
    ["enable": enable, "is_plan_started": started, "targets": [["enable": true, "seqs": lines.map {
        ["type": "light", "lapsed": $0.0, "repeat": $0.1, "enable": $0.2] as [String: Any] }]]]
}
check(!AirRPC.planRunning(plan([(10, 10, true), (10, 10, true), (10, 10, true)])), "finished plan, still selected: not running")
check(!AirRPC.planRunning(plan([(20, 20, true), (30, 30, true), (0, 30, false)])), "a line switched off doesn't count")
check(AirRPC.planRunning(plan([(10, 10, true), (3, 10, true)])), "frames left: running")
check(AirRPC.planRunning(plan([(0, 5, true)])), "started, nothing taken yet: running")
check(!AirRPC.planRunning(plan([(3, 10, true)], enable: false)), "not selected: not running")
check(!AirRPC.planRunning(plan([(0, 10, true)], started: false)), "not started: not running")
check(AirRPC.planRunning(plan([])), "no lines: can't tell, so running")
check(AirRPC.planRunning(["enable": true, "is_plan_started": true]), "no targets: can't tell, so running")
check(AirRPC.planRunning(["enable": true, "is_plan_started": true, "targets": [["seqs": [["repeat": 5]]]]]), "no frame count: can't tell, so running")
check(AirRPC.planRunning(["enable": true, "is_plan_started": true, "targets": [
    ["seqs": [["repeat": 5, "lapsed": 5]]], ["seqs": [["repeat": 5, "lapsed": 0]]]]]), "second panel still to do: running")

let code = try PlanRead.encode(["v": 1, "projects": out])
if CommandLine.arguments.contains("--print") { print(code) }
check(!code.contains("+") && !code.contains("/") && !code.contains("="), "base64url")
if fails == 0 { if !CommandLine.arguments.contains("--print") { print("PlanRead: all passed") } } else { print("\(fails) failed"); exit(1) }
