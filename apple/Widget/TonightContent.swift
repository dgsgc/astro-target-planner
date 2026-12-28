// What the widget shows, and when it moves on.

import Foundation
import WidgetKit

struct TonightEntry: TimelineEntry {
    var date: Date
    var content: TonightContent
}

/// What one entry shows.
enum TonightContent {
    case noSite, outOfDate
    case night(TonightData.Night, tz: TimeZone, saved: Int, here: Int)

    var isNight: Bool { if case .night = self { true } else { false } }

    static func entries(_ data: TonightData?, from now: Date) -> [TonightEntry] {
        guard let data else { return [TonightEntry(date: now, content: .outOfDate)] }
        guard data.site else { return [TonightEntry(date: now, content: .noSite)] }
        let tz = data.tz.flatMap(TimeZone.init(identifier:)) ?? .current
        var out: [TonightEntry] = [], start = now
        for n in data.nights where n.end > now.timeIntervalSince1970 {
            out.append(TonightEntry(date: start, content: .night(n, tz: tz, saved: data.saved, here: data.here)))
            start = Date(timeIntervalSince1970: n.end)
        }
        out.append(TonightEntry(date: start, content: .outOfDate))
        return out
    }

    /// A made-up night for the widget gallery and the loading state.
    static let example: TonightContent = {
        let a = 16.4, b = 31.9, z = TimeZone(secondsFromGMT: 0)!
        func at(_ h: Double) -> Double { 20_833 * 86400 + h * 3600 }   // hours into an arbitrary day, shown in UTC
        let curve = stride(from: 0.0, through: 1.0, by: 0.05).map { x in [x, 53 * cos((x - 0.085) * 2.75)] }
        let night = TonightData.Night(
            end: at(b), sun: [at(a), at(b)], twilight: [[at(17.05), at(31.25)], [at(17.7), at(30.55)]], dark: [at(18.35), at(29.95)], full: true,
            moon: .init(lit: 0.52, waxing: true, rise: nil, set: at(25.1), top: 53, topAt: 0.085, curve: curve),
            targets: [.init(name: "M31", up: [[at(18.35), at(23)]], rank: 0), .init(name: "Heart Nebula", up: [[at(18.35), at(27.1)]], rank: 1),
                      .init(name: "M81 and M82", up: [[at(18.35), at(29.95)]], rank: 2), .init(name: "Rosette Nebula", up: [[at(19.7), at(26)]], rank: 3)])
        return .night(night, tz: z, saved: 4, here: 4)
    }()
}
