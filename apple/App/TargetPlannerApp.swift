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
            (model.night ? Color.black : Color(red: 0x0f / 255, green: 0x12 / 255, blue: 0x16 / 255)).ignoresSafeArea()
            // To the bottom edge on iPhone, as in the other tools' apps: the page scrolls under the home indicator.
            PlannerWebView(model: model)
                .ignoresSafeArea(.container, edges: PlannerModel.platform == "iphone" ? .bottom : [])
                .opacity(model.state == .ready ? 1 : 0)
            switch model.state {
            case .loading:
                ProgressView().tint(model.night ? OfflineView.red : .white)
            case .offline(let message):
                OfflineView(message: message, night: model.night) { model.load() }
            case .ready:
                EmptyView()
            }
        }
        .preferredColorScheme(.dark)
        .statusBarHidden(model.night)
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
    let night: Bool
    let retry: () -> Void

    // The suite's colours (design/suite.css), day and night.
    static let red = Color(red: 0xd9 / 255, green: 0x3a / 255, blue: 0x2b / 255)
    private var accent: Color { night ? Self.red : Color(red: 0x3b / 255, green: 0xb3 / 255, blue: 0xa1 / 255) }
    private var text: Color { night ? Color(red: 0xee / 255, green: 0x55 / 255, blue: 0x45 / 255) : Color(red: 0xe6 / 255, green: 0xe9 / 255, blue: 0xee / 255) }
    private var quiet: Color { night ? Color(red: 0xc9 / 255, green: 0x40 / 255, blue: 0x2f / 255) : Color(red: 0xa9 / 255, green: 0xb2 / 255, blue: 0xbf / 255) }

    // The same layout as the other tools' apps (their Message screen and main button).
    var body: some View {
        GeometryReader { g in  // centred when it fits, and scrolls when large text makes it taller than the screen
            ScrollView {
                VStack(spacing: 14) {
                    Image(systemName: "wifi.exclamationmark").font(.system(size: 44)).foregroundStyle(accent).frame(minHeight: 60)
                    Text("Can’t reach the planner").font(.title.bold()).foregroundStyle(text)
                    Text(message).foregroundStyle(quiet)
                    Text("Your rigs and targets are safe: they’re kept on this device and backed up to iCloud.").foregroundStyle(quiet)
                    Button("Try again", action: retry).buttonStyle(MainButton(color: accent, label: night ? .black : Color(red: 0x04 / 255, green: 0x20 / 255, blue: 0x1b / 255))).padding(.top, 18)
                }
                .multilineTextAlignment(.center).frame(maxWidth: 420).padding(24).frame(maxWidth: .infinity, minHeight: g.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
    }
}

struct MainButton: ButtonStyle {
    let color: Color, label: Color

    func makeBody(configuration c: Configuration) -> some View {
        c.label.font(.headline).foregroundStyle(label)
            .frame(maxWidth: .infinity, minHeight: 56).background(color, in: .rect(cornerRadius: 14))
            .opacity(c.isPressed ? 0.7 : 1).contentShape(.rect)
    }
}

/// The Mac's File menu: no document Duplicate, Move, Rename or Export As (the planner isn't a document).
final class AppDelegate: UIResponder, UIApplicationDelegate {
    override func buildMenu(with builder: UIMenuBuilder) {
        super.buildMenu(with: builder)
        builder.remove(menu: .document)
    }
}
