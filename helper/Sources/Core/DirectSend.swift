// Turning a planner Plan into ASIAIR `import_plan` calls, and sending it over
// 4700 (AirRPC). The safe counterpart of Sender.swift's Accessibility route.

import Foundation

public enum DirectSend {
    public static let testPrefixes = ["sender test", "test ", "test plan", "planner test"]

    public static func isTestName(_ name: String) -> Bool {
        let n = name.trimmingCharacters(in: .whitespaces).lowercased()
        return testPrefixes.contains { n.hasPrefix($0) }
    }

    struct Unmatched: Error, CustomStringConvertible {
        let filters: [String], slots: [String]
        var description: String {
            "The wheel has no slot matching \(filters.joined(separator: ", ")). "
            + (slots.isEmpty ? "No filter wheel was found on the rig."
                             : "Its slots are: \(slots.joined(separator: ", ")). Rename to match, or set filters on the rig.")
        }
    }

    /// The ordered import_plan calls that create `plan` as plan id `planId`,
    /// not selected and not started. `wheelNames` maps a line's filter name to its 0-based slot.
    static func calls(for plan: Plan, planId: Int, wheelNames: [String]) throws -> [(String, Any)] {
        // Resolve every filter the plan asks for to a slot index, up front.
        var slotOf: [String: Int] = [:]
        var unmatched: [String] = []
        for f in plan.filters {
            if let pick = FilterMatch.pick(f, from: wheelNames), let idx = wheelNames.firstIndex(of: pick) {
                slotOf[f] = idx
            } else {
                unmatched.append(f)
            }
        }
        if !unmatched.isEmpty { throw Unmatched(filters: unmatched, slots: wheelNames) }

        var out: [(String, Any)] = []

        // 1. the plan envelope, NOT selected: on the ASIAIR "enable" marks the
        //    one plan currently selected, and only one plan may have it. With it
        //    on several plans the app lists them but won't open them. The user
        //    picks the plan in the ASIAIR app. Options at the app's usual defaults.
        out.append(("import_plan", [[
            "id": planId,
            "plan_name": plan.name,
            "enable": false,
            "merid_flip": true,
            "start_guide": true,
            "close_cooler": true,
            "wait_cooling": false,
            "shutdown_pi": false,
            "mount_end_action": "home",
            "start_time": ["type": "none"],
            "end_time": ["type": "none"],
        ]]))

        // 2. the targets (panel centres). PlanTarget ra/dec are in degrees;
        //    the ASIAIR wants RA in hours, Dec in degrees.
        var targets: [[String: Any]] = []
        for (i, t) in plan.targets.enumerated() {
            targets.append([
                "id": i + 1,
                "target_name": t.name,
                "target_original_name": t.name,
                "target_coord": [(t.ra / 15.0), t.dec],
                "obj_type": "",
                "capture_index": 1,
                "enable": true,
            ])
        }
        out.append(("import_plan", [["id": planId, "targets": targets]]))

        // 3. the sequences, the same lines on every target (as "apply to all").
        let seqs = plan.exposures.enumerated().map { (j, e) -> [String: Any] in
            var s: [String: Any] = [
                "id": j + 1,
                "type": e.type.lowercased(),
                "filter": e.filterName.flatMap { slotOf[$0] } ?? 0,
                "suffix": "",
                "exp": e.exposure,
                "gain": e.gain ?? -10000,
                "bin": e.bin,
                "repeat": e.count,
                "enable": true,
                "autoexp": false,
                "capture_index": j + 1,
            ]
            if e.filterName == nil { s["filter"] = 0 }
            return s
        }
        for (i, _) in plan.targets.enumerated() {
            out.append(("import_plan", [["id": planId, "targets": [["id": i + 1, "seqs": seqs]]]]))
        }
        return out
    }

    public struct Report { public var planId: Int; public var name: String; public var targets: Int; public var route: String = "" }

