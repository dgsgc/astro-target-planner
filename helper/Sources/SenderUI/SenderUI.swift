// The Send window shared by Astro Plan Sender and the Astro Target Planner
// app: the plans to send, permission and ASIAIR-app checks, Send, and a log.

import AppKit
import ApplicationServices
import SwiftUI
import UniformTypeIdentifiers

@MainActor
final class Model: ObservableObject {
    static let shared = Model()

    @Published var fileURL: URL?
    /// Where the plans came from when there is no file ("From the planner").
    @Published var sourceName: String?
    @Published var plans: [Plan] = []
    @Published var chosen: Set<String> = []
    @Published var log: [String] = []
    @Published var running = false
    @Published var trusted = AXIsProcessTrusted()
    @Published var asiairRunning = false
    @Published var error: String?

    // Direct send: talk to the ASIAIR over its own port 4700 with
    // the user's own RSA key, instead of driving the ASIAIR app. Opt-in.
    @Published var directMode = UserDefaults.standard.bool(forKey: "directMode") {
        didSet { UserDefaults.standard.set(directMode, forKey: "directMode") }
    }
    @Published var directHost = UserDefaults.standard.string(forKey: "directHost") ?? "" {
        didSet { UserDefaults.standard.set(directHost, forKey: "directHost") }
    }
    @Published var directKeyPath = UserDefaults.standard.string(forKey: "directKeyPath") ?? "" {
        didSet { UserDefaults.standard.set(directKeyPath, forKey: "directKeyPath") }
    }
    /// Astro Rig Monitor relay per ASIAIR address (optional; each rig has its own relay port).
    @Published var directRelays: [String: String] = (UserDefaults.standard.dictionary(forKey: "directRelays") as? [String: String]) ?? [:] {
        didSet { UserDefaults.standard.set(directRelays, forKey: "directRelays") }
    }
    /// The relay for the address in the box.
    var directRelay: String {
        get { directRelays[directHost.trimmingCharacters(in: .whitespaces).lowercased()] ?? "" }
        set {
            let h = directHost.trimmingCharacters(in: .whitespaces).lowercased()
            guard !h.isEmpty else { return }
            let v = newValue.trimmingCharacters(in: .whitespaces)
            if v.isEmpty { directRelays.removeValue(forKey: h) } else { directRelays[h] = v }
        }
    }
    /// Shown under the relay box after a search ("Found …" / "None found").
    @Published var relayNote = ""
    @Published var findingRelay = false
    /// A search for the relay has finished (found or not), for the first-time check.
    @Published var relaySearched = false

    /// The first-time check (address, key, Astro Rig Monitor) has been done or skipped.
    @Published var setupDone = UserDefaults.standard.bool(forKey: "setupDone") {
        didSet { UserDefaults.standard.set(setupDone, forKey: "setupDone") }
    }
    /// Show the first-time check unless it's been done, or direct send is already
    /// set up (people updating from an older version keep their settings).
    var needsSetup: Bool {
        guard !setupDone else { return false }
        let hadSettings = UserDefaults.standard.object(forKey: "directMode") != nil
        if hadSettings && !directMode { return false }   // already uses the ASIAIR app route
        return directHost.trimmingCharacters(in: .whitespaces).isEmpty || directKeyPath.isEmpty
    }
    /// Rig names by ASIAIR address, from the planner's files ("RC6").
    @Published var directNames: [String: String] = (UserDefaults.standard.dictionary(forKey: "directNames") as? [String: String]) ?? [:] {
        didSet { UserDefaults.standard.set(directNames, forKey: "directNames") }
    }
    /// The rig's name for an address, or the address itself.
    func rigName(_ host: String) -> String {
        let h = host.trimmingCharacters(in: .whitespaces)
        return directNames[h.lowercased()] ?? (h.isEmpty ? "your ASIAIR" : h)
    }
    func relay(for host: String) -> String { directRelays[host.trimmingCharacters(in: .whitespaces).lowercased()] ?? "" }
    /// Forget an ASIAIR (Settings).
    func forgetHost(_ host: String) {
        directHostRecents.removeAll { $0.caseInsensitiveCompare(host) == .orderedSame }
        directRelays.removeValue(forKey: host.lowercased())
    }
    /// Plans written so far in the current send, and how many in all (for the progress bar).
    @Published var sendDone = 0
    @Published var sendTotal = 0
    /// Where the last send went ("RC6").
    @Published var sentTo = ""

    /// Look for Astro Rig Monitor's relay for this ASIAIR (Bonjour + its /api/relay). Without `manual`,
    /// only fills an empty box.
    func findRelay(manual: Bool) {
        let host = directHost.trimmingCharacters(in: .whitespaces)
        guard !host.isEmpty, !findingRelay, manual || directRelay.isEmpty else { return }
        findingRelay = true
        relaySearched = false
        relayNote = "Looking for Astro Rig Monitor…"
        Thread.detachNewThread { [weak self] in
            let found = RelayFinder.find(asiair: host)
            Task { @MainActor in
                guard let self else { return }
                self.findingRelay = false
                self.relaySearched = true
                guard host == self.directHost.trimmingCharacters(in: .whitespaces) else { self.relayNote = ""; return }
                if let found {
                    self.directRelay = found
                    self.relayNote = "Found Astro Rig Monitor’s relay for this ASIAIR."
                } else {
                    self.relayNote = manual ? "No Astro Rig Monitor relay found for this ASIAIR." : ""
                }
            }
        }
    }

    /// ASIAIR addresses used before, newest first (for people with several rigs).
    @Published var directHostRecents: [String] = UserDefaults.standard.stringArray(forKey: "directHostRecents") ?? [] {
        didSet { UserDefaults.standard.set(directHostRecents, forKey: "directHostRecents") }
    }

