using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO.Pipes;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace SonoraHost
{
    internal sealed class DiscordRpcClient : IDisposable
    {
        private const string ClientId = "1339158711906340924";
        private readonly object _lock = new object();
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();
        private NamedPipeClientStream _pipe;
        private bool _connected;
        private bool _disposed;
        private readonly Stopwatch _reconnectTimer = new Stopwatch();

        public void Update(Dictionary<string, object> payload)
        {
            if (_disposed || payload == null) return;
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    bool enabled = GetBool(payload, "enabled");
                    string title = GetString(payload, "title");
                    if (!enabled || string.IsNullOrEmpty(title))
                    {
                        Clear();
                        return;
                    }
                    if (!EnsureConnected()) return;

                    string artist = GetString(payload, "artist");
                    string thumb = GetString(payload, "thumbnail");
                    bool playing = GetBool(payload, "playing");
                    double durationSec = GetDouble(payload, "durationSec");
                    double currentTime = GetDouble(payload, "currentTime");

                    var activity = new Dictionary<string, object>
                    {
                        { "type", 2 },
                        { "details", Truncate(title, 120) },
                        { "state", string.IsNullOrEmpty(artist) ? "Velora" : Truncate(artist, 120) },
                        { "assets", new Dictionary<string, object>
                            {
                                { "large_image", string.IsNullOrEmpty(thumb) ? "Velora" : thumb },
                                { "large_text", playing ? "Velora" : "На паузе" },
                            }
                        }
                    };

                    if (playing && !double.IsNaN(durationSec) && !double.IsInfinity(durationSec) && durationSec > 0 &&
                        !double.IsNaN(currentTime) && !double.IsInfinity(currentTime) && currentTime >= 0)
                    {
                        long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                        long startMs = nowMs - (long)(currentTime * 1000.0);
                        long endMs = startMs + (long)(durationSec * 1000.0);
                        activity["timestamps"] = new Dictionary<string, object>
                        {
                            { "start", startMs },
                            { "end", endMs },
                        };
                    }

                    var frame = new Dictionary<string, object>
                    {
                        { "cmd", "SET_ACTIVITY" },
                        { "args", new Dictionary<string, object>
                            {
                                { "pid", Process.GetCurrentProcess().Id },
                                { "activity", activity },
                            }
                        },
                        { "nonce", Guid.NewGuid().ToString("N") },
                    };

                    SendFrame(1, _json.Serialize(frame));
                }
                catch
                {
                    ClosePipe();
                }
            });
        }

        private void Clear()
        {
            lock (_lock)
            {
                if (!_connected || _pipe == null) return;
                try
                {
                    var frame = new Dictionary<string, object>
                    {
                        { "cmd", "SET_ACTIVITY" },
                        { "args", new Dictionary<string, object>
                            {
                                { "pid", Process.GetCurrentProcess().Id },
                                { "activity", null },
                            }
                        },
                        { "nonce", Guid.NewGuid().ToString("N") },
                    };
                    SendFrameUnsafe(1, _json.Serialize(frame));
                }
                catch
                {
                    ClosePipeUnsafe();
                }
            }
        }

        private bool EnsureConnected()
        {
            lock (_lock)
            {
                if (_connected && _pipe != null && _pipe.IsConnected) return true;
                if (_reconnectTimer.IsRunning && _reconnectTimer.ElapsedMilliseconds < 15000) return false;
                _reconnectTimer.Restart();

                for (int i = 0; i < 10; i++)
                {
                    NamedPipeClientStream pipe = null;
                    try
                    {
                        pipe = new NamedPipeClientStream(".", "discord-ipc-" + i, PipeDirection.InOut);
                        pipe.Connect(120);
                        _pipe = pipe;
                        var handshake = _json.Serialize(new Dictionary<string, object>
                        {
                            { "v", 1 },
                            { "client_id", ClientId },
                        });
                        SendFrameUnsafe(0, handshake);
                        _connected = true;
                        StartDrainLoop(pipe);
                        return true;
                    }
                    catch
                    {
                        if (pipe != null) { try { pipe.Dispose(); } catch { } }
                        if (_pipe == pipe) _pipe = null;
                    }
                }
                return false;
            }
        }

        private void StartDrainLoop(NamedPipeClientStream pipe)
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                byte[] buf = new byte[4096];
                try
                {
                    while (!_disposed && pipe != null && pipe.IsConnected)
                    {
                        int n = pipe.Read(buf, 0, buf.Length);
                        if (n <= 0) break;
                    }
                }
                catch { }
            });
        }

        private void SendFrame(int opcode, string json)
        {
            lock (_lock)
            {
                SendFrameUnsafe(opcode, json);
            }
        }

        private void SendFrameUnsafe(int opcode, string json)
        {
            if (_pipe == null || !_pipe.IsConnected) return;
            byte[] payload = Encoding.UTF8.GetBytes(json);
            byte[] header = new byte[8];
            Buffer.BlockCopy(BitConverter.GetBytes(opcode), 0, header, 0, 4);
            Buffer.BlockCopy(BitConverter.GetBytes(payload.Length), 0, header, 4, 4);
            _pipe.Write(header, 0, 8);
            _pipe.Write(payload, 0, payload.Length);
            _pipe.Flush();
        }

        private void ClosePipe()
        {
            lock (_lock)
            {
                ClosePipeUnsafe();
            }
        }

        private void ClosePipeUnsafe()
        {
            _connected = false;
            if (_pipe != null)
            {
                try { _pipe.Dispose(); } catch { }
                _pipe = null;
            }
        }

        public void Dispose()
        {
            _disposed = true;
            ClosePipe();
        }

        private static string GetString(Dictionary<string, object> d, string k)
        {
            object v;
            return d.TryGetValue(k, out v) && v != null ? v.ToString() : "";
        }

        private static bool GetBool(Dictionary<string, object> d, string k)
        {
            object v;
            if (!d.TryGetValue(k, out v) || v == null) return false;
            if (v is bool) return (bool)v;
            bool b;
            return bool.TryParse(v.ToString(), out b) && b;
        }

        private static double GetDouble(Dictionary<string, object> d, string k)
        {
            object v;
            if (!d.TryGetValue(k, out v) || v == null) return 0;
            try { return Convert.ToDouble(v); } catch { return 0; }
        }

        private static string Truncate(string s, int max)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return s.Length <= max ? s : s.Substring(0, max - 1) + "…";
        }
    }
}
