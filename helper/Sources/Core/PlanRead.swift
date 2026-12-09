// Reading the plans on an ASIAIR for the Astro Target Planner's Import targets.
// Read-only: test_connection, the key handshake, get_plan and get_wheel_setting.
// Nothing on the ASIAIR changes.
//
// The planner opens `asiairplan://read#r=<base64url JSON {v, id, rig: {id, name, host}, back}>`.
// After the user presses Read plans, the plans go back by opening `back` (the
// planner's own address) with `#asiair=<raw DEFLATE, base64url JSON>`.

import Foundation

public struct ReadRequest: Equatable, Sendable {
    public var id: String
    public var rigId: String
    public var rigName: String
    public var host: String?
    public var back: URL

    /// The request in a read link, or nil when it's missing, damaged, or asks to send the plans elsewhere.
    public static func from(_ url: URL) -> ReadRequest? {
        guard url.host == "read",
              let frag = url.fragment ?? URLComponents(url: url, resolvingAgainstBaseURL: false)?.fragment else { return nil }
        var b64: String?
        for part in frag.split(separator: "&") where part.hasPrefix("r=") { b64 = String(part.dropFirst(2)) }
        guard let b64, let data = PlanRead.base64urlDecode(b64),
              let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = o["id"] as? String, id.count <= 40,
              let backText = o["back"] as? String, let back = PlanRead.allowedBack(backText) else { return nil }
        let rig = o["rig"] as? [String: Any] ?? [:]
        let host = (rig["host"] as? String)?.trimmingCharacters(in: .whitespaces)
        return ReadRequest(id: id, rigId: (rig["id"] as? String) ?? "", rigName: (rig["name"] as? String) ?? "",
                           host: (host?.isEmpty ?? true) ? nil : host, back: back)
    }
}

public enum PlanRead {
    /// Planner addresses the plans may be handed back to (the live site and local copies).
    public static func allowedBack(_ s: String) -> URL? {
        guard let u = URL(string: s), let scheme = u.scheme?.lowercased(), let host = u.host?.lowercased(),
              u.user == nil, u.password == nil else { return nil }
        let ok = (scheme == "https" && ["astroimagingtools.com", "dgsgc.github.io"].contains(host))
            || (scheme == "http" && ["localhost", "127.0.0.1"].contains(host))
        guard ok, var c = URLComponents(url: u, resolvingAgainstBaseURL: false) else { return nil }
        c.fragment = nil
        c.query = nil
        return c.url
    }

    /// The longest hand-back link (Windows passes links to the browser on a command line).
    public static let maxLink = 30000

    public struct Result { public var url: URL; public var plans: Int; public var targets: Int; public var route: String }

    /// Connects (through Astro Rig Monitor's relay when set), verifies with the user's key,
    /// reads every plan and the filter wheel's names, and builds the link back to the planner.
    public static func read(_ req: ReadRequest, host: String, keyPEM: String, relay: String?) throws -> Result {
        let (air, route) = try DirectSend.open(host: host, relay: relay)
        defer { air.close() }
        try air.verify(keyPEM: keyPEM)
        guard let reply = try air.call("get_plan", [["id": 1]]) else {
            throw RPCError("The ASIAIR didn't answer when asked for its plans.")
        }
        let plans = (AirRPC.result(reply) as? [[String: Any]]) ?? []
        // A sequence's filter is the wheel's slot, 0-based; with no wheel it means "as it is".
        let wheel = (try? air.wheelNames()) ?? []
        let projects = Self.projects(plans, wheel: wheel)
        let payload: [String: Any] = [
            "v": 1, "app": "astro-plan-sender", "id": req.id,
            "rig": ["id": req.rigId, "name": req.rigName],
            "at": Int(Date().timeIntervalSince1970),
            "projects": projects,
        ]
        let code = try encode(payload)
        guard var c = URLComponents(url: req.back, resolvingAgainstBaseURL: false) else { throw RPCError("The planner's address is damaged.") }
        c.fragment = "asiair=" + code
        guard let url = c.url else { throw RPCError("The planner's address is damaged.") }
        if url.absoluteString.count > maxLink {
            throw RPCError("The ASIAIR has too many plans to hand back in one go (\(plans.count) plans). Delete old plans in the ASIAIR app, then read again.")
        }
        let targets = projects.reduce(0) { $0 + (($1["targets"] as? [Any])?.count ?? 0) }
        return Result(url: url, plans: projects.count, targets: targets, route: route)
    }

    /// ASIAIR plans in the planner's import shape: one project per plan, its targets with
    /// J2000 RA/Dec in degrees, and the light lines with frames asked for and taken.
    static func projects(_ plans: [[String: Any]], wheel: [String]) -> [[String: Any]] {
        func num(_ v: Any?) -> Double? { (v as? NSNumber)?.doubleValue }
        var out: [[String: Any]] = []
        for p in plans {
            let ts = (p["targets"] as? [[String: Any]]) ?? []
            var targets: [[String: Any]] = []
            for t in ts {
                guard let c = t["target_coord"] as? [Any], c.count >= 2,
                      let raH = num(c[0]), let dec = num(c[1]), raH.isFinite, dec.isFinite, abs(dec) <= 90 else { continue }
                var lines: [[String: Any]] = []
                for q in (t["seqs"] as? [[String: Any]]) ?? [] {
                    guard ((q["type"] as? String) ?? "light").lowercased() == "light",
                          let exp = num(q["exp"]), exp > 0 else { continue }
                    let slot = (q["filter"] as? Int) ?? 0
                    let filter = wheel.indices.contains(slot) ? wheel[slot] : ""
                    var line: [String: Any] = [
                        "filter": filter, "exposure": exp,
                        "bin": (q["bin"] as? Int) ?? 1,
                        "desired": max(0, (q["repeat"] as? Int) ?? 0),
                        "accepted": max(0, (q["lapsed"] as? Int) ?? 0),
                        "enabled": (q["enable"] as? Bool) ?? true,
                    ]
                    if let g = q["gain"] as? Int, g != -10000 { line["gain"] = g }
                    lines.append(line)
                }
                let name = ((t["target_name"] as? String) ?? "").trimmingCharacters(in: .whitespaces)
                targets.append([
                    "name": name.isEmpty ? "Target \(targets.count + 1)" : name,
                    "ra": (raH * 15).truncatingRemainder(dividingBy: 360),
                    "dec": dec,
                    "enabled": (t["enable"] as? Bool) ?? true,
                    "plans": lines,
                ])
            }
            guard !targets.isEmpty else { continue }
            let planName = ((p["plan_name"] as? String) ?? "").trimmingCharacters(in: .whitespaces)
            // A plan with one target is that target: use the object's name.
            let name = targets.count == 1 ? (targets[0]["name"] as? String ?? planName) : (planName.isEmpty ? "Plan \((p["id"] as? Int) ?? 0)" : planName)
            out.append([
                "name": name,
                "plan": planName,
                "isMosaic": targets.count > 1,
                "selected": (p["enable"] as? Bool) ?? false,
                "targets": targets,
            ])
        }
        return out
    }

    /// JSON → raw DEFLATE → base64url (the planner undoes it with DecompressionStream('deflate-raw')).
    static func encode(_ obj: [String: Any]) throws -> String {
        let json = try JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])
        let packed = try (json as NSData).compressed(using: .zlib) as Data
        return packed.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func base64urlDecode(_ s: String) -> Data? {
        var t = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while t.count % 4 != 0 { t += "=" }
        return Data(base64Encoded: t)
    }
}
