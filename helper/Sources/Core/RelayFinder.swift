// Find Astro Rig Monitor's relay for an ASIAIR on the home network. The monitor announces itself by
// Bonjour (_arm._tcp, TXT relay=1 when it relays) and lists its relays at GET /api/relay:
// [{"rig", "asiair", "4400", "4700"}]. Read-only; nothing is sent to a rig.

import Foundation

public enum RelayFinder {
    /// IP addresses a host name or address stands for.
    static func ips(_ host: String) -> Set<String> {
        let h = host.trimmingCharacters(in: CharacterSet(charactersIn: "[] "))
        var hints = addrinfo(); hints.ai_socktype = SOCK_STREAM
        var res: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(h, nil, &hints, &res) == 0, let first = res else { return [h] }
        defer { freeaddrinfo(first) }
        var out = Set<String>()
        var p: UnsafeMutablePointer<addrinfo>? = first
        while let a = p {
            var buf = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            if getnameinfo(a.pointee.ai_addr, a.pointee.ai_addrlen, &buf, socklen_t(buf.count), nil, 0, NI_NUMERICHOST) == 0 {
                out.insert(String(cString: buf))
            }
            p = a.pointee.ai_next
        }
        return out.isEmpty ? [h] : out
    }

    /// (host, web port) of each monitor that says it relays (or of every monitor). Blocks for about `timeout` seconds.
    public static func monitors(timeout: TimeInterval = 3, relayingOnly: Bool = true) -> [(String, Int)] {
        final class Finder: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
            var services: [NetService] = []
            var found: [(String, Int)] = []
            var relayingOnly = true
            func netServiceBrowser(_ b: NetServiceBrowser, didFind s: NetService, moreComing: Bool) {
                services.append(s); s.delegate = self; s.resolve(withTimeout: 2)
            }
            func netServiceDidResolveAddress(_ s: NetService) {
                let relay = s.txtRecordData().flatMap { NetService.dictionary(fromTXTRecord: $0)["relay"] }
                guard !relayingOnly || relay.map({ String(decoding: $0, as: UTF8.self) }) == "1",
                      let host = s.hostName, s.port > 0 else { return }
                let h = host.hasSuffix(".") ? String(host.dropLast()) : host
                if !found.contains(where: { $0.0 == h }) { found.append((h, s.port)) }
            }
        }
        let f = Finder()
        f.relayingOnly = relayingOnly
        let browser = NetServiceBrowser()
        browser.delegate = f
        browser.searchForServices(ofType: "_arm._tcp.", inDomain: "local.")
        RunLoop.current.run(until: Date().addingTimeInterval(timeout))
        browser.stop()
        return f.found
    }

    static func relays(at host: String, port: Int, timeout: TimeInterval = 3) -> [[String: Any]] {
        let h = host.contains(":") ? "[\(host)]" : host
        guard let url = URL(string: "http://\(h):\(port)/api/relay") else { return [] }
        var req = URLRequest(url: url); req.timeoutInterval = timeout
        let done = DispatchSemaphore(value: 0)
        var out: [[String: Any]] = []
        URLSession.shared.dataTask(with: req) { data, _, _ in
            if let data, let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] { out = list }
            done.signal()
        }.resume()
        _ = done.wait(timeout: .now() + timeout + 1)
        return out
    }

    /// "monitor:port" for this ASIAIR's port 4700 relay, or nil. Blocks for a few seconds.
    public static func find(asiair: String, timeout: TimeInterval = 3) -> String? {
        let want = ips(asiair)
        for (host, port) in monitors(timeout: timeout) {
            for e in relays(at: host, port: port) {
                guard let p = (e["4700"] as? Int) ?? Int("\(e["4700"] ?? "")"), p > 0,
                      let a = e["asiair"] as? String, !ips(a).isDisjoint(with: want) else { continue }
                return "\(host):\(p)"
            }
        }
        return nil
    }
}
