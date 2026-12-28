// The Tonight widget: small and medium show the night (dark hours and the Moon), large adds your targets.

import SwiftUI
import WidgetKit

@main
struct TonightWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "Tonight", provider: TonightProvider()) { entry in
            TonightView(content: entry.content)
                .containerBackground(for: .widget) { TonightBackground() }
        }
        .configurationDisplayName("Tonight")
        .description("Dark hours and the Moon at your site. The large size adds your targets.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

struct TonightProvider: TimelineProvider {
    func placeholder(in context: Context) -> TonightEntry { TonightEntry(date: .now, content: .example) }

    func getSnapshot(in context: Context, completion: @escaping (TonightEntry) -> Void) {
        let first = TonightContent.entries(TonightData.load(), from: .now).first
        // In the widget gallery, show an example rather than "Open the planner".
        if context.isPreview, !(first?.content.isNight ?? false) { completion(TonightEntry(date: .now, content: .example)); return }
        completion(first ?? TonightEntry(date: .now, content: .outOfDate))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TonightEntry>) -> Void) {
        // One entry a night, each starting at the sunrise before it, then "Open the planner". The app asks for a
        // new timeline whenever the page has worked out new nights.
        completion(Timeline(entries: TonightContent.entries(TonightData.load(), from: .now), policy: .never))
    }
}
