// The Tonight widget: small and medium show the night (dark hours and the Moon), large adds your targets.

import SwiftUI
import WidgetKit

@main
struct TonightWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "Tonight", provider: TonightProvider()) { entry in
            TonightView(content: entry.content, now: entry.now)
                .containerBackground(for: .widget) { TonightBackground() }
        }
        .configurationDisplayName("Tonight")
        .description("Dark hours and the Moon at your site. The large size adds your targets.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

struct TonightProvider: TimelineProvider {
    private var example: TonightEntry { TonightEntry(date: .now, content: .example, now: TonightContent.exampleNow) }

    func placeholder(in context: Context) -> TonightEntry { example }

    func getSnapshot(in context: Context, completion: @escaping (TonightEntry) -> Void) {
        let first = TonightContent.entries(TonightData.load(), from: .now).first
        // In the widget gallery, show an example rather than "Open the planner".
        if context.isPreview, !(first?.content.isNight ?? false) { completion(example); return }
        completion(first ?? TonightEntry(date: .now, content: .outOfDate))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TonightEntry>) -> Void) {
        // Tonight with its marker moving, the nights after it, then "Open the planner". Asked for again at sunrise,
        // and by the app whenever the page has worked out new nights.
        let data = TonightData.load(), now = Date.now
        completion(Timeline(entries: TonightContent.entries(data, from: now),
                            policy: TonightContent.refresh(data, from: now).map { .after($0) } ?? .never))
    }
}
