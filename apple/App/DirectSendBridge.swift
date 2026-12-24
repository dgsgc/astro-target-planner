// Direct send to an ASIAIR from inside the app: the page's Send window hands over the send file and the rig's
// ASIAIR address, and the app writes the plans over the ASIAIR's own connection (port 4700) with the user's key,
// as Astro Plan Sender's Direct send does. The ASIAIR code is the Plan Sender's own (helper/Sources/Core, linked
// into ASIAIR/); the Accessibility route (driving ZWO's app) stays in the Plan Sender.
//
// Guards are the Plan Sender's: plans are created, never selected or started; a busy rig (a plan running) is
// refused; Read and Check only read. The key is kept in iCloud Keychain (synced to the person's Apple devices); it is never sent anywhere
// except as the signature the ASIAIR asks for.

import Foundation
import Security
import UIKit
import UniformTypeIdentifiers

/// Needed by the Plan Sender's PlanFile.swift (its own copy lives with the Accessibility code).
public struct AXError: Error, CustomStringConvertible {
    public let description: String
    public init(_ d: String) { description = d }
}

@MainActor
final class DirectSendBridge: NSObject, UIDocumentPickerDelegate {
    private var picking: CheckedContinuation<URL?, Never>?
    private let relaysKey = "asiairRelays"
    private let keyNameKey = "asiairKeyName"

    // MARK: - Settings the page shows

