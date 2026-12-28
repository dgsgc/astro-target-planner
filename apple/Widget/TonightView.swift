// How the widget looks. The suite's colours (design/suite.css) in light and dark; in iOS's tinted and clear
// styles the system picks the colours, so there everything is one colour at different strengths.

import SwiftUI
import WidgetKit

struct Look {
    var dark: Bool, plain: Bool
    private func c(_ d: UInt32, _ l: UInt32, _ strength: Double) -> Color {
        if plain { return Color.primary.opacity(strength) }
        let v = dark ? d : l
        return Color(red: Double(v >> 16 & 255) / 255, green: Double(v >> 8 & 255) / 255, blue: Double(v & 255) / 255)
    }
    var text: Color { c(0xe6e9ee, 0x1b1f24, 1) }
    var quiet: Color { c(0xa9b2bf, 0x4b5461, 0.85) }
    var accent: Color { c(0x3bb3a1, 0x1a7a6c, 1) }
    // See-through, as iOS may lighten a dark widget's background.
    var track: Color { dark && !plain ? Color.white.opacity(0.12) : c(0x2a3038, 0xe3e7ec, 0.18) }
    var moonLine: Color { c(0xd8d3bf, 0x8a8468, 0.85) }
    var moonLit: Color { c(0xe6e9ee, 0xf3efe2, 1) }
    var moonDark: Color { c(0x0f1216, 0x59636f, 0.2) }
    static func background(dark: Bool) -> Color { dark ? Color(red: 23 / 255, green: 27 / 255, blue: 33 / 255) : .white }
}

struct TonightBackground: View {
    @Environment(\.colorScheme) private var scheme
    var body: some View { Look.background(dark: scheme == .dark) }
}

struct TonightView: View {
    var content: TonightContent
    var now: Double? = nil
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme
    @Environment(\.widgetRenderingMode) private var mode
    var body: some View {
        TonightLayout(content: content, now: now, family: family, look: Look(dark: scheme == .dark, plain: mode != .fullColor))
            .padding(14)
            .widgetAccentable(false)
    }
}

struct TonightLayout: View {
    var content: TonightContent
    var now: Double? = nil
    var family: WidgetFamily
    var look: Look
    @Environment(\.dynamicTypeSize) private var type

