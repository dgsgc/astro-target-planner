// Direct send to an ASIAIR over its native JSON-RPC port 4700.
//
// This is the "Direct send" route: instead of driving ZWO's app
// through Accessibility (Sender.swift), it talks to the ASIAIR the way the app
// itself does and writes the plan with `import_plan`. It needs the RSA key the
// ASIAIR app uses, which the user supplies (their own, extracted from their own
// copy of the app). This file never contains or extracts that key.
//
// Guards, like the Accessibility route: it only ever creates a plan whose name
// is a test name unless the caller passes allowAnyName, it creates the plan but never starts it,
// it refuses when a plan on the rig is already running, and it never starts a
// plan, moves the mount or touches the camera.

import Foundation
import Security

public struct RPCError: Error, CustomStringConvertible {
    public let message: String
    public init(_ m: String) { message = m }
    public var description: String { message }
}

// MARK: - Loading the user's RSA key (PKCS#8 or PKCS#1 PEM)

enum PEMKey {
    /// A SecKey private key from PEM text. Handles "PRIVATE KEY" (PKCS#8, what
    /// the ASIAIR app's key is) and "RSA PRIVATE KEY" (PKCS#1).
    static func rsaPrivateKey(fromPEM pem: String) throws -> SecKey {
        guard let der = base64Body(pem) else { throw RPCError("That file isn't a PEM private key.") }
        let pkcs1 = pem.contains("RSA PRIVATE KEY") ? der : try pkcs1(fromPKCS8: der)
        var err: Unmanaged<CFError>?
        let attrs: [String: Any] = [
            kSecAttrKeyType as String: kSecAttrKeyTypeRSA,
            kSecAttrKeyClass as String: kSecAttrKeyClassPrivate,
        ]
        guard let key = SecKeyCreateWithData(pkcs1 as CFData, attrs as CFDictionary, &err) else {
            throw RPCError("Couldn't read the RSA key: \(err?.takeRetainedValue().localizedDescription ?? "unknown").")
        }
        return key
    }

    private static func base64Body(_ pem: String) -> Data? {
        let body = pem
            .replacingOccurrences(of: #"-----BEGIN [A-Z ]+-----"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"-----END [A-Z ]+-----"#, with: "", options: .regularExpression)
            .components(separatedBy: .whitespacesAndNewlines).joined()
        return Data(base64Encoded: body)
    }

    /// Pull the inner PKCS#1 RSAPrivateKey out of a PKCS#8 PrivateKeyInfo:
    /// SEQUENCE { INTEGER 0, SEQUENCE { OID, NULL }, OCTET STRING <pkcs1> }.
    private static func pkcs1(fromPKCS8 der: Data) throws -> Data {
        var p = DERReader(der)
        try p.enter(0x30)            // outer SEQUENCE
        try p.skip(0x02)             // version INTEGER
        try p.skip(0x30)             // algorithm SEQUENCE
        let inner = try p.read(0x04) // privateKey OCTET STRING -> PKCS#1 bytes
        return inner
    }
}

/// Just enough DER to walk a PKCS#8 wrapper.
private struct DERReader {
    let b: [UInt8]
    var i = 0
    init(_ d: Data) { b = [UInt8](d) }

    mutating func tagLen(_ tag: UInt8) throws -> Int {
        guard i < b.count, b[i] == tag else { throw RPCError("Unexpected key format.") }
        i += 1
        guard i < b.count else { throw RPCError("Truncated key.") }
        var len = Int(b[i]); i += 1
        if len & 0x80 != 0 {
            let n = len & 0x7f
            len = 0
            for _ in 0..<n { guard i < b.count else { throw RPCError("Truncated key.") }; len = (len << 8) | Int(b[i]); i += 1 }
        }
        guard i + len <= b.count else { throw RPCError("Truncated key.") }
        return len
    }
    // Step into a constructed value (SEQUENCE): consume tag+len, stay at contents.
    mutating func enter(_ tag: UInt8) throws { _ = try tagLen(tag) }
    // Skip a whole value (tag+len+contents).
    mutating func skip(_ tag: UInt8) throws { let n = try tagLen(tag); i += n }
    // Read a value's contents (tag+len consumed), return the bytes.
    mutating func read(_ tag: UInt8) throws -> Data { let n = try tagLen(tag); defer { i += n }; return Data(b[i..<i+n]) }
}

// MARK: - The 4700 client

public final class AirRPC {
    private var fd: Int32 = -1
    private var buf = Data()
    private var rid = 0
    public let host: String
    public let port: UInt16

    public init(host: String, port: UInt16 = 4700) { self.host = host; self.port = port }

    public func connect(timeout: TimeInterval = 10) throws {
        fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { throw RPCError("Couldn't open a socket.") }
        var tv = timeval(tv_sec: Int(timeout), tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))

        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        if inet_pton(AF_INET, host, &addr.sin_addr) != 1 {
            // Resolve a name.
            guard let h = resolve(host) else { close(); throw RPCError("Couldn't find \(host) on the network.") }
            addr.sin_addr = h
        }
        let ok = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard ok == 0 else { close(); throw RPCError("Couldn't reach \(host) on port \(port). Is the ASIAIR on and on the network?") }
    }

    public func close() { if fd >= 0 { Darwin.close(fd); fd = -1 } }

