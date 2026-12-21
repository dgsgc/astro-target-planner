// Astro Target Planner for iPhone, iPad and Mac (Mac Catalyst, so Intel Macs too).
//
// The planner itself is the live web page (so it's always the current version); the app adds what a
// web page can't do: it keeps the plans safe in iCloud Drive by itself and brings them to the person's
// other devices, and it hands files, links to other apps and downloads to the system.

import SwiftUI
import UIKit

@main
struct TargetPlannerApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var planner = PlannerModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            PlannerScreen(model: planner)
                .onChange(of: phase) { _, now in
                    if now == .active { planner.becameActive() }
                }
        }
        .commands {
            // One planner window: it holds the one web view, and a second window would show nothing.
            CommandGroup(replacing: .newItem) {}
            // Back up and restore the plans (iCloud keeps a copy by itself; these are for files of your own).
            CommandGroup(replacing: .importExport) {
                Button("Back Up to a File…") { planner.backUpToFile() }
                    .keyboardShortcut("s", modifiers: [.command, .shift])
                Button("Restore from a File…") { planner.restoreFromFile() }
                    .keyboardShortcut("o")
            }
            // Help: the planner's pages, the tour, problems (GitHub issues) and support.
            CommandGroup(replacing: .help) {
                Button("Astro Target Planner Help") { planner.openPage("https://astroimagingtools.com/astro-target-planner/") }
                Button("How to Send Plans") { planner.openPage("https://astroimagingtools.com/astro-target-planner/send/") }
                Button("Take the Tour") { planner.startTour() }
                Divider()
                Button("More Astro Imaging Tools") { planner.openPage("https://astroimagingtools.com/") }
                Divider()
                Button("Report a Problem…") { planner.openPage("https://github.com/dgsgc/astro-target-planner/issues") }
                Button("Buy Me a Coffee") { planner.openPage("https://buymeacoffee.com/ggkl5sddcp") }
            }
            CommandGroup(after: .toolbar) {
                Button("Reload Planner") { planner.load() }
                    .keyboardShortcut("r")
            }
        }
    }
}

/// The planner, or a note when it can't be reached.
struct PlannerScreen: View {
    @ObservedObject var model: PlannerModel

    var body: some View {
        ZStack {
            Color(red: 0x0f / 255, green: 0x12 / 255, blue: 0x16 / 255).ignoresSafeArea()
            PlannerWebView(model: model)
                .opacity(model.state == .ready ? 1 : 0)
            switch model.state {
            case .loading:
                ProgressView().tint(.white)
            case .offline(let message):
                OfflineView(message: message) { model.load() }
            case .ready:
                EmptyView()
            }
        }
        .preferredColorScheme(.dark)
        #if targetEnvironment(macCatalyst)
        .onAppear {
            for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
                scene.sizeRestrictions?.minimumSize = CGSize(width: 900, height: 600)
                scene.titlebar?.titleVisibility = .hidden
                #if DEBUG
                // Store screenshots: launch with -windowSize 1440x900 for an exact window size.
                if let size = UserDefaults.standard.string(forKey: "windowSize"),
                   let w = Double(size.split(separator: "x").first ?? ""), let h = Double(size.split(separator: "x").last ?? "") {
                    scene.requestGeometryUpdate(.Mac(systemFrame: CGRect(x: 80, y: 60, width: w, height: h)))
                }
                #endif
            }
        }
        #endif
    }
}

struct OfflineView: View {
    let message: String
    let retry: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "wifi.exclamationmark")
                .font(.system(size: 40))
                .foregroundStyle(Color(red: 0x3b / 255, green: 0xb3 / 255, blue: 0xa1 / 255))
            Text("Can’t reach the planner")
                .font(.title3.weight(.semibold))
            Text(message)
                .font(.callout)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Text("Your rigs and targets are safe: they’re kept on this device and backed up to iCloud.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button("Try again", action: retry)
                .buttonStyle(.borderedProminent)
                .tint(Color(red: 0x3b / 255, green: 0xb3 / 255, blue: 0xa1 / 255))
                .padding(.top, 4)
        }
        .frame(maxWidth: 360)
        .padding(24)
    }
}

/// The Mac's File menu: no document Duplicate, Move, Rename or Export As (the planner isn't a document).
final class AppDelegate: UIResponder, UIApplicationDelegate {
    override func buildMenu(with builder: UIMenuBuilder) {
        super.buildMenu(with: builder)
        builder.remove(menu: .document)
    }
}
