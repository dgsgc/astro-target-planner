// Keeps the nights the page has worked out where the Tonight widget can read them: a folder the app and its
// widget share on this device (an app group). Nothing is sent anywhere, and the file holds times and target
// names, not the site's position. The Mac app has no widget.

import Foundation
#if !targetEnvironment(macCatalyst)
import WidgetKit
#endif

enum WidgetStore {
    private static var file: URL? {
        #if targetEnvironment(macCatalyst)
        return nil
        #else
        guard let group = Bundle.main.object(forInfoDictionaryKey: "AppGroup") as? String, !group.isEmpty else { return nil }
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?.appendingPathComponent("tonight.json")
        #endif
    }

    static var available: Bool { file != nil }

    static func save(_ text: String) async -> Bool {
        guard let file, let data = text.data(using: .utf8),
              (try? JSONSerialization.jsonObject(with: data)) is [String: Any] else { return false }
        // Readable while the phone is locked (after its first unlock), so the widget can move on overnight.
        let ok = await Task.detached {
            (try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])) != nil
        }.value
        #if !targetEnvironment(macCatalyst)
        if ok { WidgetCenter.shared.reloadAllTimelines() }
        #endif
        return ok
    }
}
