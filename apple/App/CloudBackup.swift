// The planner's backup file, kept by the app.
//
// With iCloud Drive on, it goes in the app's iCloud folder ("Astro Target Planner" in the Files app), so the
// same plans reach the person's other iPhone, iPad and Mac. Without iCloud it stays in the app's own
// Documents folder (also visible in Files, On My iPad). Either way it's the same file the planner's
// Back up to a file makes, so Restore from a file reads it too.

import Foundation

final class CloudBackup: @unchecked Sendable {
    static let shared = CloudBackup()
    static let fileName = "Planner backup.json"

    enum Place: String { case icloud, device }

    private let queue = DispatchQueue(label: "planner.backup")
    private var folder: URL?
    private var place: Place = .device

    /// Finds the folder. Looking up the iCloud folder can take a moment, so it's done off the main thread.
    func prepare() async -> Place {
        await withCheckedContinuation { done in
            queue.async {
                if self.folder == nil {
                    let fm = FileManager.default
                    if let cloud = fm.url(forUbiquityContainerIdentifier: nil)?.appendingPathComponent("Documents", isDirectory: true) {
                        try? fm.createDirectory(at: cloud, withIntermediateDirectories: true)
                        self.folder = cloud
                        self.place = .icloud
                    } else {
                        self.folder = fm.urls(for: .documentDirectory, in: .userDomainMask).first
                        self.place = .device
                    }
                }
                done.resume(returning: self.place)
            }
        }
    }

    private var fileURL: URL? { folder?.appendingPathComponent(Self.fileName) }

    /// Writes the backup. Returns where it went, or nil if it couldn't be written.
    func save(_ text: String) async -> Place? {
        let place = await prepare()
        return await withCheckedContinuation { done in
            queue.async {
                guard let url = self.fileURL, let data = text.data(using: .utf8) else { done.resume(returning: nil); return }
                var ok = false
                var coordError: NSError?
                NSFileCoordinator().coordinate(writingItemAt: url, options: .forReplacing, error: &coordError) { target in
                    ok = (try? data.write(to: target, options: .atomic)) != nil
                }
                done.resume(returning: ok && coordError == nil ? place : nil)
            }
        }
    }

    /// Reads the backup, waiting a little for iCloud to bring down a newer copy from another device.
    func read() async -> String? {
        _ = await prepare()
        return await withCheckedContinuation { done in
            queue.async {
                guard let url = self.fileURL else { done.resume(returning: nil); return }
                let fm = FileManager.default
                if self.place == .icloud {
                    try? fm.startDownloadingUbiquitousItem(at: url)
                    // Up to 8 s for the newest copy; after that, read what's here.
                    for _ in 0..<16 {
                        let status = (try? url.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey]))?.ubiquitousItemDownloadingStatus
                        if status == nil || status == .current { break }
                        Thread.sleep(forTimeInterval: 0.5)
                    }
                }
                var text: String?
                var coordError: NSError?
                NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordError) { source in
                    text = try? String(contentsOf: source, encoding: .utf8)
                }
                done.resume(returning: text)
            }
        }
    }
}