    /// Larger text as far as each size has room for; every line may still shrink rather than be cut off.
    private var grow: CGFloat {
        let steps: CGFloat = type <= .large ? 0 : type == .xLarge ? 1 : type == .xxLarge ? 2 : type == .xxxLarge ? 3 : 4
        return 1 + steps * (family == .systemMedium ? 0.02 : 0.05)
    }
    private func f(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size * grow, weight: weight) }

    var body: some View {
        switch content {
        case .noSite:
            message("Add your site", family == .systemSmall ? "To see tonight’s dark hours" : "To see tonight’s dark hours and Moon.")
        case .outOfDate:
            message("Open the planner to update", family == .systemSmall ? "No times stored for tonight" : "It has no times stored for tonight.")
        case let .night(n, tz, saved, here):
            let w = Words(night: n, tz: tz)
            if family == .systemSmall { small(n, w) } else { wide(n, w, saved: saved, here: here) }
        }
    }

    private var header: some View {
        HStack(spacing: 6) {
            PlannerMark().stroke(style: StrokeStyle(lineWidth: 1.45, lineJoin: .round)).frame(width: 17, height: 17)
            Text("Tonight").font(f(14, .bold))
        }
        .foregroundStyle(look.accent).widgetAccentable().lineLimit(1).accessibilityAddTraits(.isHeader)
    }

    private func message(_ title: LocalizedStringKey, _ text: LocalizedStringKey) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            header
            Spacer(minLength: 0)
            Text(title).font(f(family == .systemSmall ? 14 : 15, .semibold)).foregroundStyle(look.text)
            Text(text).font(f(13)).foregroundStyle(look.quiet)
            if family != .systemSmall { Spacer(minLength: 0) }
        }
        .minimumScaleFactor(0.8)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func small(_ n: TonightData.Night, _ w: Words) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Spacer(minLength: 2)
            Text(w.label).font(f(13)).foregroundStyle(look.quiet)
            Text(w.hours).font(f(21, .bold)).tracking(-0.4).foregroundStyle(look.text)
            Spacer(minLength: 2)
            if let m = n.moon {
                HStack(spacing: 6) {
                    MoonDisc(moon: m, look: look).frame(width: 16, height: 16)
                    Text(w.moonShort).font(f(13)).foregroundStyle(look.quiet)
                }
                .accessibilityElement(children: .ignore).accessibilityLabel(w.moonSpoken)
            }
        }
        .lineLimit(1).minimumScaleFactor(0.6)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func wide(_ n: TonightData.Night, _ w: Words, saved: Int, here: Int) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(w.hours).font(f(25, .bold)).tracking(-0.5).foregroundStyle(look.text)
                    Text(w.length).font(f(13)).foregroundStyle(look.quiet)
                }
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityElement(children: .combine)
                Spacer(minLength: 0)
                if let m = n.moon {
                    HStack(spacing: 9) {
                        MoonDisc(moon: m, look: look).frame(width: 32, height: 32)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(w.moonFirst).font(f(13, .bold)).foregroundStyle(look.text)
                            Text(w.moonSecond).font(f(13)).foregroundStyle(look.quiet)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                    }
                    .layoutPriority(1).padding(.top, 2)
                    .accessibilityElement(children: .ignore).accessibilityLabel(w.moonSpoken)
                }
            }
            .padding(.top, 7)
            if n.sun != nil {
                if family == .systemMedium { Spacer(minLength: 0) }
                let x = now.map { n.place($0) }
                VStack(spacing: 3) {
                    MoonCurve(moon: n.moon, look: look)
                        .frame(minHeight: 8, maxHeight: 30).frame(height: family == .systemMedium ? nil : 30)
                    NightBar(night: n, look: look).mask(NowGap(x: x).fill(style: FillStyle(eoFill: true)))
                        .frame(height: 10).widgetAccentable()
                }
                .overlay { if let x { NowMark(x: x, moon: n.moon, look: look, bar: 13) } }
                .padding(.top, family == .systemMedium ? 0 : 6)
                HStack { Text(w.sunset); Spacer(); Text(w.sunrise) }
                    .fixedSize(horizontal: false, vertical: true)
                    .font(f(13)).foregroundStyle(look.quiet).padding(.top, 3)
            } else if family == .systemMedium { Spacer(minLength: 0) }
            if family == .systemLarge { targets(n, w, saved: saved, here: here) }
        }
        .lineLimit(1).minimumScaleFactor(0.6)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    @ViewBuilder private func targets(_ n: TonightData.Night, _ w: Words, saved: Int, here: Int) -> some View {
        Rectangle().fill(look.track).frame(height: 1).padding(.top, 9)
        Text("Your targets").font(f(13, .semibold)).foregroundStyle(look.quiet).padding(.top, 8).padding(.bottom, 4)
        let list = n.targets ?? []
        if let sun = n.sun, !list.isEmpty {
            // As many as fit: the shorter phones and larger text get fewer.
            ViewThatFits(in: .vertical) {
                ForEach((1...list.count).reversed(), id: \.self) { n in
                    rows(list.filter { $0.rank < n }, sun, w, gap: 7)
                    rows(list.filter { $0.rank < n }, sun, w, gap: 4.5)
                }
            }
            Spacer(minLength: 0)
        } else {
            let (title, text): (LocalizedStringKey, LocalizedStringKey) =
                saved == 0 ? ("No saved targets yet", "Add some and their best times show here.")
                : here == 0 ? ("No targets at this site", "They’re saved for a rig somewhere else.")
                : n.dark == nil ? ("Not dark enough tonight", "Your targets come back with darker nights.")
                : ("None of your targets is up tonight", "Open the planner for something that is.")
            Spacer(minLength: 0)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(f(15, .semibold)).foregroundStyle(look.text)
                Text(text).font(f(13)).foregroundStyle(look.quiet)
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: 0)
        }
    }

    private func rows(_ list: [TonightData.Target], _ sun: [Double], _ w: Words, gap: CGFloat) -> some View {
        VStack(spacing: gap) {
            ForEach(list, id: \.self) { t in
                VStack(spacing: 2) {
                    HStack(spacing: 8) {
                        Text(t.name).font(f(13, .semibold)).foregroundStyle(look.text).minimumScaleFactor(1).truncationMode(.tail)
                        Spacer(minLength: 0)
                        Text(w.times(t)).font(f(13, .medium).monospacedDigit()).foregroundStyle(look.quiet).fixedSize().layoutPriority(1)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    GeometryReader { g in
                        Capsule().fill(look.track)
                        ForEach(t.up, id: \.self) { u in
                            let x = (u[0] - sun[0]) / (sun[1] - sun[0]), y = (u[1] - sun[0]) / (sun[1] - sun[0])
                            Capsule().fill(look.accent).frame(width: max(4, g.size.width * (y - x))).offset(x: g.size.width * x)
                        }
                        .widgetAccentable()
                    }
                    .mask(NowGap(x: now.map { ($0 - sun[0]) / (sun[1] - sun[0]) }).fill(style: FillStyle(eoFill: true)))
                    .overlay {
                        if let now { NowLine(x: (now - sun[0]) / (sun[1] - sun[0]), look: look).padding(.vertical, -1.5) }
                    }
                    .frame(height: 4)
                }
                .accessibilityElement(children: .ignore).accessibilityLabel("\(t.name), \(w.times(t))")
            }
        }
    }
}