    /// Shown as a success pop-up when a send finishes without a problem.
    struct Finish: Identifiable { let id = UUID(); let message: String }
    @Published var finished: Finish?

    /// Called with the plan names after a send finishes without a problem
    /// (the planner app uses it to clear its Waiting to send list).
    var onFinished: (([String]) -> Void)?

    /// Keep an address in the recent list (newest first, no duplicates, capped).
    func rememberHost(_ host: String) {
        let h = host.trimmingCharacters(in: .whitespaces)
        guard !h.isEmpty else { return }
        var list = directHostRecents.filter { $0.caseInsensitiveCompare(h) != .orderedSame }
        list.insert(h, at: 0)
        directHostRecents = Array(list.prefix(6))
    }

    /// Why Send is disabled (nil when it's ready), shown by the button.
    var disabledReason: String? {
        if running { return nil }
        if chosen.isEmpty { return "Tick at least one plan to send." }
        if directMode {
            if directHost.trimmingCharacters(in: .whitespaces).isEmpty { return "Enter your ASIAIR’s address." }
            if directKeyPath.isEmpty { return "Choose your RSA key file." }
        } else {
            if !trusted { return "Allow Accessibility above, then come back." }
            if !asiairRunning { return "Open the ASIAIR app (above)." }
        }
        return nil
    }

    private var sender: Sender?
    private var timer: Timer?

    init() {
        timer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { _ in
            Task { @MainActor in self.refresh() }
        }
        refresh()
    }

    func refresh() {
        trusted = AXIsProcessTrusted()
        asiairRunning = !NSRunningApplication.runningApplications(withBundleIdentifier: ASIAIRApp.bundleID).isEmpty
    }

