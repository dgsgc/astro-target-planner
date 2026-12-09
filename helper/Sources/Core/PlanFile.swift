// The send file the planner saves (".asiairplan", JSON).

import Foundation

public struct Exposure: Codable, Equatable, Sendable {
    public var type: String      // Light, Dark, Flat, Bias
    public var exposure: Double  // seconds
    public var gain: Int?        // nil = the app's "Default Gain"
    public var count: Int
    public var bin: Int          // 1...4
    /// The planner's filter for a mono rig (L, R, G, B, Ha, SII, OIII), or nil.
    /// The Sender picks it on the wheel by name (FilterMatch).
    public var filter: String?

    public var filterName: String? {
        guard let f = filter?.trimmingCharacters(in: .whitespaces), !f.isEmpty, type != "Dark", type != "Bias" else { return nil }
        return f
    }

    public var summary: String {
        let g = gain.map { "gain \($0)" } ?? "default gain"
        return "\(type)\(filterName.map { " \($0)" } ?? "") \(Self.fmt(exposure)) s × \(count), \(g), bin \(bin)"
    }
    static func fmt(_ x: Double) -> String {
        x == x.rounded() ? String(Int(x)) : String(x)
    }
}

public struct PlanTarget: Codable, Equatable, Sendable {
    public var name: String
    public var ra: Double
    public var dec: Double
}

public struct Plan: Codable, Equatable, Sendable {
    public var name: String
    public var importText: String
    public var targets: [PlanTarget]
    public var exposures: [Exposure]

    /// Filters the plan's lines ask for, in order. The Sender can't set them
    /// in the ASIAIR app yet, so they must be set there by hand.
    public var filters: [String] {
        var out: [String] = []
        for e in exposures { if let f = e.filterName, !out.contains(f) { out.append(f) } }
        return out
    }

    public var seconds: Double { exposures.reduce(0) { $0 + $1.exposure * Double($1.count) } * Double(targets.count) }

    public var summary: String {
        let h = Int(seconds) / 3600, m = (Int(seconds) % 3600) / 60
        var s = "\(name): \(targets.count) target\(targets.count == 1 ? "" : "s"), \(h)h \(m)m"
        for e in exposures { s += "\n  " + e.summary }
        if exposures.isEmpty { s += "\n  (no exposures)" }
        return s
    }
}

/// The rig the planner made the file for. Only the fields the Sender uses are
/// decoded; the planner writes more (focal length, fov, angle) that we ignore.
public struct PlanRig: Codable, Equatable, Sendable {
    public var name: String?
    public var host: String?
}

public struct PlanFile: Codable, Sendable {
    public var format: String
    public var version: Int
    public var plans: [Plan]
    public var rig: PlanRig?

    /// The ASIAIR address the planner carried along (to pre-fill direct send), or nil.
    public var host: String? {
        guard let h = rig?.host?.trimmingCharacters(in: .whitespaces), !h.isEmpty else { return nil }
        return h
    }

    public static func load(_ url: URL) throws -> PlanFile {
        try load(Data(contentsOf: url), name: url.lastPathComponent)
    }

    public static func load(_ data: Data, name: String) throws -> PlanFile {
        let f = try JSONDecoder().decode(PlanFile.self, from: data)
        guard f.format == "asiair-plan-sender" else { throw AXError("\(name) isn't an Astro Plan Sender file.") }
        guard f.version == 1 else { throw AXError("\(name) was made by a newer planner (version \(f.version)).") }
        for p in f.plans {
            guard !p.targets.isEmpty, p.importText.hasPrefix("Name,RA,DEC,Angle") else {
                throw AXError("Plan \(p.name) in \(name) has no targets.")
            }
            for e in p.exposures {
                guard ["Light", "Dark", "Flat", "Bias"].contains(e.type), (1...4).contains(e.bin),
                      e.exposure > 0, e.count > 0 else {
                    throw AXError("Plan \(p.name) has an exposure line the ASIAIR can't take: \(e.summary)")
                }
            }
        }
        return f
    }
}
