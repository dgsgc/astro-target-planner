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

    /// Look for Astro Rig Monitor's relay for this ASIAIR (Bonjour + its /api/relay). Without `manual`,
    /// only fills an empty box.
    func findRelay(manual: Bool) {
        let host = directHost.trimmingCharacters(in: .whitespaces)
        guard !host.isEmpty, !findingRelay, manual || directRelay.isEmpty else { return }
        findingRelay = true
        relayNote = "Looking for Astro Rig Monitor…"
        Thread.detachNewThread { [weak self] in
            let found = RelayFinder.find(asiair: host)
            Task { @MainActor in
                guard let self else { return }
                self.findingRelay = false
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
        log = ["Direct send to \(host)\(relay.isEmpty ? " over port 4700" : ", through Astro Rig Monitor at \(relay) if it answers") (\(todo.count) plan\(todo.count == 1 ? "" : "s"))…"]
        Thread.detachNewThread { [weak self] in
            var problem: String?
            var done: [String] = []
            do {
                let keyPEM = try String(contentsOfFile: keyPath, encoding: .utf8)
                for plan in todo {
                    let r = try DirectSend.send(plan, host: host, keyPEM: keyPEM, allowAnyName: true, relay: relay)
                    let line = "✓ \(r.name): plan \(r.planId), \(r.targets) target\(r.targets == 1 ? "" : "s"), created (not started), \(r.route)"
                    Task { @MainActor in self?.log.append(line) }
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
                let keyPEM = try String(contentsOfFile: keyPath, encoding: .utf8)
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

/// This app's name, for messages ("Astro Plan Sender" or "Astro Target Planner").
let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "This app"

extension Color {
    /// The planner's own colour in the tools' shared design (teal #3bb3a1).
    static let plannerTeal = Color(red: 59 / 255, green: 179 / 255, blue: 161 / 255)
}

struct ContentView: View {
    @EnvironmentObject var model: Model
    @State private var dropping = false
    @State private var confirmSend = false
    private let howToURL = URL(string: "https://astroimagingtools.com/astro-target-planner/send/#direct")!
    /// Set when shown as a sheet in the planner app: adds a heading and Done,
    /// and the plans come from the planner rather than a file.
    var onClose: (() -> Void)? = nil

    /// Filters asked for by the ticked plans.
    var chosenFilters: [String] {
        var out: [String] = []
        for p in model.plans where model.chosen.contains(p.name) { for f in p.filters where !out.contains(f) { out.append(f) } }
        return out
    }

    /// "4 targets · 3h 20m": the first line of the plan's summary, without its name.
    func planHeadline(_ p: Plan) -> String {
        let first = p.summary.components(separatedBy: "\n").first ?? ""
        return first.replacingOccurrences(of: "\(p.name): ", with: "").replacingOccurrences(of: ", ", with: " · ")
    }

    var body: some View {
        ScrollView {
        VStack(alignment: .leading, spacing: 14) {
            if let onClose {
                HStack {
                    Text("Send to ASIAIR").font(.title2.bold())
                    Spacer()
                    Button("Done") { onClose() }
                        .keyboardShortcut(.cancelAction)
                        .disabled(model.running)
                }
            }
            if let req = model.readRequest { readArea(req) }
            if let done = model.readDone {
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: "checkmark.circle.fill").font(.title3).foregroundStyle(.green)
                    (Text("Read. ").bold() + Text(done)).font(.callout).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }
                .padding(12)
                .background(RoundedRectangle(cornerRadius: 8).fill(Color.green.opacity(0.14)))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.green.opacity(0.5)))
            }
            if model.readRequest == nil {
            Text(model.directMode
                 ? "Writes plans from the Astro Target Planner straight to your ASIAIR, exposures and filters included. Each plan becomes its own ASIAIR plan; nothing is started."
                 : "Enters plans from the Astro Target Planner through the ASIAIR app for Mac, exposures included. Each plan becomes its own ASIAIR plan; nothing is started.")
                .font(.callout).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            }

            directArea

            if model.readRequest == nil && !model.directMode {
                if !model.trusted {
                    Banner(symbol: "lock.shield", tint: .orange,
                           text: "\(appName) needs permission to operate the ASIAIR app. Allow it under Privacy & Security → Accessibility (if it is already listed and switched on, remove it with − and add it again with +), then come back.") {
                        Button("Open Settings") { model.askForPermission() }
                    }
                }
                if !model.asiairRunning {
                    Banner(symbol: "exclamationmark.triangle", tint: .yellow,
                           text: "Open the ASIAIR app and connect it to the ASIAIR you want the plans on.") { EmptyView() }
                }
            }

            // The loaded plans come first, with the filter note right below them.
            if !model.plans.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(model.plans.enumerated()), id: \.element.name) { i, p in
                        if i > 0 { Divider() }
                        Toggle(isOn: Binding(
                            get: { model.chosen.contains(p.name) },
                            set: { on in if on { model.chosen.insert(p.name) } else { model.chosen.remove(p.name) } }
                        )) {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(p.name).font(.headline)
                                Text(planHeadline(p)).font(.caption).foregroundStyle(.secondary)
                                Text(p.exposures.isEmpty ? "No exposures" : p.exposures.map(\.summary).joined(separator: "  ·  "))
                                    .font(.caption).foregroundStyle(.secondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .padding(.vertical, 8).padding(.horizontal, 10)
                        .disabled(model.running)
                    }
                }
                .background(RoundedRectangle(cornerRadius: 8).fill(Color(nsColor: .controlBackgroundColor)))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color(nsColor: .separatorColor)))
            }

            if !chosenFilters.isEmpty {
                Banner(symbol: "camera.filters", tint: .blue,
                       text: model.directMode
                       ? "Each line’s filter (\(chosenFilters.joined(separator: ", "))) is matched to a slot on your wheel by name (Ha matches H, OIII matches O, and so on). If one doesn’t match, the send stops and names it — rename it in the planner or set it on the rig."
                       : "Each line’s filter (\(chosenFilters.joined(separator: ", "))) is picked on your filter wheel by name: Ha also matches H, OIII matches O, and so on. If one doesn’t match a slot, the Sender says so at the end; set that one in the ASIAIR app.") { EmptyView() }
            }

            // Send row: the button sits on the right; the left shows why it's off
            // (when disabled) or the don't-touch warning (Accessibility route).
            if model.readRequest == nil && model.readDone == nil {
            HStack(spacing: 10) {
                if let reason = model.disabledReason {
                    Label(reason, systemImage: "info.circle").font(.caption).foregroundStyle(.secondary)
                } else if !model.directMode && !model.running {
                    Label("Leave the mouse and keyboard alone while it works.", systemImage: "cursorarrow.rays")
                        .font(.caption.weight(.semibold)).foregroundStyle(.orange)
                }
                Spacer()
                if model.running {
                    if !model.directMode { Button("Stop", role: .cancel) { model.stop() } }
                    ProgressView().controlSize(.small)
                }
                Button {
                    if model.directMode { model.send() } else { confirmSend = true }
                } label: {
                    Label(model.directMode ? "Send direct to ASIAIR" : "Send to ASIAIR", systemImage: "paperplane.fill")
                        .frame(minWidth: 140)
                }
                .keyboardShortcut(.defaultAction)
                .disabled(!model.canSend)
            }
            }

            if let f = model.finished {
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: "checkmark.circle.fill").font(.title3).foregroundStyle(.green)
                    (Text("Sent. ").bold() + Text(f.message))
                        .font(.callout)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Button { model.finished = nil } label: { Image(systemName: "xmark") }
                        .buttonStyle(.borderless).help("Dismiss")
                }
                .padding(12)
                .background(RoundedRectangle(cornerRadius: 8).fill(Color.green.opacity(0.14)))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.green.opacity(0.5)))
                .id("sent")
            }

            if let e = model.error {
                Text(e).foregroundStyle(.red).font(.callout).fixedSize(horizontal: false, vertical: true)
            }

            if !model.log.isEmpty {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(model.log.enumerated()), id: \.offset) { i, line in
                            Text(line).font(.system(.caption, design: .monospaced)).id(i)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(maxWidth: .infinity)
                .background(Color(nsColor: .textBackgroundColor))
                .clipShape(RoundedRectangle(cornerRadius: 6))
                .overlay(RoundedRectangle(cornerRadius: 6).stroke(Color(nsColor: .separatorColor)))
                .onChange(of: model.log.count) { n in proxy.scrollTo(n - 1) }
            }
            .frame(height: min(200, CGFloat(model.log.count) * 16 + 20))
            }

            // "From the planner" / open a file: an optional step, kept at the bottom.
            if model.readRequest == nil { fileArea }
        }
        .padding(18)
        }
        .alert("Start sending to the ASIAIR app?", isPresented: $confirmSend) {
            Button("Start sending") { model.send() }
            Button("Cancel", role: .cancel) { }
        } message: {
            Text("\(appName) will bring the ASIAIR app to the front and move the mouse and keyboard for it. Don’t touch the mouse or keyboard until it says it’s done: about a minute per plan.")
        }
    }

    /// The planner's Import targets asked for the plans on an ASIAIR: read them (nothing is changed).
    func readArea(_ req: ReadRequest) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Read plans for the planner").font(.title3.bold())
            Text("The Astro Target Planner asked for the plans on \(req.rigName.isEmpty ? "your ASIAIR" : req.rigName). \(appName) only reads them: their targets, exposure lines and the frames already taken go back to the planner, where you tick the ones to import. Nothing on the ASIAIR is changed. It needs the direct-send settings below (the ASIAIR’s address and your key).")
                .font(.callout).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                if model.directKeyPath.isEmpty {
                    Label("Choose your RSA key file below.", systemImage: "info.circle").font(.caption).foregroundStyle(.secondary)
                } else if model.directHost.trimmingCharacters(in: .whitespaces).isEmpty {
                    Label("Enter your ASIAIR’s address below.", systemImage: "info.circle").font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if model.running { ProgressView().controlSize(.small) }
                Button("Cancel") { model.readRequest = nil; model.log = [] }.disabled(model.running)
                Button { model.readPlans() } label: {
                    Label("Read plans", systemImage: "square.and.arrow.down").frame(minWidth: 110)
                }
                .keyboardShortcut(.defaultAction)
                .disabled(!model.canRead)
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 8).fill(Color.plannerTeal.opacity(0.12)))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.plannerTeal.opacity(0.5)))
    }

    var fileArea: some View {
        HStack(spacing: 12) {
            Image(systemName: "doc.badge.plus").font(.title2).foregroundStyle(.secondary)
            VStack(alignment: .leading, spacing: 2) {
                Text(model.sourceName ?? model.fileURL?.lastPathComponent ?? "Drop a send file here")
                    .font(.headline)
                Text(model.sourceName != nil || model.fileURL != nil || !model.plans.isEmpty
                     ? "Check the plans below, then press Send to ASIAIR."
                     : "In the planner, press Send to ASIAIR and the plans open here. Or drop a file from its Save as a file.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            if onClose == nil {
                Button("Open…") { model.chooseFile() }.disabled(model.running)
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 8).strokeBorder(dropping ? Color.accentColor : Color(nsColor: .separatorColor),
                                                                    style: StrokeStyle(lineWidth: 1.5, dash: [5])))
        .onDrop(of: [.fileURL], isTargeted: $dropping) { items in
            guard let item = items.first else { return false }
            _ = item.loadObject(ofClass: URL.self) { url, _ in
                if let url { Task { @MainActor in model.load(url) } }
            }
            return true
        }
    }

    /// What Direct send is, shown while it's off. Built as a plain String first:
    /// with a Markdown link and two inserted values, SwiftUI's own interpolation
    /// swapped them.
    private var directOffHint: String {
        "Recommended: writes the plans straight to the ASIAIR in a few seconds, without the ASIAIR app. Needs a one-time key setup: see the [step-by-step guide](" + howToURL.absoluteString + "). Unticked, " + appName + " works the ASIAIR app for Mac instead."
    }

    /// Direct send: send over the ASIAIR's own port 4700 with the
    /// user's own RSA key, instead of driving the ASIAIR app.
    var directArea: some View {
        VStack(alignment: .leading, spacing: 8) {
            Toggle(isOn: Binding(get: { model.directMode }, set: { model.directMode = $0 })) {
                Text("Direct send").font(.subheadline.weight(.medium))
            }
            .disabled(model.running || model.readRequest != nil)

            if !model.directMode {
                Text(LocalizedStringKey(directOffHint))
                    .font(.caption).foregroundStyle(.secondary)
                    .tint(.plannerTeal)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if model.directMode {
                Text("Writes the plans straight to the ASIAIR over its own connection, without the ASIAIR app, filters and per-line gain included. It needs the ASIAIR’s RSA key, which you extract once from your own copy of the ASIAIR app. See the [step-by-step guide](\(howToURL.absoluteString)); use at your own risk.")
                    .font(.caption).foregroundStyle(.secondary)
                    .tint(.plannerTeal)
                    .fixedSize(horizontal: false, vertical: true)

                HStack(spacing: 8) {
                    Text("ASIAIR address").font(.caption).frame(width: 110, alignment: .trailing)
                    TextField("e.g. 192.168.1.10 or air.local", text: Binding(
                        get: { model.directHost }, set: { model.directHost = $0 }))
                        .textFieldStyle(.roundedBorder)
                        .disabled(model.running)
                    if !model.directHostRecents.isEmpty {
                        Menu {
                            ForEach(model.directHostRecents, id: \.self) { h in
                                Button(h) { model.directHost = h; model.findRelay(manual: false) }
                            }
                        } label: {
                            Image(systemName: "clock.arrow.circlepath")
                        }
                        .menuStyle(.borderlessButton).fixedSize()
                        .help("Recent ASIAIR addresses")
                        .disabled(model.running)
                    }
                }
                HStack(spacing: 8) {
                    Text("Through monitor").font(.caption).frame(width: 110, alignment: .trailing)
                    TextField("optional: computer:14700", text: Binding(
                        get: { model.directRelay }, set: { model.directRelay = $0; model.relayNote = "" }))
                        .textFieldStyle(.roundedBorder)
                        .disabled(model.running)
                    Button("Find") { model.findRelay(manual: true) }
                        .disabled(model.running || model.findingRelay || model.directHost.trimmingCharacters(in: .whitespaces).isEmpty)
                        .help("Look for Astro Rig Monitor’s relay for this ASIAIR on the home network")
                }
                if !model.relayNote.isEmpty {
                    Text(model.relayNote).font(.caption2).foregroundStyle(.secondary)
                }
                Text("Optional. An ASIAIR takes only two devices at once, so with the ASIAIR app and Astro Rig Monitor connected, send through the monitor. This fills in when the monitor is found on your home network (or press Find, or type the computer and this rig’s relay port). If it doesn’t answer, Astro Plan Sender goes straight to the ASIAIR.")
                    .font(.caption2).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    Text("RSA key file").font(.caption).frame(width: 110, alignment: .trailing)
                    Text(model.directKeyPath.isEmpty ? "No file chosen" : (model.directKeyPath as NSString).abbreviatingWithTildeInPath)
                        .font(.caption).foregroundStyle(model.directKeyPath.isEmpty ? .secondary : .primary)
                        .lineLimit(1).truncationMode(.middle)
                        .help(model.directKeyPath)
                    Spacer()
                    Button(model.directKeyPath.isEmpty ? "Choose…" : "Change…") { model.chooseKey() }.disabled(model.running)
                }
                if model.directKeyPath.isEmpty {
                    Text("Don’t have the key yet? Get it once from your own ASIAIR app (see the step-by-step guide). It’s often saved as a hidden file like ~/.asiair-key.pem: the picker shows hidden files.")
                        .font(.caption2).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Banner(symbol: "exclamationmark.shield", tint: .orange,
                       text: "Direct send uses an interface ZWO doesn’t publish, with a key from their app. It can break with a firmware update, and it’s unofficial. Nothing is ever started: the plans are created but not run, and the mount and camera are never touched.") { EmptyView() }
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 8).fill(Color(nsColor: .controlBackgroundColor)))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color(nsColor: .separatorColor)))
    }
}

struct Banner<Extra: View>: View {
    let symbol: String
    let tint: Color
    let text: String
    @ViewBuilder let extra: () -> Extra

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol).foregroundStyle(tint)
            Text(text).font(.callout).fixedSize(horizontal: false, vertical: true)
            Spacer()
            extra()
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 8).fill(tint.opacity(0.12)))
    }
}