    func askForPermission() {
        let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
        _ = AXIsProcessTrustedWithOptions(opts)
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
            NSWorkspace.shared.open(url)
        }
    }

    func chooseFile() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [UTType(filenameExtension: "asiairplan") ?? .json, .json]
        panel.allowsMultipleSelection = false
        if panel.runModal() == .OK, let url = panel.url { load(url) }
    }

    func chooseKey() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [UTType(filenameExtension: "pem") ?? .data, .data, .text]
        panel.allowsMultipleSelection = false
        panel.showsHiddenFiles = true   // the key is often a dotfile, e.g. ~/.asiair-key.pem
        panel.directoryURL = FileManager.default.homeDirectoryForCurrentUser
        panel.message = "Choose your RSA key file (the one you extracted from your own ASIAIR app). Press ⌘⇧. to show hidden files like .asiair-key.pem."
        if panel.runModal() == .OK, let url = panel.url { directKeyPath = url.path }
    }

    /// Plans handed over by the planner app.
    func load(_ data: Data, from source: String) {
        guard !running else { return }
        error = nil
        do {
            let f = try PlanFile.load(data, name: source)
            readRequest = nil
            readDone = nil
            fileURL = nil
            sourceName = source
            plans = f.plans
            chosen = Set(f.plans.map(\.name))
            if let h = f.host { directHost = h }   // the planner carried this rig’s address
            if let h = f.host, let n = f.rig?.name?.trimmingCharacters(in: .whitespaces), !n.isEmpty { directNames[h.lowercased()] = n }
            log = []
            finished = nil
            if directMode { findRelay(manual: false) }
        } catch {
            self.error = "\(error)"
        }
    }

    func load(_ url: URL) {
        error = nil
        do {
            let f = try PlanFile.load(url)
            readRequest = nil
            readDone = nil
            fileURL = url
            sourceName = nil
            plans = f.plans
            chosen = Set(f.plans.map(\.name))
            if let h = f.host { directHost = h }   // the planner carried this rig’s address
            if let h = f.host, let n = f.rig?.name?.trimmingCharacters(in: .whitespaces), !n.isEmpty { directNames[h.lowercased()] = n }
            log = []
            finished = nil
            if directMode { findRelay(manual: false) }
        } catch {
            self.error = "\(error)"
        }
    }

    var canSend: Bool {
        guard !running, !chosen.isEmpty else { return false }
        return directMode
            ? (!directHost.trimmingCharacters(in: .whitespaces).isEmpty && !directKeyPath.isEmpty)
            : (trusted && asiairRunning)
    }

    func send() {
        finished = nil
        if directMode { sendDirect() } else { sendViaApp() }
    }

    private func sendViaApp() {
        let todo = plans.filter { chosen.contains($0.name) }
        guard !todo.isEmpty else { return }
        running = true
        error = nil
        sendDone = 0
        sendTotal = 0   // no count from the ASIAIR app: the bar just moves
        sentTo = "the ASIAIR app"
        log = ["Sending \(todo.count) plan\(todo.count == 1 ? "" : "s"). Don’t use the mouse or keyboard until it has finished."]
        Thread.detachNewThread { [weak self] in
            var problem: String?
            do {
                let s = try Sender(log: { line in Task { @MainActor in self?.log.append(line) } })
                s.debugFolder = FileManager.default.urls(for: .desktopDirectory, in: .userDomainMask).first
                Task { @MainActor in self?.sender = s }
                try s.send(todo)
            } catch {
                problem = "\(error)"
            }
            Task { @MainActor in
                guard let self else { return }
                self.running = false
                self.sender = nil
                if let problem {
                    self.error = problem
                    self.log.append("Stopped: \(problem)")
                } else {
                    self.onFinished?(todo.map(\.name))
                    self.finished = Finish(message: "\(todo.count == 1 ? "The plan is" : "\(todo.count) plans are") in the ASIAIR app. Check \(todo.count == 1 ? "it" : "them") there, then start when you’re ready. You can close \(appName) now.")
                }
                NSApp.activate(ignoringOtherApps: true)
            }
        }
    }

    /// Direct send over 4700. Each plan becomes one ASIAIR plan, created
    /// not selected and not started. Needs the user's own RSA key.
    private func sendDirect() {
        let todo = plans.filter { chosen.contains($0.name) }
        guard !todo.isEmpty else { return }
        let host = directHost.trimmingCharacters(in: .whitespaces)
        let keyPath = (directKeyPath as NSString).expandingTildeInPath
        let relay = directRelay
        running = true
        error = nil
        sendDone = 0
        sendTotal = todo.count
        sentTo = rigName(host)
        log = ["Direct send to \(host)\(relay.isEmpty ? " over port 4700" : ", through Astro Rig Monitor at \(relay) if it answers") (\(todo.count) plan\(todo.count == 1 ? "" : "s"))…"]
        Thread.detachNewThread { [weak self] in
            var problem: String?
            var done: [String] = []
            do {
                let keyPEM = try readKey(keyPath)
                for plan in todo {
                    let r = try DirectSend.send(plan, host: host, keyPEM: keyPEM, allowAnyName: true, relay: relay)
                    let line = "✓ \(r.name): plan \(r.planId), \(r.targets) target\(r.targets == 1 ? "" : "s"), created (not started), \(r.route)"
                    Task { @MainActor in self?.log.append(line); self?.sendDone += 1 }
                    done.append(plan.name)
                }
            } catch {
                problem = "\(error)"
            }
            Task { @MainActor in
                guard let self else { return }
                self.running = false
                if let problem {
                    var msg = problem
                    if problem.contains("Couldn’t reach") || problem.contains("Couldn’t find") {
                        msg += " If this is the first time sending direct, allow local network access when macOS asks, then try again."
                    }
                    self.error = msg
                    self.log.append("Stopped: \(msg)")
                } else {
                    self.rememberHost(host)
                    self.onFinished?(done)
                    self.finished = Finish(message: "\(done.count == 1 ? "The plan is" : "\(done.count) plans are") in the plan list on the ASIAIR at \(host). Nothing is started: pick \(done.count == 1 ? "it" : "them") in the ASIAIR app, check, then start when you’re ready. You can close \(appName) now.")
                }
                NSApp.activate(ignoringOtherApps: true)
            }
        }
    }

    // MARK: reading plans for the planner's Import targets (read-only)

    /// Set when the planner asked for the plans on an ASIAIR (asiairplan://read).
    @Published var readRequest: ReadRequest?
    /// Shown when the plans have gone back to the planner.
    @Published var readDone: String?

    func startRead(_ req: ReadRequest) {
        guard !running else { return }
        readRequest = req
        readDone = nil
        error = nil
        log = []
        finished = nil
        plans = []
        chosen = []
        directMode = true   // reading needs the direct connection and the key
        if let h = req.host { directHost = h }
        findRelay(manual: false)
    }

    var canRead: Bool {
        !running && readRequest != nil
            && !directHost.trimmingCharacters(in: .whitespaces).isEmpty && !directKeyPath.isEmpty
    }

    func readPlans() {
        guard let req = readRequest, canRead else { return }
        let host = directHost.trimmingCharacters(in: .whitespaces)
        let keyPath = (directKeyPath as NSString).expandingTildeInPath
        let relay = directRelay
        running = true
        error = nil
        readDone = nil
        log = ["Reading the plans on \(host)\(relay.isEmpty ? "" : ", through Astro Rig Monitor at \(relay) if it answers")…"]
        Thread.detachNewThread { [weak self] in
            var problem: String?
            var result: PlanRead.Result?
            do {
                let keyPEM = try readKey(keyPath)
                result = try PlanRead.read(req, host: host, keyPEM: keyPEM, relay: relay)
            } catch {
                problem = "\(error)"
            }
            Task { @MainActor in
                guard let self else { return }
                self.running = false
                if let r = result {
                    self.rememberHost(host)
                    self.log.append("✓ \(r.plans) plan\(r.plans == 1 ? "" : "s"), \(r.targets) target\(r.targets == 1 ? "" : "s"), read \(r.route)")
                    self.readRequest = nil
                    self.readDone = r.plans == 0
                        ? "The ASIAIR at \(host) has no plans with targets. The planner has been told."
                        : "\(r.plans == 1 ? "The plan is" : "\(r.plans) plans are") back in the Astro Target Planner: tick the ones to import there. Nothing on the ASIAIR was changed. You can close \(appName) now."
                    NSWorkspace.shared.open(r.url)
                } else if let problem {
                    var msg = problem
                    if problem.contains("Couldn’t reach") || problem.contains("Couldn't reach") {
                        msg += " If this is the first time, allow local network access when macOS asks, then try again."
                    }
                    self.error = msg
                    self.log.append("Stopped: \(msg)")
                    NSApp.activate(ignoringOtherApps: true)
                }
            }
        }
    }

    func stop() {
        sender?.stopRequested = true
        log.append("Stopping after the current step…")
    }
}

/// The RSA key file's text, with a plain message when it can't be read.
func readKey(_ path: String) throws -> String {
    guard let text = try? String(contentsOfFile: path, encoding: .utf8) else {
        throw AXError("Couldn’t read your key file (\((path as NSString).abbreviatingWithTildeInPath)). It may have moved: choose it again in Settings.")
    }
    return text
}

/// This app's name, for messages ("Astro Plan Sender" or "Astro Target Planner").
let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "This app"

