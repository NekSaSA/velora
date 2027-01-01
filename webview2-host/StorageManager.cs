using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace SonoraHost
{
    internal sealed class StorageManager : IDisposable
    {
        public readonly string DataDir;
        private readonly HttpClient _http;
        private readonly object _fileLock = new object();
        private const long MaxTextBytes = 8 * 1024 * 1024;
        private const long MaxImageBytes = 10 * 1024 * 1024;
        private const long MaxPngSaveBytes = 15 * 1024 * 1024;
        private const int MaxRedirects = 5;

        private static readonly HashSet<string> AllowedImageMimes = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif"
        };

        private static readonly HashSet<string> AllowedSaveTextExts = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".srt", ".vtt", ".txt", ".json", ".lrc"
        };

        public StorageManager(string overrideDataDir = null)
        {
            DataDir = string.IsNullOrWhiteSpace(overrideDataDir)
                ? Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    "Velora"
                )
                : overrideDataDir;
            Directory.CreateDirectory(DataDir);

            var handler = new HttpClientHandler
            {
                AllowAutoRedirect = false,
                AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate,
            };
            _http = new HttpClient(handler);
            _http.Timeout = Timeout.InfiniteTimeSpan;
            _http.DefaultRequestHeaders.TryAddWithoutValidation(
                "User-Agent",
                "VeloraDesktop/3.0 (Windows WebView2)"
            );
        }

        public void Dispose()
        {
            try { _http.Dispose(); } catch { }
        }

        private string SafePath(string name)
        {
            string clean = Path.GetFileName(name);
            if (string.IsNullOrWhiteSpace(clean)) throw new ArgumentException("Invalid file name");
            return Path.Combine(DataDir, clean);
        }

        public string ReadJsonRaw(string fileName, string fallback = "{}")
        {
            lock (_fileLock)
            {
                try
                {
                    string path = SafePath(fileName);
                    if (!File.Exists(path)) return fallback;
                    return File.ReadAllText(path, Encoding.UTF8);
                }
                catch
                {
                    return fallback;
                }
            }
        }

        public void WriteJsonRaw(string fileName, string json)
        {
            lock (_fileLock)
            {
                string path = SafePath(fileName);
                string tmp = path + "." + Guid.NewGuid().ToString("N").Substring(0, 8) + ".tmp";
                File.WriteAllText(tmp, json ?? "{}", new UTF8Encoding(false));
                if (File.Exists(path))
                {
                    try
                    {
                        File.Replace(tmp, path, path + ".bak", true);
                    }
                    catch
                    {
                        File.Copy(tmp, path, true);
                        try { File.Delete(tmp); } catch { }
                    }
                }
                else
                {
                    File.Move(tmp, path);
                }
            }
        }

        private static bool IsPrivateOrRestrictedIp(IPAddress ip)
        {
            if (ip == null) return true;
            if (IPAddress.IsLoopback(ip)) return true;
            if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
            byte[] b = ip.GetAddressBytes();
            if (ip.AddressFamily == AddressFamily.InterNetwork && b.Length == 4)
            {
                if (b[0] == 0) return true; // 0.0.0.0/8
                if (b[0] == 10) return true; // 10.0.0.0/8
                if (b[0] == 127) return true; // 127.0.0.0/8
                if (b[0] == 169 && b[1] == 254) return true; // link-local / cloud metadata
                if (b[0] == 172 && b[1] >= 16 && b[1] <= 31) return true; // 172.16.0.0/12
                if (b[0] == 192 && b[1] == 168) return true; // 192.168.0.0/16
                if (b[0] == 100 && b[1] >= 64 && b[1] <= 127) return true; // CGNAT
                return false;
            }
            if (ip.AddressFamily == AddressFamily.InterNetworkV6 && b.Length == 16)
            {
                if (ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || ip.IsIPv6Multicast) return true;
                if ((b[0] & 0xFE) == 0xFC) return true; // ULA fc00::/7
                return false;
            }
            return true;
        }

        private static async Task<bool> IsSafeRemoteUriAsync(Uri uri, string allowedPrivateOrigin)
        {
            if (uri == null || (uri.Scheme != "https" && uri.Scheme != "http")) return false;
            string host = uri.Host;
            if (string.IsNullOrWhiteSpace(host)) return false;

            // Always block link-local / cloud metadata / unspecified IPs even for allowedPrivateOrigin
            IPAddress parsedIp;
            bool isLiteralIp = IPAddress.TryParse(host, out parsedIp);
            if (isLiteralIp && IsLinkLocalOrUnspecifiedIp(parsedIp)) return false;

            if (!string.IsNullOrWhiteSpace(allowedPrivateOrigin))
            {
                Uri allowUri;
                if (Uri.TryCreate(allowedPrivateOrigin, UriKind.Absolute, out allowUri) &&
                    string.Equals(uri.Scheme, allowUri.Scheme, StringComparison.OrdinalIgnoreCase) &&
                    string.Equals(uri.Host, allowUri.Host, StringComparison.OrdinalIgnoreCase) &&
                    uri.Port == allowUri.Port)
                {
                    if (isLiteralIp) return true;
                    try
                    {
                        IPAddress[] allowedAddrs = await Dns.GetHostAddressesAsync(host).ConfigureAwait(false);
                        if (allowedAddrs == null || allowedAddrs.Length == 0) return false;
                        for (int i = 0; i < allowedAddrs.Length; i++)
                        {
                            if (IsLinkLocalOrUnspecifiedIp(allowedAddrs[i])) return false;
                        }
                        return true;
                    }
                    catch
                    {
                        return false;
                    }
                }
            }
            if (string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase)) return false;
            if (isLiteralIp)
            {
                return !IsPrivateOrRestrictedIp(parsedIp);
            }
            try
            {
                IPAddress[] addrs = await Dns.GetHostAddressesAsync(host).ConfigureAwait(false);
                if (addrs == null || addrs.Length == 0) return false;
                for (int i = 0; i < addrs.Length; i++)
                {
                    if (IsPrivateOrRestrictedIp(addrs[i])) return false;
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static async Task<byte[]> ReadBytesCappedAsync(HttpContent content, long maxBytes, CancellationToken ct)
        {
            using (var stream = await content.ReadAsStreamAsync().ConfigureAwait(false))
            using (var ms = new MemoryStream())
            {
                byte[] buf = new byte[16384];
                long total = 0;
                int read;
                while ((read = await stream.ReadAsync(buf, 0, buf.Length, ct).ConfigureAwait(false)) > 0)
                {
                    total += read;
                    if (total > maxBytes) throw new InvalidOperationException("Response exceeds size limit");
                    ms.Write(buf, 0, read);
                }
                return ms.ToArray();
            }
        }

        private async Task<HttpResponseMessage> SendSafeGetAsync(Uri startUri, string allowedPrivateOrigin, CancellationToken ct)
        {
            Uri cur = startUri;
            for (int hop = 0; hop <= MaxRedirects; hop++)
            {
                bool safe = await IsSafeRemoteUriAsync(cur, allowedPrivateOrigin).ConfigureAwait(false);
                if (!safe) throw new InvalidOperationException("Blocked restricted URL destination");
                var resp = await _http.GetAsync(cur, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
                int code = (int)resp.StatusCode;
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308)
                {
                    Uri loc = resp.Headers.Location;
                    resp.Dispose();
                    if (loc == null) throw new InvalidOperationException("Redirect missing Location header");
                    cur = loc.IsAbsoluteUri ? loc : new Uri(cur, loc);
                    continue;
                }
                return resp;
            }
            throw new InvalidOperationException("Too many redirects");
        }

        private string ReadConfiguredNavidromeOrigin()
        {
            try
            {
                string raw = ReadJsonRaw("settings.json", "{}");
                var ser = new System.Web.Script.Serialization.JavaScriptSerializer();
                var dict = ser.Deserialize<Dictionary<string, object>>(raw);
                if (dict != null && dict.ContainsKey("navidrome") && dict["navidrome"] is Dictionary<string, object>)
                {
                    var nav = (Dictionary<string, object>)dict["navidrome"];
                    if (nav.ContainsKey("url") && nav["url"] is string) return (string)nav["url"];
                }
            }
            catch { }
            return null;
        }

        private static bool IsLinkLocalOrUnspecifiedIp(IPAddress ip)
        {
            if (ip == null) return true;
            if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
            byte[] b = ip.GetAddressBytes();
            if (ip.AddressFamily == AddressFamily.InterNetwork && b.Length == 4)
            {
                if (b[0] == 0) return true; // 0.0.0.0/8
                if (b[0] == 169 && b[1] == 254) return true; // link-local / cloud metadata
                return false;
            }
            if (ip.AddressFamily == AddressFamily.InterNetworkV6 && b.Length == 16)
            {
                if (IPAddress.IPv6Any.Equals(ip) || ip.IsIPv6LinkLocal || ip.IsIPv6Multicast) return true;
                return false;
            }
            return true;
        }

        public async Task<Dictionary<string, object>> SubsonicFetchAsync(string url, int timeoutMs)
        {
            if (string.IsNullOrWhiteSpace(url)) throw new ArgumentException("Empty URL");
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || (uri.Scheme != "https" && uri.Scheme != "http"))
            {
                throw new ArgumentException("Unsupported URL scheme");
            }
            string path = uri.AbsolutePath ?? "";
            if (path.IndexOf("/rest/", StringComparison.OrdinalIgnoreCase) < 0 ||
                !path.EndsWith(".view", StringComparison.OrdinalIgnoreCase))
            {
                throw new ArgumentException("Only Subsonic /rest/*.view endpoints are allowed");
            }
            string host = uri.Host;
            if (string.IsNullOrWhiteSpace(host)) throw new ArgumentException("Invalid host");
            if (!string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase))
            {
                IPAddress parsedIp;
                if (IPAddress.TryParse(host, out parsedIp))
                {
                    if (IsLinkLocalOrUnspecifiedIp(parsedIp))
                        throw new InvalidOperationException("Blocked link-local or unspecified IP");
                }
                else
                {
                    IPAddress[] addrs = await Dns.GetHostAddressesAsync(host).ConfigureAwait(false);
                    if (addrs == null || addrs.Length == 0)
                        throw new InvalidOperationException("Could not resolve host");
                    for (int i = 0; i < addrs.Length; i++)
                    {
                        if (IsLinkLocalOrUnspecifiedIp(addrs[i]))
                            throw new InvalidOperationException("Blocked link-local or unspecified IP");
                    }
                }
            }

            int clampedMs = timeoutMs > 0 ? Math.Min(timeoutMs, 25000) : 10000;
            using (var cts = new CancellationTokenSource(clampedMs))
            using (var resp = await _http.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, cts.Token).ConfigureAwait(false))
            {
                int code = (int)resp.StatusCode;
                if (code >= 300 && code < 400)
                {
                    return new Dictionary<string, object>
                    {
                        { "ok", false },
                        { "status", code },
                        { "body", "" },
                    };
                }
                byte[] bytes = await ReadBytesCappedAsync(resp.Content, MaxTextBytes, cts.Token).ConfigureAwait(false);
                string body = Encoding.UTF8.GetString(bytes);
                if (body.IndexOf("\"subsonic-response\"", StringComparison.Ordinal) < 0)
                {
                    return new Dictionary<string, object>
                    {
                        { "ok", false },
                        { "status", 403 },
                        { "body", "" },
                    };
                }
                return new Dictionary<string, object>
                {
                    { "ok", resp.IsSuccessStatusCode },
                    { "status", code },
                    { "body", body },
                };
            }
        }

        public void SaveProtectedCookies(string json)
        {
            if (string.IsNullOrEmpty(json)) return;
            lock (_fileLock)
            {
                try
                {
                    string path = SafePath("ytm-cookies.dat");
                    string tmp = path + "." + Guid.NewGuid().ToString("N").Substring(0, 8) + ".tmp";
                    byte[] plain = Encoding.UTF8.GetBytes(json);
                    byte[] enc = ProtectedData.Protect(plain, null, DataProtectionScope.CurrentUser);
                    File.WriteAllBytes(tmp, enc);
                    if (File.Exists(path))
                    {
                        try
                        {
                            File.Replace(tmp, path, path + ".bak", true);
                        }
                        catch
                        {
                            File.Copy(tmp, path, true);
                            try { File.Delete(tmp); } catch { }
                        }
                    }
                    else
                    {
                        File.Move(tmp, path);
                    }
                }
                catch { }
            }
        }

        public string LoadProtectedCookies()
        {
            lock (_fileLock)
            {
                try
                {
                    string path = SafePath("ytm-cookies.dat");
                    if (!File.Exists(path)) return null;
                    byte[] enc = File.ReadAllBytes(path);
                    if (enc == null || enc.Length == 0) return null;
                    byte[] plain = ProtectedData.Unprotect(enc, null, DataProtectionScope.CurrentUser);
                    return Encoding.UTF8.GetString(plain);
                }
                catch
                {
                    return null;
                }
            }
        }

        public void ClearProtectedCookies()
        {
            lock (_fileLock)
            {
                try
                {
                    string path = SafePath("ytm-cookies.dat");
                    if (File.Exists(path)) File.Delete(path);
                    if (File.Exists(path + ".bak")) File.Delete(path + ".bak");
                }
                catch { }
            }
        }

        public async Task<Dictionary<string, object>> HttpFetchAsync(string url, int timeoutMs, string allowedOriginOverride = null)
        {
            if (string.IsNullOrWhiteSpace(url)) throw new ArgumentException("Empty URL");
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || (uri.Scheme != "https" && uri.Scheme != "http"))
            {
                throw new ArgumentException("Unsupported URL scheme");
            }
            int clampedMs = timeoutMs > 0 ? Math.Min(timeoutMs, 25000) : 8000;
            // Navidrome uses dedicated SubsonicFetchAsync; keep HttpFetchAsync strictly public-only unless explicitly overridden.
            string allowedOrigin = !string.IsNullOrWhiteSpace(allowedOriginOverride)
                ? allowedOriginOverride
                : null;

            using (var cts = new CancellationTokenSource(clampedMs))
            using (var resp = await SendSafeGetAsync(uri, allowedOrigin, cts.Token).ConfigureAwait(false))
            {
                byte[] bytes = await ReadBytesCappedAsync(resp.Content, MaxTextBytes, cts.Token).ConfigureAwait(false);
                string body = Encoding.UTF8.GetString(bytes);
                return new Dictionary<string, object>
                {
                    { "ok", resp.IsSuccessStatusCode },
                    { "status", (int)resp.StatusCode },
                    { "body", body },
                };
            }
        }

        public async Task<string> FetchDataUrlAsync(string url)
        {
            if (string.IsNullOrWhiteSpace(url)) return null;
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || (uri.Scheme != "https" && uri.Scheme != "http"))
            {
                return null;
            }
            try
            {
                string allowedCoverOrigin =
                    (uri.AbsolutePath ?? "").EndsWith("/rest/getCoverArt.view", StringComparison.OrdinalIgnoreCase)
                        ? ReadConfiguredNavidromeOrigin()
                        : null;
                using (var cts = new CancellationTokenSource(10000))
                using (var resp = await SendSafeGetAsync(uri, allowedCoverOrigin, cts.Token).ConfigureAwait(false))
                {
                    if (!resp.IsSuccessStatusCode) return null;
                    string ct = resp.Content.Headers.ContentType != null
                        ? resp.Content.Headers.ContentType.MediaType
                        : "image/jpeg";
                    if (string.IsNullOrEmpty(ct) || !AllowedImageMimes.Contains(ct)) return null;
                    byte[] bytes = await ReadBytesCappedAsync(resp.Content, MaxImageBytes, cts.Token).ConfigureAwait(false);
                    return "data:" + ct + ";base64," + Convert.ToBase64String(bytes);
                }
            }
            catch
            {
                return null;
            }
        }

        public Dictionary<string, object> PickWallpaper(IWin32Window owner)
        {
            using (var dlg = new OpenFileDialog())
            {
                dlg.Title = "Выберите обои для Velora";
                dlg.Filter = "Изображения|*.png;*.jpg;*.jpeg;*.webp;*.bmp";
                if (dlg.ShowDialog(owner) != DialogResult.OK)
                {
                    return new Dictionary<string, object> { { "ok", false } };
                }
                var info = new FileInfo(dlg.FileName);
                if (info.Length > 12 * 1024 * 1024)
                {
                    return new Dictionary<string, object>
                    {
                        { "ok", false },
                        { "error", "Файл слишком большой (макс. 12 МБ)" },
                    };
                }
                string ext = Path.GetExtension(dlg.FileName).TrimStart('.').ToLowerInvariant();
                string mime = ext == "jpg" ? "image/jpeg" : ext == "webp" ? "image/webp" : "image/" + ext;
                byte[] bytes = File.ReadAllBytes(dlg.FileName);
                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "dataUrl", "data:" + mime + ";base64," + Convert.ToBase64String(bytes) },
                };
            }
        }

        public Dictionary<string, object> SavePngDataUrl(IWin32Window owner, string dataUrl, string suggestedName)
        {
            if (string.IsNullOrEmpty(dataUrl) || !dataUrl.StartsWith("data:image/png;base64,", StringComparison.OrdinalIgnoreCase))
            {
                return new Dictionary<string, object> { { "ok", false }, { "error", "Invalid PNG data URL" } };
            }
            string b64 = dataUrl.Substring("data:image/png;base64,".Length);
            if (b64.Length > (MaxPngSaveBytes * 4 / 3) + 16)
            {
                return new Dictionary<string, object> { { "ok", false }, { "error", "Image is too large" } };
            }
            byte[] bytes;
            try
            {
                bytes = Convert.FromBase64String(b64);
                if (bytes.Length > MaxPngSaveBytes || bytes.Length < 8)
                {
                    return new Dictionary<string, object> { { "ok", false }, { "error", "Invalid PNG payload size" } };
                }
            }
            catch
            {
                return new Dictionary<string, object> { { "ok", false }, { "error", "Corrupted PNG base64 data" } };
            }

            string cleanName = Path.GetFileName(suggestedName ?? "");
            if (string.IsNullOrWhiteSpace(cleanName)) cleanName = "velora-quote.png";
            if (!cleanName.EndsWith(".png", StringComparison.OrdinalIgnoreCase)) cleanName += ".png";

            using (var dlg = new SaveFileDialog())
            {
                dlg.Title = "Save PNG — Velora";
                dlg.Filter = "PNG Image|*.png";
                dlg.DefaultExt = "png";
                dlg.AddExtension = true;
                dlg.FileName = cleanName;
                if (dlg.ShowDialog(owner) != DialogResult.OK)
                {
                    return new Dictionary<string, object> { { "ok", false } };
                }
                File.WriteAllBytes(dlg.FileName, bytes);
                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "filePath", dlg.FileName },
                };
            }
        }

        public Dictionary<string, object> ExportBackup(IWin32Window owner)
        {
            using (var dlg = new SaveFileDialog())
            {
                dlg.Title = "Export Velora Backup";
                dlg.Filter = "JSON|*.json";
                dlg.DefaultExt = "json";
                dlg.AddExtension = true;
                dlg.FileName = "velora-backup.json";
                if (dlg.ShowDialog(owner) != DialogResult.OK)
                {
                    return new Dictionary<string, object> { { "ok", false } };
                }
                string settings = ReadJsonRaw("settings.json", "{}");
                // Strip Navidrome plaintext password from exported backups
                try
                {
                    var ser = new System.Web.Script.Serialization.JavaScriptSerializer();
                    ser.MaxJsonLength = int.MaxValue;
                    var dict = ser.Deserialize<Dictionary<string, object>>(settings);
                    if (dict != null && dict.ContainsKey("navidrome") && dict["navidrome"] is Dictionary<string, object>)
                    {
                        var nav = (Dictionary<string, object>)dict["navidrome"];
                        nav["password"] = "";
                        settings = ser.Serialize(dict);
                    }
                }
                catch { }
                string stats = ReadJsonRaw("stats.json", "{}");
                string merged = "{\"version\":2,\"settings\":" + settings + ",\"stats\":" + stats + "}";
                File.WriteAllText(dlg.FileName, merged, new UTF8Encoding(false));
                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "filePath", dlg.FileName },
                };
            }
        }

        public string ImportBackupRaw(IWin32Window owner)
        {
            using (var dlg = new OpenFileDialog())
            {
                dlg.Title = "Import Velora Backup";
                dlg.Filter = "JSON|*.json";
                if (dlg.ShowDialog(owner) != DialogResult.OK) return null;
                var info = new FileInfo(dlg.FileName);
                if (info.Length > 20 * 1024 * 1024) return null;
                return File.ReadAllText(dlg.FileName, Encoding.UTF8);
            }
        }

        public Dictionary<string, object> SaveTextFile(IWin32Window owner, string content, string suggestedName, string filter)
        {
            string cleanName = Path.GetFileName(suggestedName ?? "");
            if (string.IsNullOrWhiteSpace(cleanName)) cleanName = "subtitles.srt";
            string ext = Path.GetExtension(cleanName);
            if (string.IsNullOrEmpty(ext) || !AllowedSaveTextExts.Contains(ext))
            {
                cleanName = Path.GetFileNameWithoutExtension(cleanName) + ".srt";
                ext = ".srt";
            }
            string safeFilter = ext.Equals(".vtt", StringComparison.OrdinalIgnoreCase)
                ? "WebVTT Subtitles|*.vtt|Text file|*.txt"
                : ext.Equals(".json", StringComparison.OrdinalIgnoreCase)
                    ? "JSON File|*.json|Text file|*.txt"
                    : ext.Equals(".lrc", StringComparison.OrdinalIgnoreCase)
                        ? "Lyrics File|*.lrc|Text file|*.txt"
                        : "SRT Subtitles|*.srt|Text file|*.txt";

            using (var dlg = new SaveFileDialog())
            {
                dlg.Title = "Save File — Velora";
                dlg.Filter = safeFilter;
                dlg.DefaultExt = ext.TrimStart('.');
                dlg.AddExtension = true;
                dlg.FileName = cleanName;
                if (dlg.ShowDialog(owner) != DialogResult.OK)
                {
                    return new Dictionary<string, object> { { "ok", false } };
                }
                string chosenExt = Path.GetExtension(dlg.FileName);
                if (!AllowedSaveTextExts.Contains(chosenExt))
                {
                    return new Dictionary<string, object> { { "ok", false }, { "error", "Unsupported file extension" } };
                }
                File.WriteAllText(dlg.FileName, content ?? "", new UTF8Encoding(false));
                return new Dictionary<string, object> { { "ok", true }, { "filePath", dlg.FileName } };
            }
        }

        public Dictionary<string, object> PickMusicFolder(IWin32Window owner)
        {
            using (var dlg = new FolderBrowserDialog())
            {
                dlg.Description = "Select a music folder for Velora";
                dlg.ShowNewFolderButton = false;
                if (dlg.ShowDialog(owner) != DialogResult.OK || string.IsNullOrWhiteSpace(dlg.SelectedPath))
                {
                    return new Dictionary<string, object> { { "ok", false } };
                }
                return new Dictionary<string, object> { { "ok", true }, { "path", dlg.SelectedPath } };
            }
        }

        public List<Dictionary<string, object>> ScanMusicFolders(List<string> folders)
        {
            var results = new List<Dictionary<string, object>>();
            if (folders == null || folders.Count == 0) return results;
            var exts = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                ".mp3", ".flac", ".wav", ".ogg", ".m4a", ".aac", ".opus"
            };
            const int MaxFiles = 5000;
            const int MaxFolders = 32;
            const int MaxStack = 1024;
            var visitedDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            int folderLimit = Math.Min(folders.Count, MaxFolders);
            for (int fi = 0; fi < folderLimit; fi++)
            {
                string root = folders[fi];
                if (string.IsNullOrWhiteSpace(root) || !Directory.Exists(root)) continue;
                string rootFull;
                try { rootFull = Path.GetFullPath(root); } catch { continue; }
                var stack = new Stack<string>();
                stack.Push(rootFull);
                visitedDirs.Add(rootFull);
                while (stack.Count > 0 && results.Count < MaxFiles)
                {
                    string cur = stack.Pop();
                    try
                    {
                        foreach (string sub in Directory.GetDirectories(cur))
                        {
                            if (stack.Count >= MaxStack) break;
                            string dName = Path.GetFileName(sub);
                            if (dName.StartsWith(".")) continue;
                            try
                            {
                                if ((File.GetAttributes(sub) & FileAttributes.ReparsePoint) != 0) continue;
                                string subFull = Path.GetFullPath(sub);
                                if (!visitedDirs.Add(subFull)) continue;
                                stack.Push(subFull);
                            }
                            catch { }
                        }
                        foreach (string file in Directory.GetFiles(cur))
                        {
                            if (results.Count >= MaxFiles) break;
                            string ext = Path.GetExtension(file);
                            if (!exts.Contains(ext)) continue;
                            string title = null;
                            string artist = null;
                            string album = null;
                            try
                            {
                                if (string.Equals(ext, ".mp3", StringComparison.OrdinalIgnoreCase))
                                    ReadId3v2Tags(file, out title, out artist, out album);
                                else if (string.Equals(ext, ".flac", StringComparison.OrdinalIgnoreCase))
                                    ReadFlacVorbisTags(file, out title, out artist, out album);
                            }
                            catch { }

                            string baseName = Path.GetFileNameWithoutExtension(file);
                            if (string.IsNullOrWhiteSpace(title))
                            {
                                int dash = baseName.IndexOf(" - ", StringComparison.Ordinal);
                                if (dash > 0 && dash < baseName.Length - 3)
                                {
                                    if (string.IsNullOrWhiteSpace(artist)) artist = baseName.Substring(0, dash).Trim();
                                    title = baseName.Substring(dash + 3).Trim();
                                }
                                else
                                {
                                    title = baseName;
                                }
                            }
                            if (string.IsNullOrWhiteSpace(artist)) artist = "Local Artist";
                            string rel = file.Substring(root.TrimEnd('\\', '/').Length).TrimStart('\\', '/').Replace('\\', '/');
                            long sz = 0;
                            try { sz = new FileInfo(file).Length; } catch { }
                            results.Add(new Dictionary<string, object>
                            {
                                { "folderIndex", fi },
                                { "relPath", rel },
                                { "title", title },
                                { "artist", artist },
                                { "album", album ?? "" },
                                { "format", ext.TrimStart('.').ToUpperInvariant() },
                                { "sizeBytes", sz },
                            });
                        }
                    }
                    catch { }
                }
            }
            return results;
        }

        private static void ReadId3v2Tags(string path, out string title, out string artist, out string album)
        {
            title = null; artist = null; album = null;
            using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                if (fs.Length < 10) return;
                byte[] hdr = new byte[10];
                if (fs.Read(hdr, 0, 10) != 10) return;
                if (hdr[0] != 'I' || hdr[1] != 'D' || hdr[2] != '3') return;
                int ver = hdr[3];
                if (ver < 3 || ver > 4) return;
                byte flags = hdr[5];
                if ((flags & 0x80) != 0) return; // Skip unsynchronised tags safely
                int tagSize = ((hdr[6] & 0x7F) << 21) | ((hdr[7] & 0x7F) << 14) | ((hdr[8] & 0x7F) << 7) | (hdr[9] & 0x7F);
                int readLen = Math.Min(Math.Max(0, tagSize), 262144);
                byte[] buf = new byte[readLen];
                int got = fs.Read(buf, 0, readLen);
                int pos = 0;
                if ((flags & 0x40) != 0)
                {
                    if (got < 4) return;
                    int extSize = ver == 4
                        ? ((buf[0] & 0x7F) << 21) | ((buf[1] & 0x7F) << 14) | ((buf[2] & 0x7F) << 7) | (buf[3] & 0x7F)
                        : (buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3];
                    int skip = ver == 4 ? extSize : extSize + 4;
                    if (skip < 0 || skip > got) return;
                    pos = skip;
                }
                while (pos <= got - 10)
                {
                    if (buf[pos] == 0) break;
                    string frameId = Encoding.ASCII.GetString(buf, pos, 4);
                    int fSize;
                    if (ver == 4)
                        fSize = ((buf[pos + 4] & 0x7F) << 21) | ((buf[pos + 5] & 0x7F) << 14) | ((buf[pos + 6] & 0x7F) << 7) | (buf[pos + 7] & 0x7F);
                    else
                        fSize = (buf[pos + 4] << 24) | (buf[pos + 5] << 16) | (buf[pos + 6] << 8) | buf[pos + 7];
                    pos += 10;
                    if (fSize <= 0 || fSize > got - pos) break;
                    if (frameId == "TIT2" || frameId == "TPE1" || frameId == "TALB")
                    {
                        string val = DecodeId3String(buf, pos, fSize);
                        if (!string.IsNullOrWhiteSpace(val))
                        {
                            if (frameId == "TIT2") title = val;
                            else if (frameId == "TPE1") artist = val;
                            else if (frameId == "TALB") album = val;
                        }
                    }
                    pos += fSize;
                    if (title != null && artist != null && album != null) break;
                }
            }
        }

        private static string DecodeId3String(byte[] buf, int offset, int len)
        {
            if (len < 2) return "";
            byte enc = buf[offset];
            int start = offset + 1;
            int count = len - 1;
            string s;
            if (enc == 0) s = Encoding.GetEncoding(28591).GetString(buf, start, count);
            else if (enc == 1)
            {
                if (count >= 2 && buf[start] == 0xFF && buf[start + 1] == 0xFE)
                    s = Encoding.Unicode.GetString(buf, start + 2, count - 2);
                else if (count >= 2 && buf[start] == 0xFE && buf[start + 1] == 0xFF)
                    s = Encoding.BigEndianUnicode.GetString(buf, start + 2, count - 2);
                else
                    s = Encoding.Unicode.GetString(buf, start, count);
            }
            else if (enc == 2) s = Encoding.BigEndianUnicode.GetString(buf, start, count);
            else s = Encoding.UTF8.GetString(buf, start, count);
            return s.Trim('\0', ' ', '\r', '\n');
        }

        private static void ReadFlacVorbisTags(string path, out string title, out string artist, out string album)
        {
            title = null; artist = null; album = null;
            using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                byte[] magic = new byte[4];
                if (fs.Read(magic, 0, 4) != 4) return;
                if (magic[0] != 'f' || magic[1] != 'L' || magic[2] != 'a' || magic[3] != 'C') return;
                while (fs.Position + 4 <= fs.Length)
                {
                    byte[] bh = new byte[4];
                    if (fs.Read(bh, 0, 4) != 4) break;
                    bool isLast = (bh[0] & 0x80) != 0;
                    int type = bh[0] & 0x7F;
                    int bLen = (bh[1] << 16) | (bh[2] << 8) | bh[3];
                    if (type == 4 && bLen > 8 && bLen < 262144)
                    {
                        byte[] vc = new byte[bLen];
                        int got = fs.Read(vc, 0, bLen);
                        int p = 0;
                        if (got < 4) break;
                        int vLen = BitConverter.ToInt32(vc, p);
                        p += 4;
                        if (vLen < 0 || vLen > got - p) break;
                        p += vLen;
                        if (got - p < 4) break;
                        int cCount = BitConverter.ToInt32(vc, p);
                        p += 4;
                        if (cCount < 0 || cCount > (got - p) / 4) break;
                        for (int i = 0; i < cCount && got - p >= 4; i++)
                        {
                            int sLen = BitConverter.ToInt32(vc, p);
                            p += 4;
                            if (sLen < 0 || sLen > got - p) break;
                            string entry = Encoding.UTF8.GetString(vc, p, sLen);
                            p += sLen;
                            int eq = entry.IndexOf('=');
                            if (eq <= 0) continue;
                            string k = entry.Substring(0, eq).ToUpperInvariant();
                            string v = entry.Substring(eq + 1).Trim();
                            if (k == "TITLE" && title == null) title = v;
                            else if (k == "ARTIST" && artist == null) artist = v;
                            else if (k == "ALBUM" && album == null) album = v;
                        }
                        break;
                    }
                    else
                    {
                        fs.Seek(bLen, SeekOrigin.Current);
                    }
                    if (isLast) break;
                }
            }
        }
    }
}
