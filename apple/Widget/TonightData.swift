// What the planner page works out for the widget (src/widget.js). Times are seconds since 1970.

import Foundation

struct TonightData: Codable {
    struct Moon: Codable {
        var lit: Double, waxing: Bool
        var rise: Double?, set: Double?
        var top: Double, topAt: Double
        var curve: [[Double]]          // [how far through the night 0...1, height in degrees]

        /// Its height at a point in the night, between the curve's own points.
        func height(at x: Double) -> Double? {
            guard let i = curve.firstIndex(where: { $0[0] >= x }) else { return nil }
            guard i > 0 else { return curve[0][1] }
            let a = curve[i - 1], b = curve[i]
            return b[0] == a[0] ? b[1] : a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])
        }
    }
    struct Target: Codable, Hashable {
        var name: String
        var up: [[Double]]             // [[from, to], …]
        var rank: Int                  // 0 matters most: the last to go when there's less room
    }
    struct Night: Codable {
        var end: Double                // it stops being "tonight": sunrise
        var sun: [Double]?             // sunset, sunrise; nil when the Sun doesn't set
        var polar: Bool?               // the Sun doesn't rise: `sun` is then noon to noon
        var twilight: [[Double]?]?     // the Sun under -6 and -12 degrees
        var dark: [Double]?            // nil when it never gets dark enough
        var full: Bool?
        var moon: Moon?
        var targets: [Target]?

        func marks(_ t: Double) -> Bool { sun.map { t >= $0[0] && t < $0[1] } ?? false }
        /// How far through the night a time is, 0...1.
        func place(_ t: Double) -> Double { sun.map { (t - $0[0]) / ($0[1] - $0[0]) } ?? 0 }
    }
    var v: Int
    var site: Bool
    var saved: Int
    var here: Int
    var tz: String?
    var nights: [Night]

    static func load() -> TonightData? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "AppGroup") as? String,
              let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group),
              let data = try? Data(contentsOf: folder.appendingPathComponent("tonight.json")) else { return nil }
        return try? JSONDecoder().decode(TonightData.self, from: data)
    }
}
