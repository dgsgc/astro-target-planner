// The live planner in a web view, and the bridge between the page and the app.
//
// The page talks to the app through `window.webkit.messageHandlers.plannerApp` (a different name from the
// retired Mac app's `host`, so none of that app's behaviour switches on). Each message gets a reply:
//   {op: 'info'}          → {platform: 'iphone' | 'ipad' | 'mac', version, place: 'icloud' | 'device'}
//   {op: 'read'}          → {text: the backup file or null, place}
//   {op: 'backup', text}  → {ok, place}
//   {op: 'widget', text}  → {ok}: the nights ahead, for the Tonight widget (iPhone and iPad)
//   {op: 'night', on}     → {ok}: Night view is on, so the app's own edges go black and the status bar hides
// The app calls `window.plannerAppActive()` when it comes back to the front, so the page can look for
// newer plans from the person's other devices.

import SwiftUI
import UIKit
import WebKit
import UniformTypeIdentifiers

@MainActor
final class PlannerModel: NSObject, ObservableObject {
    enum LoadState: Equatable { case loading, ready, offline(String) }

    @Published var state: LoadState = .loading
    /// Follows the page's Night view; kept, so the next launch starts dark.
    @Published var night = UserDefaults.standard.bool(forKey: "night") {
        didSet { UserDefaults.standard.set(night, forKey: "night") }
    }
    let webView: WKWebView
    private var triedCache = false
    private var downloads: [ObjectIdentifier: URL] = [:]
    /// Your images → Add a folder: picked, remembered and read here.
    let folders = PictureFolders()
    let direct = DirectSendBridge()

    static let plannerURL: URL = {
        let s = (Bundle.main.object(forInfoDictionaryKey: "PlannerURL") as? String) ?? ""
        return URL(string: s.isEmpty ? "https://astroimagingtools.com/astro-target-planner/app/" : s)!
    }()

    static var platform: String {
        if ProcessInfo.processInfo.isMacCatalystApp || ProcessInfo.processInfo.isiOSAppOnMac { return "mac" }
        return UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone"
    }

    static var version: String {
        (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? ""
    }

    override init() {
        // Before the web view exists: nothing can still be reading the last run's picked files.
        TempCleanup.removePickedFileCopies()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        // The horizon tracer shows the back camera in the page.
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        // Keeps Safari's own user agent, with the app named at the end.
        config.applicationNameForUserAgent = "AstroTargetPlanner/\(Self.version)"
        let controller = WKUserContentController()
        config.userContentController = controller
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        controller.addScriptMessageHandler(Bridge(model: self), contentWorld: .page, name: "plannerApp")
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.allowsBackForwardNavigationGestures = false
        #if DEBUG
        webView.isInspectable = true
        // Test builds load a local copy that changes all the time: start without old files.
        WKWebsiteDataStore.default().removeData(ofTypes: [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache],
                                                modifiedSince: .distantPast) { [weak self] in self?.load() }
        #else
        load()
        #endif
    }

    func load() {
        state = .loading
        triedCache = false
        // Asks the server whether the page changed, so an update shows on the next launch.
        webView.load(URLRequest(url: Self.plannerURL, cachePolicy: .reloadRevalidatingCacheData))
    }

    func becameActive() {
        guard state == .ready else { if case .offline = state { load() }; return }
        webView.evaluateJavaScript("window.plannerAppActive && window.plannerAppActive()", completionHandler: nil)
    }

    /// Hands a finished download (a backup, a plan file, a text list) to the person: a Save panel on the Mac,
    /// the share sheet (Save to Files, AirDrop, Mail…) on iPhone and iPad.
    fileprivate func share(_ url: URL) {
        #if targetEnvironment(macCatalyst)
        let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
        topController()?.present(picker, animated: true)
        #else
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let pop = sheet.popoverPresentationController {
            pop.sourceView = webView
            pop.sourceRect = CGRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 1, height: 1)
            pop.permittedArrowDirections = []
        }
        topController()?.present(sheet, animated: true)
        #endif
    }

    // MARK: File menu