extension Color {
    /// The planner's own colour in the tools' shared design (teal #3bb3a1).
    static let plannerTeal = Color(red: 59 / 255, green: 179 / 255, blue: 161 / 255)
}

// MARK: - The window (suite design 2: one job per screen, one main button,
// the setup done once in a first-time check and kept behind Settings)

extension Color {
    /// Text on the planner's teal.
    static let onTeal = Color(red: 4 / 255, green: 32 / 255, blue: 27 / 255)
    /// A borderless card on the window.
    static let card = Color.primary.opacity(0.06)
}

/// The one main button: filled with the planner's teal.
struct MainButton: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 15, weight: .semibold))
            .frame(maxWidth: .infinity, minHeight: 44)
            .foregroundStyle(Color.onTeal)
            .background(RoundedRectangle(cornerRadius: 12).fill(Color.plannerTeal.opacity(configuration.isPressed ? 0.8 : 1)))
            .opacity(enabled ? 1 : 0.42)
            .contentShape(Rectangle())
    }
}

/// A normal button: a card with an outline.
struct PlainCardButton: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 15, weight: .semibold))
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(RoundedRectangle(cornerRadius: 12).fill(Color.card.opacity(configuration.isPressed ? 2 : 1)))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.primary.opacity(0.12)))
            .opacity(enabled ? 1 : 0.42)
            .contentShape(Rectangle())
    }
}

/// A quiet button: just text.
struct QuietButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 14, weight: .medium))
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, minHeight: 32)
            .opacity(configuration.isPressed ? 0.6 : 1)
            .contentShape(Rectangle())
    }
}

/// Rows grouped on one borderless card, with hairlines between them.
struct Rows<Content: View>: View {
    @ViewBuilder let content: () -> Content
    var body: some View {
        VStack(alignment: .leading, spacing: 0) { content() }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 14).fill(Color.card))
    }
}

struct RowDivider: View {
    var body: some View { Divider().padding(.leading, 14) }
}

/// A sentence-case caption above a group of rows.
struct Caption: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text).font(.system(size: 13, weight: .semibold)).foregroundStyle(.secondary)
            .padding(.horizontal, 4).padding(.top, 14).padding(.bottom, 2)
    }
}

/// The headline and one sentence that say where things stand.
struct Status: View {
    let title: String
    var text: String? = nil
    var tint: Color = .primary
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.system(size: 24, weight: .bold)).foregroundStyle(tint)
                .fixedSize(horizontal: false, vertical: true)
            if let text {
                Text(text).font(.system(size: 14)).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 4)
    }
}

/// The tool's icon and name in its colour, with an optional button on the right.
struct Header<Trailing: View>: View {
    let title: String
    @ViewBuilder let trailing: () -> Trailing
    var body: some View {
        HStack(spacing: 9) {
            PlannerIcon().frame(width: 20, height: 20)
            Text(title).font(.system(size: 15, weight: .bold))
            Spacer()
            trailing()
        }
        .foregroundStyle(Color.plannerTeal)
        .frame(height: 32)
    }
}

/// The Target Planner's two overlapping frames.
struct PlannerIcon: View {
    var body: some View {
        Canvas { ctx, size in
            let s = size.width / 32
            func frame(_ x: CGFloat, _ y: CGFloat) -> Path {
                Path(roundedRect: CGRect(x: x * s, y: y * s, width: 14 * s, height: 11 * s), cornerRadius: 1.5 * s)
            }
            ctx.stroke(frame(4, 6), with: .color(.plannerTeal), lineWidth: 2.6 * s)
            ctx.stroke(frame(14, 15), with: .color(.plannerTeal), lineWidth: 2.6 * s)
        }
    }
}

struct Dot: View {
    var color: Color = .green
    var body: some View { Circle().fill(color).frame(width: 9, height: 9) }
}

let guideURL = URL(string: "https://astroimagingtools.com/astro-target-planner/send/#direct")!

struct ContentView: View {
    @EnvironmentObject var model: Model
    @State private var dropping = false
    @State private var showSettings = false
    @State private var setupAgain = false
    /// Kept for the old planner app's sheet: adds Done. Unused by the Sender itself.
    var onClose: (() -> Void)? = nil