    public static let relayPort: UInt16 = 14700

    /// "computer:14701" (or just "computer", port 14700) -> (host, port); nil when blank.
    public static func parseRelay(_ relay: String?) -> (host: String, port: UInt16)? {
        let r = (relay ?? "").trimmingCharacters(in: .whitespaces)
        guard !r.isEmpty else { return nil }
        if let i = r.lastIndex(of: ":") {
            let h = String(r[..<i]), p = String(r[r.index(after: i)...])
            if !h.isEmpty, !h.hasSuffix(":"), let port = UInt16(p) {
                return (h.trimmingCharacters(in: CharacterSet(charactersIn: "[]")), port)
            }
        }
        return (r.trimmingCharacters(in: CharacterSet(charactersIn: "[]")), relayPort)
    }

    /// Connect through Astro Rig Monitor's relay when one is set, else (or if the relay
    /// doesn't answer) straight to the ASIAIR. Returns the connection and how it got there.
    public static func open(host: String, relay: String?) throws -> (AirRPC, String) {
        if let r = parseRelay(relay) {
            let air = AirRPC(host: r.host, port: r.port)
            do {
                try air.connect(timeout: 6)
                // The relay accepts first and then dials the ASIAIR: a reply proves the whole path.
                if try air.call("test_connection", timeout: 6) != nil {
                    return (air, "through Astro Rig Monitor at \(r.host):\(r.port)")
                }
            } catch let e as RPCError where e.message == AirRPC.tooManyDevices {
                air.close(); throw e
            } catch {}
            air.close()
            let direct = AirRPC(host: host)
            try direct.connect()
            return (direct, "straight to the ASIAIR (Astro Rig Monitor at \(r.host):\(r.port) didn't answer)")
        }
        let air = AirRPC(host: host)
        try air.connect()
        return (air, "straight to the ASIAIR")
    }

    /// Connect, verify with the user's key, and create the plan (not selected, not started).
    /// Guards: refuses a non-test name unless allowAnyName; refuses a busy rig.
    public static func send(_ plan: Plan, host: String, keyPEM: String,
                            allowAnyName: Bool = false, relay: String? = nil) throws -> Report {
        if !allowAnyName && !isTestName(plan.name) {
            throw RPCError("For safety this only creates a plan named like a test (e.g. \"Sender test …\"). Rename \"\(plan.name)\" or allow any name.")
        }
        let (air, route) = try open(host: host, relay: relay)
        defer { air.close() }
        try air.verify(keyPEM: keyPEM)
        if try air.anyPlanRunning() { throw RPCError("A plan is running on the rig. Direct send is refused while it's busy.") }

        let wheel = plan.filters.isEmpty ? [] : try air.wheelNames()
        let planId = try air.nextFreeId()
        for (method, params) in try calls(for: plan, planId: planId, wheelNames: wheel) {
            let reply = try air.call(method, params)
            let code = reply?["code"] as? Int
            if let code, code != 0 {
                let err = (reply?["error"] as? String) ?? "code \(code)"
                throw RPCError("The ASIAIR rejected the plan (\(method): \(err)).")
            }
        }
        return Report(planId: planId, name: plan.name, targets: plan.targets.count, route: route)
    }

    /// Delete a plan by id — only if its name is a test name.
    public static func deleteTest(planId: Int, host: String, keyPEM: String) throws {
        let air = AirRPC(host: host)
        try air.connect(); defer { air.close() }
        try air.verify(keyPEM: keyPEM)
        guard let p = try air.listPlans().first(where: { ($0["id"] as? Int) == planId }) else {
            throw RPCError("No plan with id \(planId).")
        }
        guard isTestName((p["plan_name"] as? String) ?? "") else {
            throw RPCError("Plan \(planId) isn't a test plan; refusing to delete it.")
        }
        _ = try air.call("delete_plan", [["plan_id": planId]])
    }
}
