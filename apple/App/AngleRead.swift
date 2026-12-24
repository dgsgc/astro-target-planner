// The camera's angle for a rig's settings ("Read from the rig"), read over the home network. Nothing moves and
// nothing is changed on a rig.
//
// - ASIAIR: its last plate solve, asked over its own connection with the user's key (as Direct send connects).
//   If that can't be read, the last solve Astro Rig Monitor recorded for that ASIAIR.
// - N.I.N.A.: the Mosaic Planner Bridge plugin's /mpb/v1/angle: the rotator's angle, or a plate solve of the
//   newest light frame. The plugin wants a one-off pairing code first; the token it gives is kept by the caller.
//
// The same as windows-app/src/AngleRead.cs.

import Foundation

enum AngleRead {
    /// {angle, fov} from a plate solve: the reply itself, or its "result". Nil unless it's a finished solve.
    static func solve(_ reply: Any?) -> [String: Any]? {
        guard let o = reply as? [String: Any] else { return nil }
        if let state = o["state"] as? String, state != "complete" { return nil }
        let r = (o["result"] as? [String: Any]) ?? o
        guard let n = r["angle"] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return nil }
        var out: [String: Any] = ["angle": n.doubleValue]
        if let fov = r["fov"] as? [Double], fov.count == 2, fov[0] > 0, fov[1] > 0 { out["fov"] = fov }
        return out
    }

    /// The ASIAIR's own last solve. Throws when it can't be asked; nil when it has none.
    static func fromAsiair(host: String, pem: String, relay: String?) throws -> [String: Any]? {
        let (air, _) = try DirectSend.open(host: host, relay: relay)
        defer { air.close() }
        try air.verify(keyPEM: pem)
        guard var out = solve(AirRPC.result(try air.call("get_last_solve_result"))) else { return nil }
        out["source"] = "asiair"
        return out
    }

    /// The last solve Astro Rig Monitor has for this ASIAIR: its rig at the same address, else of the same name.
    static func fromMonitor(host: String, name: String) async -> [String: Any]? {
        let monitors = await Task.detached { RelayFinder.monitors(relayingOnly: false) }.value
        for (at, port) in monitors {
            let h = at.contains(":") ? "[\(at)]" : at
            guard let url = URL(string: "http://\(h):\(port)/progress.json"),
                  let (data, _) = try? await URLSession.shared.data(for: URLRequest(url: url, timeoutInterval: 15)),
                  let d = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let solves = d["solves"] as? [String: Any] else { continue }
            let want = host.isEmpty ? [] : RelayFinder.ips(host)
            let rigs = (d["rigs"] as? [[Any]]) ?? []
            let same = rigs.first { $0.count > 2 && !(($0[2] as? String) ?? "").isEmpty && !RelayFinder.ips($0[2] as! String).isDisjoint(with: want) }?[0] as? String
            let named = solves.keys.first { $0.lowercased() == name.lowercased() }
            guard let key = same ?? named, let found = solves[key], var out = solve(found) else { continue }
            out["source"] = "monitor"
            out["t"] = (found as? [String: Any])?["t"]
            return out
        }
        return nil
    }

    struct NinaReply { var status: Int; var body: [String: Any] }

    static func nina(_ base: String, _ path: String, _ body: [String: Any], token: String?, timeout: TimeInterval) async throws -> NinaReply {
        guard let url = URL(string: base + path), url.scheme == "http" || url.scheme == "https" else { throw RPCError("Give the rig its N.I.N.A. PC’s address first.") }
        var req = URLRequest(url: url, timeoutInterval: timeout)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let data: Data, res: URLResponse
        do { (data, res) = try await URLSession.shared.data(for: req) } catch {
            throw RPCError("No answer from \(base). Is N.I.N.A. running there with the Mosaic Planner Bridge plugin switched on, on the same network?")
        }
        guard let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw RPCError("\(base) answered, but not as the Mosaic Planner Bridge. Is the address right?")
        }
        return NinaReply(status: (res as? HTTPURLResponse)?.statusCode ?? 0, body: o)
    }

    /// {ok, angle, source: "rotator" | "solve", t} · {needCode, error} when it must be paired first · {error}.
    /// save keeps a new token (or drops one that's no longer accepted).
    static func fromNina(base: String, code: String?, token: String?, save: (String?) -> Void) async -> [String: Any] {
        do {
            var token = token
            if let code, !code.isEmpty {
                let r = try await nina(base, "/mpb/v1/pair", ["code": code], token: nil, timeout: 8)
                guard let t = r.body["token"] as? String else {
                    return ["needCode": r.body["pair"] as? Bool ?? false, "error": r.body["error"] as? String ?? "Pairing didn’t work."]
                }
                token = t
                save(t)
            }
            guard let token else { return ["needCode": true] }
            let info = try await nina(base, "/mpb/v1/angle", [:], token: token, timeout: 8)
            if info.status == 401 { save(nil); return ["needCode": true] }
            guard info.body["ok"] as? Bool == true else { return ["error": info.body["error"] as? String ?? "N.I.N.A. couldn’t give the angle."] }
            if let a = (info.body["rotator"] as? [String: Any])?["angle"] as? Double { return ["ok": true, "angle": a, "source": "rotator"] }
            // No rotator: N.I.N.A. solves its newest light frame (or gives that solve again).
            let r = try await nina(base, "/mpb/v1/angle", ["solve": true], token: token, timeout: 130)
            guard let s = r.body["solve"] as? [String: Any], let a = s["angle"] as? Double else {
                return ["error": r.body["error"] as? String ?? "N.I.N.A. couldn’t give the angle."]
            }
            return ["ok": true, "angle": a, "source": "solve", "t": s["frameAt"] ?? NSNull()]
        } catch { return ["error": "\(error)"] }
    }
}
