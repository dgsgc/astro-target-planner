// Astro Plan Sender: a small window that takes a send file from the
// Astro Target Planner and enters its plans into the ASIAIR app for Mac (or
// writes them straight to the ASIAIR), and reads an ASIAIR's plans back for the
// planner's Import targets.

import AppKit
import ApplicationServices
import SwiftUI
import UniformTypeIdentifiers

@main
struct PlanSenderApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
    @StateObject private var model = Model.shared

    var body: some Scene {
        Window("Astro Plan Sender", id: "main") {
            ContentView().tint(.plannerTeal)
                .environmentObject(model)
                .frame(minWidth: 460, idealWidth: 480, minHeight: 560, idealHeight: 600)
        }
        .windowResizability(.contentMinSize)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("Open Send File…") { model.chooseFile() }
                    .keyboardShortcut("o")
            }
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func application(_ application: NSApplication, open urls: [URL]) {
        guard let url = urls.first else { return }
        if url.scheme == PlanLink.scheme && url.host == "read" {
            // From the planner's Import targets → From the ASIAIR: read the plans and hand them back.
            Task { @MainActor in
                if let req = ReadRequest.from(url) {
                    Model.shared.startRead(req)
                } else {
                    Model.shared.error = "The planner's link to read plans was damaged. Press Read plans in the planner's Import targets again."
                }
                NSApp.activate(ignoringOtherApps: true)
            }
        } else if url.scheme == PlanLink.scheme {
            // From the online planner's Send to ASIAIR: the plans are in the link.
            Task { @MainActor in
                if let data = PlanLink.data(from: url) {
                    Model.shared.load(data, from: "From the planner")
                } else {
                    Model.shared.error = "The planner's link didn't hold a plan. Press Send to ASIAIR in the planner again."
                }
                NSApp.activate(ignoringOtherApps: true)
            }
        } else {
            Task { @MainActor in Model.shared.load(url) }
        }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

/// `asiairplan://send#p=<base64url JSON send file>`: how the online planner hands
/// plans to this app (a web page can open an app's link, but not save a file and
/// open it). The plan is after the #; nothing goes over the network.
enum PlanLink {
    static let scheme = "asiairplan"

    static func data(from url: URL) -> Data? {
        guard let fragment = url.fragment ?? URLComponents(url: url, resolvingAgainstBaseURL: false)?.fragment else { return nil }
        var b64: String?
        for part in fragment.split(separator: "&") where part.hasPrefix("p=") { b64 = String(part.dropFirst(2)) }
        guard var s = b64, !s.isEmpty else { return nil }
        s = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while s.count % 4 != 0 { s += "=" }
        return Data(base64Encoded: s)
    }
}
