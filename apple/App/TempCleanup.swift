// Every file picked in the page (Your images, a horizon, a backup) reaches it as a copy that WebKit's file
// picker makes in this app's temporary folder, in WKFileUploadPanel-XXXXXXXX. Nothing removes those copies,
// so full-size pictures pile up (13 GB on one Mac). They're only needed while the page is reading them:
// what the planner saves (IndexedDB) is WebKit's own copy. So they're cleared at launch, before the page loads, and never
// while it's running. Only that prefix, only this app's own temporary folder.

import Foundation

enum TempCleanup {
    static let prefix = "WKFileUploadPanel-"

    /// Removes the copies earlier runs left behind. Returns how many folders went.
    @discardableResult
    static func removePickedFileCopies(in folder: URL = FileManager.default.temporaryDirectory) -> Int {
        let fm = FileManager.default
        let items = (try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey])) ?? []
        var removed = 0
        for item in items where item.lastPathComponent.hasPrefix(prefix) {
            let kind = try? item.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            guard kind?.isDirectory == true, kind?.isSymbolicLink != true else { continue }
            if (try? fm.removeItem(at: item)) != nil { removed += 1 }
        }
        return removed
    }
}