    var body: some View {
        Group {
            if model.needsSetup || setupAgain {
                SetupView(onDone: { setupAgain = false })
            } else if let req = model.readRequest {
                ReadView(req: req, showSettings: $showSettings)
            } else if model.readDone != nil {
                ReadDoneView()
            } else if model.running || model.finished != nil || (model.error != nil && model.sendTotal + model.log.count > 0) {
                ProgressScreen()
            } else if model.plans.isEmpty {
                EmptyScreen(showSettings: $showSettings)
            } else {
                SendScreen(showSettings: $showSettings)
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(Color.plannerTeal, lineWidth: dropping ? 2 : 0).padding(6))
        .onDrop(of: [.fileURL], isTargeted: $dropping) { items in
            guard let item = items.first, !model.running else { return false }
            _ = item.loadObject(ofClass: URL.self) { url, _ in
                if let url { Task { @MainActor in model.load(url) } }
            }
            return true
        }
        .sheet(isPresented: $showSettings) {
            SettingsView(onSetupAgain: { showSettings = false; setupAgain = true })
                .environmentObject(model)
        }
    }
}

// MARK: first-time check

struct SetupView: View {
    @EnvironmentObject var model: Model
    var onDone: () -> Void
    @State private var step = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Header(title: "Set up") { EmptyView() }
            HStack(spacing: 6) {
                ForEach(0..<3) { i in
                    Capsule().fill(i <= step ? Color.plannerTeal : Color.card).frame(height: 4)
                }
            }
            .padding(.bottom, 8)
            switch step {
            case 0: address
            case 1: key
            default: monitor
            }
        }
    }

    func finish() {
        model.directMode = true
        model.rememberHost(model.directHost)
        model.setupDone = true
        onDone()
    }

    var address: some View {
        VStack(alignment: .leading, spacing: 10) {
            Status(title: "Which ASIAIR?",
                   text: "Its address on your home network, shown in the ASIAIR app under Settings. The planner fills this in when a rig has one.")
            Rows {
                HStack {
                    Text("ASIAIR address").font(.system(size: 14, weight: .semibold))
                    Spacer()
                    TextField("192.168.1.10 or air.local", text: $model.directHost)
                        .textFieldStyle(.roundedBorder).frame(width: 200)
                        .onSubmit { if !model.directHost.isEmpty { step = 1 } }
                }
                .padding(.horizontal, 14).padding(.vertical, 12)
            }
            Text("More than one rig? Add the others later in Settings.").font(.caption).foregroundStyle(.secondary).padding(.horizontal, 4)
            Spacer()
            Button("Next") { step = 1 }.buttonStyle(MainButton())
                .keyboardShortcut(.defaultAction)
                .disabled(model.directHost.trimmingCharacters(in: .whitespaces).isEmpty)
            Button("Use the ASIAIR app for Mac instead") {
                model.directMode = false; model.setupDone = true; onDone()
            }
            .buttonStyle(QuietButton())
        }
    }

    var key: some View {
        VStack(alignment: .leading, spacing: 10) {
            Status(title: "Your ASIAIR key")
            (Text("The Sender writes plans straight to the ASIAIR with a key you take once from your own copy of the ASIAIR app. About five minutes, ")
             + Text("[step by step](\(guideURL.absoluteString))") + Text("."))
                .font(.system(size: 14)).foregroundStyle(.secondary).tint(.plannerTeal)
                .fixedSize(horizontal: false, vertical: true)
            Rows {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Key file").font(.system(size: 14, weight: .semibold))
                        Text(model.directKeyPath.isEmpty ? "Often a hidden file like ~/.asiair-key.pem" : (model.directKeyPath as NSString).abbreviatingWithTildeInPath)
                            .font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                    }
                    Spacer()
                    Button(model.directKeyPath.isEmpty ? "Choose…" : "Change…") { model.chooseKey() }
                }
                .padding(.horizontal, 14).padding(.vertical, 12)
            }
            Text("Unofficial: this uses an interface ZWO doesn’t publish, and a firmware update can break it. Plans are written but never started; the mount and camera are never touched.")
                .font(.caption).foregroundStyle(.secondary).padding(.horizontal, 4)
                .fixedSize(horizontal: false, vertical: true)
            Spacer()
            HStack(spacing: 10) {
                Button("Back") { step = 0 }.buttonStyle(PlainCardButton())
                Button("Next") { step = 2 }.buttonStyle(MainButton())
                    .keyboardShortcut(.defaultAction)
                    .disabled(model.directKeyPath.isEmpty)
            }
        }
    }

    var monitor: some View {
        VStack(alignment: .leading, spacing: 10) {
            Status(title: "Use Astro Rig Monitor?",
                   text: "An ASIAIR lets in only two devices, so with the ASIAIR app and the monitor connected, another computer is turned away. Sending through the monitor gets round that.")
            if model.findingRelay {
                Rows {
                    HStack(spacing: 10) {
                        ProgressView().controlSize(.small)
                        Text("Looking for Astro Rig Monitor on your home network…").font(.system(size: 14))
                    }
                    .padding(.horizontal, 14).padding(.vertical, 14)
                }
            } else if !model.directRelay.isEmpty {
                HStack(alignment: .top, spacing: 10) {
                    Dot().padding(.top, 5)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(model.relaySearched ? "Found the monitor’s relay for this ASIAIR" : "Through the monitor’s relay").font(.system(size: 14, weight: .semibold))
                        Text("\(model.directRelay). Plans go through it first, and straight to the ASIAIR if it doesn’t answer.")
                            .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                }
                .padding(14)
                .background(RoundedRectangle(cornerRadius: 14).fill(Color.green.opacity(0.12)))
            } else {
                Rows {
                    HStack(alignment: .top, spacing: 10) {
                        Dot(color: .orange).padding(.top, 5)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("No relay found for this ASIAIR").font(.system(size: 14, weight: .semibold))
                            Text("Turn it on in the monitor’s setup page: the rig’s More → Let other tools reach this ASIAIR through this computer.")
                                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 12)
                    RowDivider()
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Or type it").font(.system(size: 14, weight: .semibold))
                            Text("The monitor’s computer and the rig’s relay port (14700 for the first rig)")
                                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer()
                        TextField("computer:14700", text: Binding(get: { model.directRelay }, set: { model.directRelay = $0 }))
                            .textFieldStyle(.roundedBorder).frame(width: 150)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 12)
                }
            }
            Spacer()
            HStack(spacing: 10) {
                if model.directRelay.isEmpty && !model.findingRelay {
                    Button("Look again") { model.findRelay(manual: true) }.buttonStyle(PlainCardButton())
                } else {
                    Button("Back") { step = 1 }.buttonStyle(PlainCardButton())
                }
                Button("Done") { finish() }.buttonStyle(MainButton())
                    .keyboardShortcut(.defaultAction)
                    .disabled(model.findingRelay)
            }
            Button(model.directRelay.isEmpty ? "I don’t use the monitor" : "Skip: send straight to the ASIAIR") {
                model.directRelay = ""
                finish()
            }
            .buttonStyle(QuietButton())
        }
        .onAppear { if model.directRelay.isEmpty { model.findRelay(manual: true) } }
    }
}