    /// File → Back Up to a File: the page gives its plans as text, saved like any other download.
    func backUpToFile() {
        guard state == .ready else { return }
        webView.evaluateJavaScript("window.plannerMenu ? window.plannerMenu('backup') : ''") { [weak self] result, _ in
            guard let self, let text = result as? String, !text.isEmpty else { return }
            let day = ISO8601DateFormatter.string(from: Date(), timeZone: .current, formatOptions: [.withFullDate])
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let url = folder.appendingPathComponent("astro-target-planner-backup-\(day).json")
            do { try text.write(to: url, atomically: true, encoding: .utf8); share(url) } catch {}
        }
    }

    /// Help menu: a page in the browser.
    func openPage(_ address: String) {
        if let url = URL(string: address) { openOutside(url) }
    }

    /// Help → Take the Tour.
    func startTour() {
        guard state == .ready else { return }
        webView.evaluateJavaScript("window.plannerMenu && window.plannerMenu('tour')", completionHandler: nil)
    }

    /// File → Restore from a File: pick a backup; the page asks before replacing anything.
    func restoreFromFile() {
        guard state == .ready else { return }
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.json, .text, .data], asCopy: true)
        picker.delegate = self
        topController()?.present(picker, animated: true)
    }

    func presenter() -> UIViewController? { topController() }

    fileprivate func topController() -> UIViewController? {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        var top = scene?.keyWindow?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }

    fileprivate func openOutside(_ url: URL) {
        UIApplication.shared.open(url)
    }
}

// MARK: - Messages from the page

private final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var model: PlannerModel?
    init(model: PlannerModel) { self.model = model }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let op = body["op"] as? String else {
            replyHandler(nil, "Unknown message")
            return
        }
        Task { @MainActor in
            switch op {
            case "info":
                let place = await CloudBackup.shared.prepare()
                // menu: Back Up and Restore are in the File menu (no menu bar on iPhone, so it keeps the page's buttons).
                replyHandler(["platform": PlannerModel.platform, "version": PlannerModel.version, "place": place.rawValue,
                              "menu": PlannerModel.platform != "iphone", "folders": true,
                              // asiair: direct send to an ASIAIR is built in (version of the ops below).
                              // 2 adds asiairAngle and ninaAngle.
                              "asiair": 2,
                              // widget: the page works out the nights ahead for the Tonight widget.
                              "widget": WidgetStore.available,
                              // edge: the page runs to the bottom of the screen and keeps its buttons clear of the home indicator.
                              "edge": PlannerModel.platform == "iphone",
                              // trace: the page may use the camera and motion sensors (horizon tracer); not on the Mac.
                              "trace": PlannerModel.platform != "mac"], nil)
            case "read":
                let text = await CloudBackup.shared.read()
                let place = await CloudBackup.shared.prepare()
                replyHandler(["text": (text as Any?) ?? NSNull(), "place": place.rawValue] as [String: Any], nil)
            case "backup":
                guard let text = body["text"] as? String else { replyHandler(nil, "No text"); return }
                let place = await CloudBackup.shared.save(text)
                replyHandler(["ok": place != nil, "place": place?.rawValue ?? ""], nil)
            case "widget":
                replyHandler(["ok": await WidgetStore.save(body["text"] as? String ?? "")], nil)
            case "night":
                model?.night = body["on"] as? Bool ?? false
                replyHandler(["ok": true], nil)
            case "folderPick":
                guard let model = self.model else { replyHandler(nil, "Gone"); return }
                replyHandler(await model.folders.pick(from: model.presenter()), nil)
            case "folderOpen":
                replyHandler(self.model?.folders.reopen(body["name"] as? String ?? ""), nil)
            case "folderRead":
                replyHandler(self.model?.folders.read(body["name"] as? String ?? "", path: body["path"] as? String ?? ""), nil)
            case "folderWrite":
                replyHandler(self.model?.folders.write(body["name"] as? String ?? "", file: body["file"] as? String ?? "",
                                                       text: body["text"] as? String ?? ""), nil)
            case "asiairSetup":
                replyHandler(self.model?.direct.setup(host: body["host"] as? String ?? ""), nil)
            case "asiairKey":
                guard let model = self.model else { replyHandler(nil, "Gone"); return }
                replyHandler(await model.direct.pickKey(from: model.presenter()), nil)
            case "asiairForgetKey":
                replyHandler(self.model?.direct.forgetKey(), nil)
            case "asiairSetRelay":
                replyHandler(self.model?.direct.setRelay(host: body["host"] as? String ?? "", relay: body["relay"] as? String ?? ""), nil)
            case "asiairFindRelay":
                replyHandler(await self.model?.direct.findRelay(host: body["host"] as? String), nil)
            case "asiairCheck":
                replyHandler(await self.model?.direct.check(host: body["host"] as? String), nil)
            case "asiairSend":
                replyHandler(await self.model?.direct.send(file: body["file"] as? String ?? "", host: body["host"] as? String), nil)
            case "asiairRead":
                replyHandler(await self.model?.direct.read(host: body["host"] as? String, rig: body["rig"] as? [String: Any] ?? [:]), nil)
            case "asiairAngle":
                replyHandler(await self.model?.direct.angle(host: body["host"] as? String ?? "", name: body["name"] as? String ?? ""), nil)
            case "ninaAngle":
                replyHandler(await self.model?.direct.ninaAngle(base: body["base"] as? String ?? "", code: body["code"] as? String), nil)
            default:
                replyHandler(nil, "Unknown op \(op)")
            }
        }
    }
}