/// The night in words, in the site's own time zone and the device's own clock style (24-hour or not).
struct Words {
    var night: TonightData.Night
    var tz: TimeZone

    static let twelve = DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: .current)?.contains("a") ?? false

    func clock(_ s: Double) -> String {
        // Two digits on a 24-hour clock (05:56), as in the planner; 5:56 AM on a 12-hour one.
        var style = Self.twelve ? Date.FormatStyle(date: .omitted, time: .shortened)
            : Date.FormatStyle().hour(.twoDigits(amPM: .omitted)).minute(.twoDigits)
        style.timeZone = tz
        return Date(timeIntervalSince1970: s).formatted(style)
    }
    /// 18:22–05:56, or 6:22–11:15 PM where both share it.
    func range(_ a: Double, _ b: Double) -> String {
        let x = clock(a), y = clock(b)
        for end in ["AM", "PM"] where x.hasSuffix(end) && y.hasSuffix(end) && b - a < 43200 {
            return x.dropLast(2).trimmingCharacters(in: .whitespaces) + "–" + y
        }
        return x + "–" + y
    }
    func duration(_ s: Double) -> String {
        let m = Int((s / 60).rounded())
        return m < 60 ? "\(m) min" : m % 60 == 0 ? "\(m / 60) h" : "\(m / 60) h \(m % 60) min"
    }
    var label: String { night.sun == nil ? "The Sun doesn’t set" : night.dark == nil ? "Twilight all night" : night.full == true ? "Dark" : "Twilight only" }
    var hours: String { night.dark.map { range($0[0], $0[1]) } ?? "No darkness" }
    var length: String {
        guard night.sun != nil else { return "The Sun doesn’t set" }
        guard let d = night.dark else { return "Bright twilight all night" }
        return night.full == true ? "Dark for \(duration(d[1] - d[0]))" : "Twilight only"
    }
    var sunset: String { night.polar == true ? "The Sun doesn’t rise" : night.sun.map { "Sunset \(clock($0[0]))" } ?? "" }
    var sunrise: String { night.polar == true ? "" : night.sun.map { "Sunrise \(clock($0[1]))" } ?? "" }

    private var moonUp: Bool { (night.moon?.top ?? -1) >= 0 }
    private var moonWhen: String {
        guard let m = night.moon else { return "" }
        if let r = m.rise, let s = m.set, r < s { return range(r, s) }
        if let r = m.rise, m.set == nil { return "rises \(clock(r))" }
        if let s = m.set, m.rise == nil { return "sets \(clock(s))" }
        if let r = m.rise, let s = m.set { return "sets \(clock(s)), rises \(clock(r))" }
        return "up all night"
    }
    private var percent: String { "\(Int(((night.moon?.lit ?? 0) * 100).rounded()))%" }
    var moonShort: String { moonUp ? "\(percent), \(moonWhen)" : "No Moon tonight" }
    var moonFirst: String { moonUp ? moonShort : "No Moon" }
    var moonSecond: String { moonUp ? "Highest \(Int((night.moon?.top ?? 0).rounded()))°" : "all night" }
    var moonSpoken: String { moonUp ? "Moon \(moonShort). \(moonSecond)" : "No Moon tonight" }

    func times(_ t: TonightData.Target) -> String {
        if t.up.count > 1 { return duration(t.up.reduce(0) { $0 + $1[1] - $1[0] }) + " in all" }
        guard let u = t.up.first else { return "" }
        if let d = night.dark, abs(u[0] - d[0]) < 60, abs(u[1] - d[1]) < 60 { return "All night" }
        return range(u[0], u[1])
    }
}

