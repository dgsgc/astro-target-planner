// Pull the ASIAIR key out of ZWO's own Android app package (.apk or .xapk), so the person doesn't
// need a computer and a Terminal to get it (the old way, in the how-to). The key is a PEM block inside
// lib/<abi>/libopenssllib.so; the package is a zip, and that library is stored uncompressed, so we read
// just its ~7 MB by seeking — never the whole 1+ GB file. An .xapk wraps the real .apk inside; we look
// into that too. Nothing of the package is kept: only the key text is returned.

import Foundation
import Compression

enum AsiairPackage {
    static let beginMarker = "-----BEGIN PRIVATE KEY-----"

    /// The PEM private key found inside the package at `url`, or nil if it isn't an ASIAIR package.
    static func extractKey(from url: URL) -> String? {
        guard let fh = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? fh.close() }
        let size = (try? fh.seekToEnd()) ?? 0
        guard size > 0 else { return nil }
        return extractKey(fh, Region(base: 0, len: size), depth: 0)
    }

    private struct Region { let base: UInt64; let len: UInt64 }

    private struct Entry { let name: String; let method: UInt16; let compSize: UInt64; let rawSize: UInt64; let localOffset: UInt64 }

    private static func extractKey(_ fh: FileHandle, _ region: Region, depth: Int) -> String? {
        guard depth < 2, let entries = central(fh, region) else { return nil }
        // The key lives in any one of the lib/<abi>/libopenssllib.so copies.
        if let so = entries.first(where: { $0.name.hasSuffix("libopenssllib.so") }),
           let bytes = read(fh, region, so), let pem = pem(in: bytes) {
            return pem
        }
        // An .xapk holds the real .apk inside: look one level down.
        if let inner = entries.first(where: { $0.name.lowercased().hasSuffix(".apk") }) {
            if inner.method == 0, let at = dataOffset(fh, region, inner) {
                return extractKey(fh, Region(base: at, len: inner.compSize), depth: depth + 1)
            }
            if let bytes = read(fh, region, inner), let tmp = spill(bytes) {
                defer { try? FileManager.default.removeItem(at: tmp) }
                return extractKey(from: tmp)
            }
        }
        return nil
    }

    // MARK: zip central directory (offsets are within `region`)

    private static func central(_ fh: FileHandle, _ region: Region) -> [Entry]? {
        let tail = min(region.len, 66_000)
        guard let end = bytes(fh, region, region.len - tail, Int(tail)) else { return nil }
        // End-of-central-directory signature PK\x05\x06, searched from the back.
        var i = end.count - 22
        while i >= 0 {
            if end[i] == 0x50, end[i + 1] == 0x4B, end[i + 2] == 0x05, end[i + 3] == 0x06 { break }
            i -= 1
        }
        guard i >= 0 else { return nil }
        let cdSize = u32(end, i + 12), cdOff = u32(end, i + 16)
        guard cdOff != 0xFFFF_FFFF else { return nil } // zip64: not seen in ASIAIR packages
        guard let cd = bytes(fh, region, UInt64(cdOff), Int(cdSize)) else { return nil }
        var out: [Entry] = [], p = 0
        while p + 46 <= cd.count, cd[p] == 0x50, cd[p + 1] == 0x4B, cd[p + 2] == 0x01, cd[p + 3] == 0x02 {
            let n = Int(u16(cd, p + 28)), m = Int(u16(cd, p + 30)), k = Int(u16(cd, p + 32))
            let name = String(decoding: cd[(p + 46)..<(p + 46 + n)], as: UTF8.self)
            out.append(Entry(name: name, method: u16(cd, p + 10),
                             compSize: UInt64(u32(cd, p + 20)), rawSize: UInt64(u32(cd, p + 24)),
                             localOffset: UInt64(u32(cd, p + 42))))
            p += 46 + n + m + k
        }
        return out
    }

    /// The file offset where an entry's data begins (after its local header).
    private static func dataOffset(_ fh: FileHandle, _ region: Region, _ e: Entry) -> UInt64? {
        guard let h = bytes(fh, region, e.localOffset, 30), h.count == 30,
              h[0] == 0x50, h[1] == 0x4B, h[2] == 0x03, h[3] == 0x04 else { return nil }
        return region.base + e.localOffset + 30 + UInt64(u16(h, 26)) + UInt64(u16(h, 28))
    }

    /// An entry's bytes, decompressed if need be.
    private static func read(_ fh: FileHandle, _ region: Region, _ e: Entry) -> [UInt8]? {
        guard e.compSize < 64_000_000, let at = dataOffset(fh, region, e) else { return nil }
        try? fh.seek(toOffset: at)
        guard let data = try? fh.read(upToCount: Int(e.compSize)), data.count == Int(e.compSize) else { return nil }
        if e.method == 0 { return [UInt8](data) }
        if e.method == 8 { return inflate([UInt8](data), raw: Int(e.rawSize)) }
        return nil
    }

    private static func inflate(_ src: [UInt8], raw: Int) -> [UInt8]? {
        guard raw > 0, raw < 64_000_000 else { return nil }
        var dst = [UInt8](repeating: 0, count: raw)
        let n = dst.withUnsafeMutableBufferPointer { d in
            src.withUnsafeBufferPointer { s in
                compression_decode_buffer(d.baseAddress!, raw, s.baseAddress!, src.count, nil, COMPRESSION_ZLIB)
            }
        }
        return n == raw ? dst : nil
    }

    // MARK: finding the PEM

    private static func pem(in bytes: [UInt8]) -> String? {
        let begin = [UInt8](beginMarker.utf8)
        let end = [UInt8]("-----END PRIVATE KEY-----".utf8)
        guard let s = find(bytes, begin, from: 0), let e = find(bytes, end, from: s) else { return nil }
        return String(decoding: bytes[s..<(e + end.count)], as: UTF8.self)
    }

    private static func find(_ hay: [UInt8], _ needle: [UInt8], from: Int) -> Int? {
        guard needle.count > 0, hay.count >= needle.count else { return nil }
        var i = from
        while i <= hay.count - needle.count {
            if hay[i] == needle[0], Array(hay[i..<i + needle.count]) == needle { return i }
            i += 1
        }
        return nil
    }

    // MARK: small helpers

    private static func bytes(_ fh: FileHandle, _ region: Region, _ offset: UInt64, _ count: Int) -> [UInt8]? {
        guard offset <= region.len else { return nil }
        try? fh.seek(toOffset: region.base + offset)
        guard let d = try? fh.read(upToCount: count) else { return nil }
        return [UInt8](d)
    }

    private static func spill(_ bytes: [UInt8]) -> URL? {
        let u = FileManager.default.temporaryDirectory.appendingPathComponent("inner-\(UUID().uuidString).apk")
        return (try? Data(bytes).write(to: u)) != nil ? u : nil
    }

    private static func u16(_ b: [UInt8], _ i: Int) -> UInt16 { UInt16(b[i]) | UInt16(b[i + 1]) << 8 }
    private static func u32(_ b: [UInt8], _ i: Int) -> UInt32 {
        UInt32(b[i]) | UInt32(b[i + 1]) << 8 | UInt32(b[i + 2]) << 16 | UInt32(b[i + 3]) << 24
    }
}