// MARK: - Loading, links and downloads

extension PlannerModel: WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload { decisionHandler(.download); return }
        guard let url = action.request.url, let scheme = url.scheme?.lowercased() else { decisionHandler(.allow); return }
        // Other apps' links (the Plan Sender's asiairplan:, mail, maps…) go to the system.
        if !["http", "https", "about", "blob", "data"].contains(scheme) {
            openOutside(url)
            decisionHandler(.cancel)
            return
        }
        // Pages elsewhere (N.I.N.A.'s Add page, the Star Tracker Controller, help pages) open in the browser,
        // as they would in a new tab. The planner's own pages stay here.
        let ours = url.host == Self.plannerURL.host
        if (scheme == "http" || scheme == "https") && (action.targetFrame == nil || (!ours && action.navigationType == .linkActivated)) {
            openOutside(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping @MainActor (URL?) -> Void) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appendingPathComponent(suggestedFilename.isEmpty ? "planner-file" : suggestedFilename)
        downloads[ObjectIdentifier(download)] = url
        completionHandler(url)
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let url = downloads.removeValue(forKey: ObjectIdentifier(download)) { share(url) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: ObjectIdentifier(download))
    }

    // window.open and target=_blank: open outside, as a new tab would.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { openOutside(url) }
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        state = .ready
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let ns = error as NSError
        if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
        // Offline: try the copy the web view kept from last time.
        if !triedCache {
            triedCache = true
            webView.load(URLRequest(url: Self.plannerURL, cachePolicy: .returnCacheDataDontLoad))
            // With no kept copy iOS may not answer at all, which left the spinner going for ever.
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(4))
                if let self, triedCache, state == .loading { showOffline() }
            }
            return
        }
        showOffline()
    }

    private func showOffline() {
        state = .offline("Check your internet connection and try again. The sky pictures need it too.")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // The horizon tracer: the camera and the motion sensors, for the planner's own page only (iOS still asks the
    // person once for the camera, with NSCameraUsageDescription).
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == Self.plannerURL.host && type == .camera ? .grant : .deny)
    }

    #if !targetEnvironment(macCatalyst)
    func webView(_ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == Self.plannerURL.host ? .grant : .deny)
    }
    #endif

    // The planner uses its own dialogs, but anything from the browser's own alert/confirm still shows.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        if let top = topController() { top.present(alert, animated: true) } else { completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        if let top = topController() { top.present(alert, animated: true) } else { completionHandler(false) }
    }
}

/// SwiftUI wrapper: the model owns the web view, so it survives SwiftUI redrawing.
struct PlannerWebView: UIViewRepresentable {
    let model: PlannerModel
    func makeUIView(context: Context) -> WKWebView { model.webView }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

extension PlannerModel: UIDocumentPickerDelegate {
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let url = urls.first, let text = try? String(contentsOf: url, encoding: .utf8) else { return }
        webView.callAsyncJavaScript("window.plannerMenu && window.plannerMenu('restore', name, text)",
                                    arguments: ["name": url.lastPathComponent, "text": text],
                                    in: nil, in: .page, completionHandler: nil)
    }
}