/// The planner's mark: two overlapping frames.
struct PlannerMark: Shape {
    func path(in r: CGRect) -> Path {
        let k = r.width / 24
        var p = Path()
        p.addRoundedRect(in: CGRect(x: 3 * k, y: 4 * k, width: 11.5 * k, height: 9 * k), cornerSize: CGSize(width: 1.5 * k, height: 1.5 * k))
        p.addRoundedRect(in: CGRect(x: 9.5 * k, y: 11 * k, width: 11.5 * k, height: 9 * k), cornerSize: CGSize(width: 1.5 * k, height: 1.5 * k))
        return p
    }
}

struct MoonDisc: View {
    var moon: TonightData.Moon
    var look: Look
    var body: some View {
        ZStack {
            Circle().fill(look.moonDark)
            Lit(fraction: moon.lit).fill(look.moonLit).scaleEffect(x: moon.waxing ? 1 : -1)
            Circle().strokeBorder(look.quiet, lineWidth: 0.8)
        }
    }
    /// The lit part of a waxing Moon: the right half, plus or minus half an ellipse.
    struct Lit: Shape {
        var fraction: Double
        func path(in r: CGRect) -> Path {
            let R = r.width / 2, k = (1 - 2 * fraction) * R, c = CGPoint(x: r.midX, y: r.midY)
            var p = Path()
            for i in 0...40 {
                let a = -Double.pi / 2 + Double(i) / 40 * .pi, q = CGPoint(x: c.x + cos(a) * R, y: c.y + sin(a) * R)
                if i == 0 { p.move(to: q) } else { p.addLine(to: q) }
            }
            for i in 0...40 {
                let a = Double.pi / 2 - Double(i) / 40 * .pi
                p.addLine(to: CGPoint(x: c.x + cos(a) * k, y: c.y + sin(a) * R))
            }
            p.closeSubpath()
            return p
        }
    }
}