// MARK: send

/// Where the plans go: the rig, its address and route. A menu picks another ASIAIR.
struct SendToRow: View {
    @EnvironmentObject var model: Model
    @Binding var showSettings: Bool

    var body: some View {
        Rows {
            if model.directMode {
                row
            } else {
                HStack(spacing: 12) {
                    Dot(color: model.trusted && model.asiairRunning ? .green : .orange)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("The ASIAIR app for Mac").font(.system(size: 14, weight: .semibold))
                        Text(!model.trusted ? "Needs permission to work the ASIAIR app"
                             : !model.asiairRunning ? "Open the ASIAIR app and connect it to your ASIAIR"
                             : "Typed in for you: leave the mouse and keyboard alone while it works")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    if !model.trusted { Button("Allow…") { model.askForPermission() } }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
            }
        }
    }

    var hosts: [String] {
        var list = model.directHostRecents
        let h = model.directHost.trimmingCharacters(in: .whitespaces)
        if !h.isEmpty && !list.contains(where: { $0.caseInsensitiveCompare(h) == .orderedSame }) { list.insert(h, at: 0) }
        return list
    }

    var row: some View {
        let host = model.directHost.trimmingCharacters(in: .whitespaces)
        let ready = !host.isEmpty && !model.directKeyPath.isEmpty
        return HStack(spacing: 12) {
            Dot(color: ready ? .green : .orange)
            VStack(alignment: .leading, spacing: 2) {
                Text(host.isEmpty ? "No ASIAIR yet" : model.rigName(host)).font(.system(size: 14, weight: .semibold)).foregroundStyle(.primary)
                Text(host.isEmpty ? "Choose one in Settings"
                     : model.directKeyPath.isEmpty ? "No key file: choose it in Settings"
                     : [model.rigName(host) == host ? nil : host,
                        model.directRelay.isEmpty ? "straight to the ASIAIR" : "through Astro Rig Monitor"].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Menu("Change") {
                ForEach(hosts, id: \.self) { h in
                    Button("\(model.rigName(h))\(model.rigName(h) == h ? "" : " · \(h)")") {
                        model.directHost = h
                        model.findRelay(manual: false)
                    }
                }
                Divider()
                Button("Add or change in Settings…") { showSettings = true }
            }
            .menuStyle(.borderlessButton).fixedSize()
            .foregroundStyle(Color.plannerTeal)
            .disabled(model.running)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .contentShape(Rectangle())
    }
}

struct SendScreen: View {
    @EnvironmentObject var model: Model
    @Binding var showSettings: Bool
    @State private var confirmSend = false

    var chosenCount: Int { model.plans.filter { model.chosen.contains($0.name) }.count }
    var target: String { model.directMode ? model.rigName(model.directHost) : "the ASIAIR app" }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Header(title: "Astro Plan Sender") {
                Button { showSettings = true } label: { Image(systemName: "gearshape").font(.system(size: 16)) }
                    .buttonStyle(.borderless).foregroundStyle(.secondary).help("Settings")
            }
            Status(title: model.disabledReason == nil ? "Ready to send" : "Not ready yet",
                   text: model.disabledReason ?? "\(model.sourceName ?? model.fileURL?.lastPathComponent ?? "From the planner"). Each plan becomes its own ASIAIR plan; nothing is started.")
            Caption("Send to")
            SendToRow(showSettings: $showSettings)
            Caption("Plans")
            ScrollView {
                Rows {
                    ForEach(Array(model.plans.enumerated()), id: \.element.name) { i, p in
                        if i > 0 { RowDivider() }
                        Toggle(isOn: Binding(
                            get: { model.chosen.contains(p.name) },
                            set: { on in if on { model.chosen.insert(p.name) } else { model.chosen.remove(p.name) } }
                        )) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(p.name).font(.system(size: 14, weight: .semibold))
                                Text(([headline(p)] + p.exposures.map(\.summary)).joined(separator: " · "))
                                    .font(.caption).foregroundStyle(.secondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .toggleStyle(.checkbox)
                        .padding(.horizontal, 14).padding(.vertical, 10)
                    }
                }
            }
            .frame(maxHeight: 260)
            .fixedSize(horizontal: false, vertical: true)
            if !filters.isEmpty {
                Text(model.directMode
                     ? "Filters (\(filters.joined(separator: ", "))) are matched to your wheel by name (Ha to H, OIII to O). If one doesn’t match, the send stops and says which."
                     : "Filters (\(filters.joined(separator: ", "))) are picked on your wheel by name. Any that don’t match a slot are listed at the end.")
                    .font(.caption).foregroundStyle(.secondary).padding(.horizontal, 4).padding(.top, 4)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 12)
            Button {
                if model.directMode { model.send() } else { confirmSend = true }
            } label: {
                Label(chosenCount == 0 ? "Send" : "Send \(chosenCount) plan\(chosenCount == 1 ? "" : "s") to \(target)", systemImage: "paperplane.fill")
            }
            .buttonStyle(MainButton())
            .keyboardShortcut(.defaultAction)
            .disabled(!model.canSend)
            Button("Open a plan file…") { model.chooseFile() }.buttonStyle(QuietButton())
        }
        .alert("Start sending to the ASIAIR app?", isPresented: $confirmSend) {
            Button("Start sending") { model.send() }
            Button("Cancel", role: .cancel) { }
        } message: {
            Text("\(appName) will bring the ASIAIR app to the front and move the mouse and keyboard for it. Don’t touch the mouse or keyboard until it says it’s done: about a minute per plan.")
        }
    }

    var filters: [String] {
        var out: [String] = []
        for p in model.plans where model.chosen.contains(p.name) { for f in p.filters where !out.contains(f) { out.append(f) } }
        return out
    }

    func headline(_ p: Plan) -> String {
        let first = p.summary.components(separatedBy: "\n").first ?? ""
        return first.replacingOccurrences(of: "\(p.name): ", with: "").replacingOccurrences(of: ", ", with: " · ")
    }
}

// MARK: sending, sent, or stopped

/// The send's log, folded away until asked for.
struct LogView: View {
    @EnvironmentObject var model: Model
    @State private var open = false
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button(open ? "Hide details" : "Show details") { open.toggle() }
                .buttonStyle(.plain).foregroundStyle(Color.plannerTeal).font(.caption.weight(.semibold))
            if open {
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 2) {
                            ForEach(Array(model.log.enumerated()), id: \.offset) { i, line in
                                Text(line).font(.system(.caption, design: .monospaced)).id(i)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .textSelection(.enabled)
                            }
                        }
                        .padding(10)
                    }
                    .background(RoundedRectangle(cornerRadius: 12).fill(Color.card))
                    .onChange(of: model.log.count) { n in proxy.scrollTo(n - 1) }
                }
                .frame(height: 150)
            }
        }
        .padding(.horizontal, 4)
    }
}

