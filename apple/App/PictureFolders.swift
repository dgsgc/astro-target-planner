// Folders of pictures for Your images → Add a folder: the app picks the folder (on
// this device, iCloud Drive or a server added in Files / Finder), remembers it with a
// bookmark so it opens again by itself, lists its pictures and hands each one to the
// page when asked. The page keeps the plate solutions with the plans.

import UIKit
import UniformTypeIdentifiers

@MainActor
final class PictureFolders: NSObject, UIDocumentPickerDelegate {
    private var picking: CheckedContinuation<URL?, Never>?
    private var open: [String: URL] = [:] // folder name (lower case) → URL being accessed
    private let store = "pictureFolderBookmarks"

    private static let pictureTypes: Set<String> = ["jpg", "jpeg", "png", "webp", "wcs", "json"]

    /// Shows the folder picker; the folder's listing, or ["cancelled": true].
    func pick(from presenter: UIViewController?) async -> [String: Any] {
        guard let presenter else { return ["error": "No window to show the folder picker in"] }
        let url: URL? = await withCheckedContinuation { done in
            picking = done
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
            picker.delegate = self
            picker.allowsMultipleSelection = false
            presenter.present(picker, animated: true)
        }
        guard let url else { return ["cancelled": true] }
        guard url.startAccessingSecurityScopedResource() else { return ["error": "The app wasn’t allowed to open that folder"] }
        let name = url.lastPathComponent
        open[name.lowercased()] = url
        remember(url, as: name)
        return listing(of: url, name: name)
    }

    /// A folder picked before on this device, from its bookmark.
    func reopen(_ name: String) -> [String: Any] {
        let key = name.lowercased()
        if let url = open[key] { return listing(of: url, name: url.lastPathComponent) }
        guard let data = (UserDefaults.standard.dictionary(forKey: store) as? [String: Data])?[key] else {
            return ["error": "not picked on this device"]
        }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: data, options: Self.resolveOptions, relativeTo: nil, bookmarkDataIsStale: &stale) else {
            return ["error": "can’t be reached"]
        }
        guard url.startAccessingSecurityScopedResource() else { return ["error": "can’t be reached"] }
        open[key] = url
        if stale { remember(url, as: url.lastPathComponent) }
        return listing(of: url, name: url.lastPathComponent)
    }

    /// One file from an open folder, as base64.
    func read(_ name: String, path: String) -> [String: Any] {
        guard let folder = open[name.lowercased()] else { return ["error": "The folder isn’t open"] }
        let url = folder.appendingPathComponent(path)
        guard url.standardizedFileURL.path.hasPrefix(folder.standardizedFileURL.path) else { return ["error": "Not in the folder"] }
        do {
            let data = try Data(contentsOf: url, options: .mappedIfSafe)
            return ["data": data.base64EncodedString()]
        } catch {
            return ["error": "\(url.lastPathComponent) couldn’t be read"]
        }
    }

    /// The solutions file, written into the folder (so devices without the plans can use it too).
    func write(_ name: String, file: String, text: String) -> [String: Any] {
        guard let folder = open[name.lowercased()], !file.contains("/") else { return ["ok": false] }
        do {
            try text.write(to: folder.appendingPathComponent(file), atomically: true, encoding: .utf8)
            return ["ok": true]
        } catch {
            return ["ok": false] // a read-only share: fine, the plans keep the solutions
        }
    }

    // MARK: - Picker

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        picking?.resume(returning: urls.first)
        picking = nil
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        picking?.resume(returning: nil)
        picking = nil
    }

    // MARK: - Helpers

    private static var bookmarkOptions: URL.BookmarkCreationOptions {
        #if targetEnvironment(macCatalyst)
        return [.withSecurityScope]
        #else
        return []
        #endif
    }

    private static var resolveOptions: URL.BookmarkResolutionOptions {
        #if targetEnvironment(macCatalyst)
        return [.withSecurityScope]
        #else
        return []
        #endif
    }

    private func remember(_ url: URL, as name: String) {
        guard let data = try? url.bookmarkData(options: Self.bookmarkOptions, includingResourceValuesForKeys: nil, relativeTo: nil) else { return }
        var all = (UserDefaults.standard.dictionary(forKey: store) as? [String: Data]) ?? [:]
        all[name.lowercased()] = data
        UserDefaults.standard.set(all, forKey: store)
    }

    /// The pictures, .wcs files and the solutions file in a folder and its sub-folders.
    private func listing(of folder: URL, name: String) -> [String: Any] {
        var files: [[String: Any]] = []
        let base = folder.standardizedFileURL.pathComponents.count
        let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey]
        guard let walk = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: keys,
                                                        options: [.skipsHiddenFiles, .skipsPackageDescendants]) else {
            return ["error": "can’t be reached"]
        }
        for case let url as URL in walk {
            let parts = url.standardizedFileURL.pathComponents
            if parts.count - base > 9 { walk.skipDescendants(); continue }
            guard Self.pictureTypes.contains(url.pathExtension.lowercased()),
                  let values = try? url.resourceValues(forKeys: Set(keys)), values.isRegularFile == true else { continue }
            files.append(["name": url.lastPathComponent, "path": parts[base...].joined(separator: "/"), "size": values.fileSize ?? 0])
            if files.count >= 20000 { break }
        }
        return ["name": name, "files": files]
    }
}