/// The Moon's height through the night. The bottom is the horizon and the top is straight up, every night.
struct MoonCurve: View {
    var moon: TonightData.Moon?
    var look: Look
    var body: some View {
        GeometryReader { g in
            if let moon, moon.top >= 0 {
                let pts = points(moon.curve, g.size)
                if let first = pts.first, let last = pts.last, pts.count > 1 {
                    let line = Path { p in p.addLines(pts) }
                    Path { p in
                        p.addPath(line)
                        p.addLine(to: CGPoint(x: last.x, y: g.size.height))
                        p.addLine(to: CGPoint(x: first.x, y: g.size.height))
                        p.closeSubpath()
                    }
                    .fill(look.moonLine.opacity(0.16))
                    line.stroke(look.moonLine, style: StrokeStyle(lineWidth: 2, lineJoin: .round))
                }
            }
        }
        .accessibilityHidden(true)
    }
    private func y(_ alt: Double, _ s: CGSize) -> CGFloat { Self.y(alt, s.height) }
    static func y(_ alt: Double, _ height: CGFloat) -> CGFloat { height * (1 - max(0, alt) / 90) }
    private func points(_ curve: [[Double]], _ s: CGSize) -> [CGPoint] {
        var out: [CGPoint] = [], last: [Double]?
        for c in curve where c.count == 2 {
            if let l = last, (l[1] < 0) != (c[1] < 0) {
                let f = -l[1] / (c[1] - l[1])
                out.append(CGPoint(x: (l[0] + f * (c[0] - l[0])) * s.width, y: s.height))
            }
            if c[1] >= 0 { out.append(CGPoint(x: c[0] * s.width, y: y(c[1], s))) }
            last = c
        }
        return out
    }
}

/// The current time: a line through the bar, hanging from the Moon where it is on its curve, if it's up.
struct NowMark: View {
    var x: Double
    var moon: TonightData.Moon?
    var look: Look
    var bar: CGFloat               // the height below the curve
    var body: some View {
        GeometryReader { g in
            let height = g.size.height - bar, up = moon?.height(at: x) ?? -1
            let y = max(6.5, MoonCurve.y(up, height))
            // From the Moon down through the bar, or from just above the bar when the Moon is down.
            NowLine(x: x, look: look).padding(.top, up >= 0 ? min(y + 6.5, height) : max(0, height - 4)).padding(.bottom, -1.5)
            if let moon, up >= 0 {
                MoonDisc(moon: moon, look: look).frame(width: 13, height: 13)
                    .background(Circle().fill(look.plain ? Color.clear : Look.background(dark: look.dark)))
                    .position(x: min(max(x * g.size.width, 6.5), g.size.width - 6.5), y: y)
            }
        }
        .accessibilityHidden(true)
    }
}

struct NowLine: View {
    var x: Double
    var look: Look
    var body: some View {
        GeometryReader { g in
            Capsule().fill(look.text).frame(width: 2).offset(x: min(max(x * g.size.width - 1, 0), g.size.width - 2))
        }
    }
}

/// Everything but a narrow gap either side of the line, so it stands out on a bar in any style.
struct NowGap: Shape {
    var x: Double?
    func path(in r: CGRect) -> Path {
        var p = Path(r)
        if let x { p.addRect(CGRect(x: x * r.width - 3, y: r.minY, width: 6, height: r.height).intersection(r)) }
        return p
    }
}

/// Sunset to sunrise: fades through twilight, and full once it's properly dark. Paler all night if it never is.
struct NightBar: View {
    var night: TonightData.Night
    var look: Look
    var body: some View {
        ZStack {
            Capsule().fill(look.track)
            Capsule().fill(LinearGradient(stops: stops, startPoint: .leading, endPoint: .trailing))
        }
        .accessibilityHidden(true)
    }
    private var stops: [Gradient.Stop] {
        guard let sun = night.sun else { return [] }
        func s(_ t: Double, _ strength: Double) -> Gradient.Stop {
            .init(color: look.accent.opacity(strength), location: min(1, max(0, (t - sun[0]) / (sun[1] - sun[0]))))
        }
        let civil = night.twilight?.first ?? nil, nautical = (night.twilight?.count ?? 0) > 1 ? night.twilight![1] : nil
        let mid = night.full == true ? 0.45 : 0.5
        var a = [s(sun[0], 0)], b = [s(sun[1], 0)]
        if let c = civil { a.append(s(c[0], 0.15)); b.insert(s(c[1], 0.15), at: 0) }
        if let c = nautical { a.append(s(c[0], mid)); b.insert(s(c[1], mid), at: 0) }
        if night.full == true, let d = night.dark {
            a += [s(d[0], 0.6), s(d[0], 1)]
            b = [s(d[1], 1), s(d[1], 0.6)] + b
        }
        return a + b
    }
}