    private func resolve(_ name: String) -> in_addr? {
        var hints = addrinfo(ai_flags: 0, ai_family: AF_INET, ai_socktype: SOCK_STREAM,
                             ai_protocol: 0, ai_addrlen: 0, ai_canonname: nil, ai_addr: nil, ai_next: nil)
        var res: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(name, nil, &hints, &res) == 0, let r = res else { return nil }
        defer { freeaddrinfo(res) }
        return r.pointee.ai_addr.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr }
    }

    // One JSON-RPC call; returns the reply object, or nil on timeout/drop.
    @discardableResult
    public func call(_ method: String, _ params: Any? = nil, timeout: TimeInterval = 12) throws -> [String: Any]? {
        rid += 1
        let id = rid
        var req: [String: Any] = ["id": id, "method": method]
        if let params { req["params"] = params }
        let data = try JSONSerialization.data(withJSONObject: req)
        var line = data; line.append(0x0d); line.append(0x0a)
        try writeAll(line)

        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            while let nl = buf.firstIndex(of: 0x0a) {
                let raw = buf.subdata(in: buf.startIndex..<nl)
                buf.removeSubrange(buf.startIndex...nl)
                guard !raw.isEmpty,
                      let obj = try? JSONSerialization.jsonObject(with: raw) as? [String: Any] else { continue }
                try AirRPC.refusedByDeviceLimit(obj)
                if (obj["id"] as? Int) == id { return obj }
                // else a pushed event for a different id — skip it.
            }
            var chunk = [UInt8](repeating: 0, count: 65536)
            let n = recv(fd, &chunk, chunk.count, 0)
            if n <= 0 { return nil }
            buf.append(contentsOf: chunk[0..<n])
        }
        return nil
    }

    private func writeAll(_ data: Data) throws {
        try data.withUnsafeBytes { (p: UnsafeRawBufferPointer) in
            var off = 0
            while off < data.count {
                let n = send(fd, p.baseAddress!.advanced(by: off), data.count - off, 0)
                if n <= 0 { throw RPCError("Lost the connection to the ASIAIR.") }
                off += n
            }
        }
    }

    public static let tooManyDevices = "The ASIAIR already has as many devices connected as it allows (two: usually the ASIAIR app and one other). Close the ASIAIR app on another phone or tablet, or send from the computer running Astro Rig Monitor, then try again."

    /// The ASIAIR turns away a third device with one Alert line, then hangs up.
    public static func refusedByDeviceLimit(_ obj: [String: Any]) throws {
        if (obj["Event"] as? String) == "Alert",
           ((obj["Msg"] as? String) ?? "").lowercased().contains("maximum number of connections") {
            throw RPCError(tooManyDevices)
        }
    }

    public static func result(_ reply: [String: Any]?) -> Any? { reply?["result"] ?? reply }

    // MARK: handshake

    public func verify(keyPEM: String) throws {
        let key = try PEMKey.rsaPrivateKey(fromPEM: keyPEM)
        _ = try call("test_connection")
        guard let vs = try call("get_verify_str"),
              let challenge = (AirRPC.result(vs) as? [String: Any])?["str"] as? String ?? (AirRPC.result(vs) as? String)
        else { throw RPCError("The ASIAIR didn't send a verification challenge.") }

        var err: Unmanaged<CFError>?
        guard let sig = SecKeyCreateSignature(key, .rsaSignatureMessagePKCS1v15SHA1,
                                              Data(challenge.utf8) as CFData, &err) else {
            throw RPCError("Couldn't sign with the key: \(err?.takeRetainedValue().localizedDescription ?? "unknown").")
        }
        let b64 = (sig as Data).base64EncodedString()
        _ = try call("verify_client", [b64, challenge])
        let pv = try call("pi_is_verified")
        guard AirRPC.result(pv) as? Bool == true else {
            throw RPCError("The ASIAIR rejected the key. Is it the right key for this firmware?")
        }
    }

    // MARK: reads

    public func listPlans() throws -> [[String: Any]] {
        (AirRPC.result(try call("list_plan")) as? [[String: Any]]) ?? []
    }

    public func wheelNames() throws -> [String] {
        guard let s = AirRPC.result(try call("get_wheel_setting")) as? [String: Any],
              let names = s["names"] as? [String] else { return [] }
        return names
    }

    public func anyPlanRunning() throws -> Bool {
        let plans = (AirRPC.result(try call("get_plan", [["id": 1]])) as? [[String: Any]]) ?? []
        return plans.contains(where: AirRPC.planRunning)
    }

    /// is_plan_started stays true on a plan that was run once, even after a reset in the app or
    /// when it has finished. So only the selected ("enable") plan counts, and only while it still
    /// has frames to take.
    static func planRunning(_ p: [String: Any]) -> Bool {
        (p["is_plan_started"] as? Bool) == true && (p["enable"] as? Bool) == true && !allFramesTaken(p)
    }

    /// True when every line that's switched on has all its frames (lapsed = taken, repeat = asked for).
    /// False when that can't be told, so a plan is then still treated as running.
    static func allFramesTaken(_ p: [String: Any]) -> Bool {
        var lines = 0
        for t in (p["targets"] as? [[String: Any]]) ?? [] where (t["enable"] as? Bool) != false {
            guard let seqs = t["seqs"] as? [[String: Any]] else { return false }
            for q in seqs where (q["enable"] as? Bool) != false {
                guard let want = q["repeat"] as? Int, let got = q["lapsed"] as? Int, want > 0, got >= want else { return false }
                lines += 1
            }
        }
        return lines > 0
    }

    func nextFreeId() throws -> Int {
        let used = Set(try listPlans().compactMap { $0["id"] as? Int })
        var i = 1; while used.contains(i) { i += 1 }; return i
    }
}