struct ProgressScreen: View {
    @EnvironmentObject var model: Model

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Header(title: "Astro Plan Sender") { EmptyView() }
            if model.running {
                Status(title: "Sending to \(model.sentTo)…",
                       text: model.directMode ? "A few seconds a plan." : "About a minute a plan. Leave the mouse and keyboard alone until it says it’s done.")
            } else if let f = model.finished {
                Status(title: "Sent to \(model.sentTo)", text: f.message, tint: .green)
            } else if let e = model.error {
                Status(title: "Couldn’t send", text: e, tint: .red)
            }
            Caption(model.running ? "Progress" : "What happened")
            Rows {
                VStack(alignment: .leading, spacing: 8) {
                    Text(progressLine).font(.system(size: 14, weight: .semibold))
                    if model.running && model.sendTotal == 0 {
                        ProgressView().progressViewStyle(.linear).tint(.plannerTeal)
                    } else {
                        ProgressView(value: Double(model.sendDone), total: Double(max(model.sendTotal, 1)))
                            .progressViewStyle(.linear).tint(model.error != nil && !model.running ? .red : .plannerTeal)
                    }
                }
                .padding(14)
            }
            LogView().padding(.top, 6)
            Spacer(minLength: 12)
            if model.running {
                if !model.directMode {
                    Button("Stop") { model.stop() }.buttonStyle(PlainCardButton())
                }
            } else if model.finished != nil {
                Button("Done") { NSApp.keyWindow?.close() }.buttonStyle(MainButton()).keyboardShortcut(.defaultAction)
                Button("Send more") { model.finished = nil; model.log = [] }.buttonStyle(QuietButton())
            } else {
                Button("Try again") { model.error = nil; model.send() }.buttonStyle(MainButton()).keyboardShortcut(.defaultAction)
                Button("Back") { model.error = nil; model.log = [] }.buttonStyle(QuietButton())
            }
        }
    }

    var progressLine: String {
        if model.sendTotal == 0 { return model.running ? "Working in the ASIAIR app" : (model.finished != nil ? "Done" : "Stopped") }
        if model.running { return "Writing plan \(min(model.sendDone + 1, model.sendTotal)) of \(model.sendTotal)" }
        return "\(model.sendDone) of \(model.sendTotal) plan\(model.sendTotal == 1 ? "" : "s") written"
    }
}

// MARK: nothing loaded

struct EmptyScreen: View {
    @EnvironmentObject var model: Model
    @Binding var showSettings: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Header(title: "Astro Plan Sender") {
                Button { showSettings = true } label: { Image(systemName: "gearshape").font(.system(size: 16)) }
                    .buttonStyle(.borderless).foregroundStyle(.secondary).help("Settings")
            }
            Status(title: "Nothing to send yet",
                   text: "In the Astro Target Planner, tick your targets and press Send to your rig. They open here.")
            if let e = model.error {
                Text(e).font(.caption).foregroundStyle(.red).padding(.horizontal, 4).fixedSize(horizontal: false, vertical: true)
            }
            Caption("Or")
            VStack(spacing: 4) {
                Image(systemName: "doc.badge.plus").font(.system(size: 24)).foregroundStyle(.secondary)
                Text("Drop a plan file here").font(.system(size: 14, weight: .semibold))
                Text("a .asiairplan saved from the planner").font(.caption).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity).padding(.vertical, 22)
            .background(RoundedRectangle(cornerRadius: 14).strokeBorder(Color.primary.opacity(0.18), style: StrokeStyle(lineWidth: 1.5, dash: [5])))
            Spacer(minLength: 12)
            Button("Open a plan file…") { model.chooseFile() }.buttonStyle(PlainCardButton())
        }
    }
}

// MARK: reading plans for the planner