    var relays: [String: String] {
        get { (UserDefaults.standard.dictionary(forKey: relaysKey) as? [String: String]) ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: relaysKey) }
    }

    func relay(for host: String) -> String? {
        let r = relays[host.trimmingCharacters(in: .whitespaces).lowercased()] ?? ""
        return r.isEmpty ? nil : r
    }

    func setup(host: String) -> [String: Any] {
        let kept = Keychain.read()
        let name = (kept?.name).flatMap { $0.isEmpty ? nil : $0 } ?? UserDefaults.standard.string(forKey: keyNameKey) ?? ""
        return ["key": kept != nil, "keyName": name, "relay": relay(for: host) ?? ""]
    }

    func setRelay(host: String, relay: String) -> [String: Any] {
        let h = host.trimmingCharacters(in: .whitespaces).lowercased()
        guard !h.isEmpty else { return ["ok": false] }
        let r = relay.trimmingCharacters(in: .whitespaces)
        var all = relays
        if r.isEmpty { all.removeValue(forKey: h) } else { all[h] = r }
        relays = all
        return ["ok": true]
    }

    // MARK: - The key

    /// Shows a file picker for the user's ASIAIR key, checks it's an RSA private key and keeps it in the keychain.
    func pickKey(from presenter: UIViewController?) async -> [String: Any] {
        guard let presenter else { return ["error": "No window to show the file picker in."] }
        #if DEBUG
        // Tests in the simulator, whose Files picker can hang: SIMCTL_CHILD_ATP_TEST_KEY=/path/to/key.pem.
        if let test = ProcessInfo.processInfo.environment["ATP_TEST_KEY"] { return keep(URL(fileURLWithPath: test)) }
        #endif
        let url: URL? = await withCheckedContinuation { done in
            picking = done
            // asCopy: false — an ASIAIR app package is over 1 GB; we read only the key out of it, never a copy.
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: false)
            picker.delegate = self
            picker.allowsMultipleSelection = false
            presenter.present(picker, animated: true)
        }
        guard let url else { return ["cancelled": true] }
        return keep(url)
    }

    private func keep(_ url: URL) -> [String: Any] {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        // A small file: the key itself (asiair-key.pem). A big one: ZWO's ASIAIR app package (.apk/.xapk) —
        // read the key out of it without copying the whole gigabyte.
        var pem: String?
        var name = url.lastPathComponent
        if size > 0, size < 200_000, let data = try? Data(contentsOf: url), let text = String(data: data, encoding: .utf8) {
            pem = text
        } else if let fromPackage = AsiairPackage.extractKey(from: url) {
            pem = fromPackage
            name = "asiair-key.pem"
        }
        guard let pem else {
            return ["error": "That isn’t an ASIAIR key or app. Pick asiair-key.pem, or ZWO’s ASIAIR app download (a .apk file). See the how-to."]
        }
        do { _ = try PEMKey.rsaPrivateKey(fromPEM: pem) } catch {
            return ["error": "No ASIAIR key was found in \(url.lastPathComponent). See the how-to for the key file."]
        }
        guard Keychain.save(pem, name: name) else { return ["error": "The key couldn’t be kept in the keychain."] }
        UserDefaults.standard.set(name, forKey: keyNameKey)
        return ["ok": true, "keyName": name]
    }

    func forgetKey() -> [String: Any] {
        Keychain.delete()
        UserDefaults.standard.removeObject(forKey: keyNameKey)
        return ["ok": true]
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        picking?.resume(returning: urls.first)
        picking = nil
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        picking?.resume(returning: nil)
        picking = nil
    }

    // MARK: - Talking to the ASIAIR (off the main thread)

    private func needKey() throws -> String {
        guard let pem = Keychain.read()?.pem else { throw RPCError("Choose your ASIAIR key file first (Direct send setup in Send).") }
        return pem
    }

    private static func cleanHost(_ h: String?) throws -> String {
        let host = (h ?? "").trimmingCharacters(in: .whitespaces)
        guard !host.isEmpty else { throw RPCError("Give the rig its ASIAIR address first (the cog beside the rig → ASIAIR IP).") }
        return host
    }

    /// Writes every plan in the send file. Stops at the first problem and says which plans were written.
    func send(file: String, host: String?) async -> [String: Any] {
        let relay = relay(for: host ?? "")
        let pem: String
        let h: String
        do { pem = try needKey(); h = try Self.cleanHost(host) } catch { return ["error": "\(error)"] }
        return await Task.detached {
            var sent: [[String: Any]] = []
            do {
                let f = try PlanFile.load(Data(file.utf8), name: "the planner’s plans")
                for p in f.plans {
                    let r = try DirectSend.send(p, host: h, keyPEM: pem, allowAnyName: true, relay: relay)
                    sent.append(["name": r.name, "planId": r.planId, "targets": r.targets, "route": r.route])
                }
                return ["ok": true, "sent": sent]
            } catch {
                return ["error": "\(error)", "sent": sent]
            }
        }.value
    }

    /// Reads the ASIAIR's plans for Import targets (read-only), in the shape the page's import takes.
    func read(host: String?, rig: [String: Any]) async -> [String: Any] {
        let relay = relay(for: host ?? "")
        let pem: String
        let h: String
        do { pem = try needKey(); h = try Self.cleanHost(host) } catch { return ["error": "\(error)"] }
        return await Task.detached {
            do {
                let (air, route) = try DirectSend.open(host: h, relay: relay)
                defer { air.close() }
                try air.verify(keyPEM: pem)
                guard let reply = try air.call("get_plan", [["id": 1]]) else {
                    throw RPCError("The ASIAIR didn’t answer when asked for its plans.")
                }
                let plans = (AirRPC.result(reply) as? [[String: Any]]) ?? []
                let wheel = (try? air.wheelNames()) ?? []
                return ["ok": true, "route": route, "payload": [
                    "v": 1, "app": "astro-plan-sender", "id": "app",
                    "rig": ["id": rig["id"] ?? "", "name": rig["name"] ?? ""],
                    "at": Int(Date().timeIntervalSince1970),
                    "projects": PlanRead.projects(plans, wheel: wheel),
                ] as [String: Any]]
            } catch {
                return ["error": "\(error)"]
            }
        }.value
    }

    /// Connects, checks the key and reads the filter wheel's names: the setup check. Read-only.
    func check(host: String?) async -> [String: Any] {
        let relay = relay(for: host ?? "")
        let pem: String
        let h: String
        do { pem = try needKey(); h = try Self.cleanHost(host) } catch { return ["error": "\(error)"] }
        return await Task.detached {
            do {
                let (air, route) = try DirectSend.open(host: h, relay: relay)
                defer { air.close() }
                try air.verify(keyPEM: pem)
                let wheel = (try? air.wheelNames()) ?? []
                let busy = (try? air.anyPlanRunning()) ?? false
                return ["ok": true, "route": route, "wheel": wheel, "busy": busy]
            } catch {
                return ["error": "\(error)"]
            }
        }.value
    }

    // MARK: - The camera's angle (AngleRead.swift)

    /// The ASIAIR's last plate solve, else the one Astro Rig Monitor recorded.
    func angle(host: String, name: String) async -> [String: Any] {
        let h = host.trimmingCharacters(in: .whitespaces)
        let relay = relay(for: h)
        var why = "No plate solve found for this rig yet. Solve a frame in the ASIAIR app, then read again."
        if h.isEmpty { why = "No plate solve for a rig of this name in Astro Rig Monitor. To ask the ASIAIR itself, give the rig its address first." }
        else if let pem = Keychain.read()?.pem {
            let got: Result<[String: Any]?, Error> = await Task.detached {
                Result { try AngleRead.fromAsiair(host: h, pem: pem, relay: relay) }
            }.value
            switch got {
            case .success(let found?): return found.merging(["ok": true]) { a, _ in a }
            case .success(nil): break
            case .failure(let e): why = "\(e)"
            }
        } else { why = "To read it from the ASIAIR, choose your ASIAIR key first: Send → Key. No plate solve was found in Astro Rig Monitor either." }
        if let found = await AngleRead.fromMonitor(host: h, name: name) { return found.merging(["ok": true]) { a, _ in a } }
        return ["error": why]
    }

    /// The camera's angle from N.I.N.A. code: the pairing code, the first time.
    func ninaAngle(base: String, code: String?) async -> [String: Any] {
        await AngleRead.fromNina(base: base, code: code, token: Keychain.ninaToken(base)) { Keychain.setNinaToken($0, for: base) }
    }

    /// Looks for Astro Rig Monitor's relay for this ASIAIR on the home network, and keeps it if found.
    func findRelay(host: String?) async -> [String: Any] {
        let h = (host ?? "").trimmingCharacters(in: .whitespaces)
        guard !h.isEmpty else { return ["relay": ""] }
        let found = await Task.detached { RelayFinder.find(asiair: h) }.value
        if let found { _ = setRelay(host: h, relay: found) }
        return ["relay": found ?? ""]
    }
}

