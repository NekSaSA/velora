using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace SonoraHost
{
    internal sealed class StorageManager
    {
        public readonly string DataDir;
        private readonly HttpClient _http;
        private readonly object _fileLock = new object();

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
                AutomaticDecompression = System.Net.DecompressionMethods.GZip | System.Net.DecompressionMethods.Deflate,
            };
            _http = new HttpClient(handler);
            _http.Timeout = TimeSpan.FromSeconds(12);
            _http.DefaultRequestHeaders.TryAddWithoutValidation(
                "User-Agent",
                "VeloraDesktop/3.0 (Windows WebView2)"
            );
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
                string tmp = path + ".tmp";
                File.WriteAllText(tmp, json ?? "{}", Encoding.UTF8);
                if (File.Exists(path)) File.Delete(path);
                File.Move(tmp, path);
            }
        }

        public async Task<Dictionary<string, object>> HttpFetchAsync(string url, int timeoutMs)
        {
            if (string.IsNullOrWhiteSpace(url)) throw new ArgumentException("Empty URL");
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || (uri.Scheme != "https" && uri.Scheme != "http"))
            {
                throw new ArgumentException("Unsupported URL scheme");
            }

            using (var cts = new System.Threading.CancellationTokenSource(timeoutMs > 0 ? timeoutMs : 8000))
            using (var resp = await _http.GetAsync(uri, cts.Token).ConfigureAwait(false))
            {
                string body = await resp.Content.ReadAsStringAsync().ConfigureAwait(false);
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
                using (var resp = await _http.GetAsync(uri).ConfigureAwait(false))
                {
                    if (!resp.IsSuccessStatusCode) return null;
                    byte[] bytes = await resp.Content.ReadAsByteArrayAsync().ConfigureAwait(false);
                    string ct = resp.Content.Headers.ContentType != null
                        ? resp.Content.Headers.ContentType.MediaType
                        : "image/jpeg";
                    if (string.IsNullOrEmpty(ct)) ct = "image/jpeg";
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
            if (string.IsNullOrEmpty(dataUrl))
            {
                return new Dictionary<string, object> { { "ok", false }, { "error", "Empty image data" } };
            }
            using (var dlg = new SaveFileDialog())
            {
                dlg.Title = "Сохранить карточку-цитату";
                dlg.Filter = "PNG изображение|*.png";
                dlg.FileName = string.IsNullOrWhiteSpace(suggestedName) ? "velora-quote.png" : suggestedName;
                if (dlg.ShowDialog(owner) != DialogResult.OK)
                {
                    return new Dictionary<string, object> { { "ok", false } };
                }
                int comma = dataUrl.IndexOf(',');
                string b64 = comma >= 0 ? dataUrl.Substring(comma + 1) : dataUrl;
                byte[] bytes = Convert.FromBase64String(b64);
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
                dlg.Title = "Экспорт резервной копии Velora";
                dlg.Filter = "JSON|*.json";
                dlg.FileName = "velora-backup.json";
                if (dlg.ShowDialog(owner) != DialogResult.OK)
                {
                    return new Dictionary<string, object> { { "ok", false } };
                }
                string settings = ReadJsonRaw("settings.json", "{}");
                string stats = ReadJsonRaw("stats.json", "{}");
                string merged = "{\"version\":2,\"settings\":" + settings + ",\"stats\":" + stats + "}";
                File.WriteAllText(dlg.FileName, merged, Encoding.UTF8);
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
                dlg.Title = "Импорт резервной копии Velora";
                dlg.Filter = "JSON|*.json";
                if (dlg.ShowDialog(owner) != DialogResult.OK) return null;
                return File.ReadAllText(dlg.FileName, Encoding.UTF8);
            }
        }

        public Dictionary<string, object> SaveTextFile(IWin32Window owner, string content, string suggestedName, string filter)
        {
            using (var dlg = new SaveFileDialog())
            {
                dlg.Title = "Save File — Velora";
                dlg.Filter = string.IsNullOrWhiteSpace(filter) ? "SRT Subtitles|*.srt|All files|*.*" : filter;
                dlg.FileName = string.IsNullOrWhiteSpace(suggestedName) ? "subtitles.srt" : suggestedName;
                if (dlg.ShowDialog(owner) != DialogResult.OK)
                {
                    return new Dictionary<string, object> { { "ok", false } };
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

            for (int fi = 0; fi < folders.Count; fi++)
            {
                string root = folders[fi];
                if (string.IsNullOrWhiteSpace(root) || !Directory.Exists(root)) continue;
                var stack = new Stack<string>();
                stack.Push(root);
                while (stack.Count > 0 && results.Count < MaxFiles)
                {
                    string cur = stack.Pop();
                    try
                    {
                        foreach (string sub in Directory.GetDirectories(cur))
                        {
                            string dName = Path.GetFileName(sub);
                            if (dName.StartsWith(".")) continue;
                            stack.Push(sub);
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
                int tagSize = ((hdr[6] & 0x7F) << 21) | ((hdr[7] & 0x7F) << 14) | ((hdr[8] & 0x7F) << 7) | (hdr[9] & 0x7F);
                int readLen = Math.Min(tagSize, 262144);
                byte[] buf = new byte[readLen];
                int got = fs.Read(buf, 0, readLen);
                int pos = 0;
                while (pos + 10 <= got)
                {
                    if (buf[pos] == 0) break;
                    string frameId = Encoding.ASCII.GetString(buf, pos, 4);
                    int fSize;
                    if (ver == 4)
                        fSize = ((buf[pos + 4] & 0x7F) << 21) | ((buf[pos + 5] & 0x7F) << 14) | ((buf[pos + 6] & 0x7F) << 7) | (buf[pos + 7] & 0x7F);
                    else
                        fSize = (buf[pos + 4] << 24) | (buf[pos + 5] << 16) | (buf[pos + 6] << 8) | buf[pos + 7];
                    pos += 10;
                    if (fSize <= 0 || pos + fSize > got) break;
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
                        if (p + 4 > got) break;
                        int vLen = BitConverter.ToInt32(vc, p); p += 4 + Math.Max(0, vLen);
                        if (p + 4 > got) break;
                        int cCount = BitConverter.ToInt32(vc, p); p += 4;
                        for (int i = 0; i < cCount && p + 4 <= got; i++)
                        {
                            int sLen = BitConverter.ToInt32(vc, p); p += 4;
                            if (sLen < 0 || p + sLen > got) break;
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