struct ReadView: View {
    @EnvironmentObject var model: Model
    let req: ReadRequest
    @Binding var showSettings: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Header(title: "Astro Plan Sender") {
                Button { showSettings = true } label: { Image(systemName: "gearshape").font(.system(size: 16)) }
                    .buttonStyle(.borderless).foregroundStyle(.secondary).help("Settings")
            }
            Status(title: model.running ? "Reading the plans…" : "Read plans for the planner",
                   text: "The Astro Target Planner asked for the plans on \(req.rigName.isEmpty ? "your ASIAIR" : req.rigName). They go back to the planner, where you tick the ones to import. Nothing on the ASIAIR is changed.")
            Caption("Read from")
            SendToRow(showSettings: $showSettings)
            if let e = model.error {
                Text(e).font(.caption).foregroundStyle(.red).padding(.horizontal, 4).padding(.top, 6).fixedSize(horizontal: false, vertical: true)
            }
            if !model.log.isEmpty { LogView().padding(.top, 6) }
            Spacer(minLength: 12)
            Button { model.readPlans() } label: {
                HStack { if model.running { ProgressView().controlSize(.small) }; Text("Read plans") }
            }
            .buttonStyle(MainButton()).keyboardShortcut(.defaultAction).disabled(!model.canRead)
            Button("Cancel") { model.readRequest = nil; model.log = []; model.error = nil }
                .buttonStyle(QuietButton()).disabled(model.running)
        }
    }
}

struct ReadDoneView: View {
    @EnvironmentObject var model: Model
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Header(title: "Astro Plan Sender") { EmptyView() }
            Status(title: "Read", text: model.readDone, tint: .green)
            LogView().padding(.top, 6)
            Spacer(minLength: 12)
            Button("Done") { NSApp.keyWindow?.close() }.buttonStyle(MainButton()).keyboardShortcut(.defaultAction)
            Button("Back") { model.readDone = nil; model.log = [] }.buttonStyle(QuietButton())
        }
    }
}

// MARK: settings

struct SettingsView: View {
    @EnvironmentObject var model: Model
    @Environment(\.dismiss) private var dismiss
    var onSetupAgain: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Settings").font(.system(size: 17, weight: .bold))
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.defaultAction)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    Caption("How to send")
                    Picker("", selection: $model.directMode) {
                        Text("Direct (recommended)").tag(true)
                        Text("Through the ASIAIR app").tag(false)
                    }
                    .pickerStyle(.segmented).labelsHidden()
                    Text(model.directMode
                         ? "Writes the plans straight to the ASIAIR in seconds, filters and per-line gain included."
                         : "Types the plans into the ASIAIR app for Mac. Needs Accessibility permission; slower, and filters are picked by name.")
                        .font(.caption).foregroundStyle(.secondary).padding(.horizontal, 4)
                        .fixedSize(horizontal: false, vertical: true)

                    if model.directMode { direct } else { viaApp }

                    Button("Run the first-time check again") { onSetupAgain() }
                        .buttonStyle(QuietButton()).padding(.top, 10)
                }
            }
        }
        .padding(20)
        .frame(width: 460, height: 620)
    }

    @ViewBuilder var direct: some View {
        Caption("This ASIAIR")
        Rows {
            HStack {
                Text("Address").font(.system(size: 14, weight: .semibold))
                Spacer()
                TextField("192.168.1.10 or air.local", text: $model.directHost).textFieldStyle(.roundedBorder).frame(width: 190)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            RowDivider()
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Through Astro Rig Monitor").font(.system(size: 14, weight: .semibold))
                    Text(model.relayNote.isEmpty ? "Optional: tried first, then the ASIAIR directly" : model.relayNote)
                        .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                TextField("computer:14700", text: Binding(get: { model.directRelay }, set: { model.directRelay = $0; model.relayNote = "" }))
                    .textFieldStyle(.roundedBorder).frame(width: 130)
                Button("Find") { model.findRelay(manual: true) }
                    .disabled(model.findingRelay || model.directHost.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
        }
        let others = model.directHostRecents.filter { $0.caseInsensitiveCompare(model.directHost.trimmingCharacters(in: .whitespaces)) != .orderedSame }
        if !others.isEmpty {
            Caption("Other ASIAIRs")
            Rows {
                ForEach(Array(others.enumerated()), id: \.element) { i, h in
                    if i > 0 { RowDivider() }
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(model.rigName(h)).font(.system(size: 14, weight: .semibold))
                            Text([model.rigName(h) == h ? nil : h, model.relay(for: h).isEmpty ? nil : "relay \(model.relay(for: h))"].compactMap { $0 }.joined(separator: " · "))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button("Use") { model.directHost = h }
                        Button { model.forgetHost(h) } label: { Image(systemName: "trash") }
                            .buttonStyle(.borderless).foregroundStyle(.secondary).help("Forget this ASIAIR")
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                }
            }
        }
        Caption("Key")
        Rows {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Key file").font(.system(size: 14, weight: .semibold))
                    Text(model.directKeyPath.isEmpty ? "None chosen" : (model.directKeyPath as NSString).abbreviatingWithTildeInPath)
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                }
                Spacer()
                Button(model.directKeyPath.isEmpty ? "Choose…" : "Change…") { model.chooseKey() }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
        }
        (Text("How to get the key: ") + Text("[step by step](\(guideURL.absoluteString))") + Text(". Unofficial; plans are written, never started."))
            .font(.caption).foregroundStyle(.secondary).tint(.plannerTeal).padding(.horizontal, 4)
    }

    @ViewBuilder var viaApp: some View {
        Caption("The ASIAIR app")
        Rows {
            HStack(spacing: 12) {
                Dot(color: model.trusted ? .green : .orange)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Accessibility permission").font(.system(size: 14, weight: .semibold))
                    Text(model.trusted ? "Allowed" : "Privacy & Security → Accessibility. If it’s listed and on, remove it with − and add it again with +.")
                        .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                if !model.trusted { Button("Open Settings") { model.askForPermission() } }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            RowDivider()
            HStack(spacing: 12) {
                Dot(color: model.asiairRunning ? .green : .orange)
                Text(model.asiairRunning ? "The ASIAIR app is open" : "Open the ASIAIR app and connect it to your ASIAIR")
                    .font(.system(size: 14))
                Spacer()
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
        }
    }
}
