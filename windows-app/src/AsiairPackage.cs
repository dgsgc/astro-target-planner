// Pull the ASIAIR key out of ZWO's own Android app package (.apk or .xapk), so the person doesn't need a
// Terminal to get it. The key is a PEM block inside lib/<abi>/libopenssllib.so; the package is a zip, and
// ZipArchive reads only the one entry we open (the library is stored uncompressed, so it's a direct read),
// never the whole gigabyte. An .xapk wraps the real .apk inside; we look into that too. Only the key is kept.
using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;

namespace AstroTargetPlanner
{
    static class AsiairPackage
    {
        const string Begin = "-----BEGIN PRIVATE KEY-----";
        const string End = "-----END PRIVATE KEY-----";

        /// <summary>The PEM private key inside the package, or null if it isn't an ASIAIR package.</summary>
        public static string ExtractKey(string path)
        {
            try
            {
                using (var fs = File.OpenRead(path))
                using (var zip = new ZipArchive(fs, ZipArchiveMode.Read))
                    return FromZip(zip, 0);
            }
            catch { return null; }
        }

        static string FromZip(ZipArchive zip, int depth)
        {
            if (depth >= 2) return null;
            var so = zip.Entries.FirstOrDefault(e => e.FullName.EndsWith("libopenssllib.so", StringComparison.Ordinal));
            if (so != null)
            {
                var pem = PemIn(so);
                if (pem != null) return pem;
            }
            // An .xapk holds the real .apk inside: look one level down.
            var inner = zip.Entries.FirstOrDefault(e => e.FullName.EndsWith(".apk", StringComparison.OrdinalIgnoreCase));
            if (inner != null && inner.Length < 2_000_000_000)
            {
                var tmp = Path.Combine(Path.GetTempPath(), "atp-inner-" + Guid.NewGuid().ToString("N") + ".apk");
                try
                {
                    inner.ExtractToFile(tmp, true);
                    using (var fs = File.OpenRead(tmp))
                    using (var z = new ZipArchive(fs, ZipArchiveMode.Read))
                        return FromZip(z, depth + 1);
                }
                finally { try { File.Delete(tmp); } catch { } }
            }
            return null;
        }

        static string PemIn(ZipArchiveEntry entry)
        {
            if (entry.Length > 64_000_000) return null;
            byte[] buf;
            using (var s = entry.Open())
            using (var ms = new MemoryStream())
            {
                s.CopyTo(ms);
                buf = ms.ToArray();
            }
            // The library is otherwise binary, but the key sits in it as plain ASCII.
            string text = Encoding.ASCII.GetString(buf);
            int i = text.IndexOf(Begin, StringComparison.Ordinal);
            if (i < 0) return null;
            int j = text.IndexOf(End, i, StringComparison.Ordinal);
            if (j < 0) return null;
            return text.Substring(i, j - i + End.Length);
        }
    }
}