// The ASIAIR key, in iCloud Keychain: chosen once, then on the person's other Apple devices too (end-to-end
// encrypted, like their passwords). Never in the planner's files or backup. The file name goes with it as the label.
private enum Keychain {
    static let base: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "asiair-key",
        kSecAttrAccount as String: "direct-send",
    ]

    /// Finds the synced key and the earlier this-device-only one alike.
    static var any: [String: Any] {
        var q = base
        q[kSecAttrSynchronizable as String] = kSecAttrSynchronizableAny
        return q
    }

    static func read() -> (pem: String, name: String)? {
        var q = any
        q[kSecReturnData as String] = true
        q[kSecReturnAttributes as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let item = out as? [String: Any],
              let data = item[kSecValueData as String] as? Data, let pem = String(data: data, encoding: .utf8) else { return nil }
        return (pem, item[kSecAttrLabel as String] as? String ?? "")
    }

    static func save(_ pem: String, name: String) -> Bool {
        delete()
        var q = base
        q[kSecValueData as String] = Data(pem.utf8)
        q[kSecAttrLabel as String] = name
        q[kSecAttrSynchronizable as String] = true
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }

    static func delete() { SecItemDelete(any as CFDictionary) }

    // The N.I.N.A. plugin's token for each PC, on this device only (each device pairs itself).
    private static func nina(_ base: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "nina-bridge", kSecAttrAccount as String: base]
    }

    static func ninaToken(_ base: String) -> String? {
        var q = nina(base)
        q[kSecReturnData as String] = true
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    static func setNinaToken(_ token: String?, for base: String) {
        SecItemDelete(nina(base) as CFDictionary)
        guard let token else { return }
        var q = nina(base)
        q[kSecValueData as String] = Data(token.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }
}
