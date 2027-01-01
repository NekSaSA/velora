using System;
using System.Collections.Generic;
using System.Drawing;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SonoraHost
{
    internal sealed class MiniPlayerForm : Form
    {
        private readonly WebView2 _webView;
        private readonly Action<string, object> _onCommand;
        private readonly Action<int, int> _onPositionChanged;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();
        private bool _initialized;
        private string _pendingStateJson;
        private string _mode = "artwork";

        public MiniPlayerForm(
            CoreWebView2Environment env,
            string wwwDir,
            Icon appIcon,
            Point? savedPos,
            string initialMode,
            Action<string, object> onCommand,
            Action<int, int> onPositionChanged
        )
        {
            _onCommand = onCommand;
            _onPositionChanged = onPositionChanged;
            _mode = initialMode == "compact" ? "compact" : "artwork";

            FormBorderStyle = FormBorderStyle.None;
            TopMost = true;
            ShowInTaskbar = false;
            BackColor = Color.FromArgb(18, 18, 22);
            Size = _mode == "compact" ? new Size(340, 96) : new Size(300, 348);
            if (appIcon != null) Icon = appIcon;

            if (savedPos.HasValue)
            {
                StartPosition = FormStartPosition.Manual;
                Location = ClampToScreen(savedPos.Value, Size);
            }
            else
            {
                var area = Screen.PrimaryScreen.WorkingArea;
                StartPosition = FormStartPosition.Manual;
                Location = new Point(area.Right - Width - 24, area.Bottom - Height - 24);
            }

            _webView = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = Color.FromArgb(18, 18, 22),
            };
            Controls.Add(_webView);

            Shown += async (s, e) =>
            {
                ApplyRoundedCorners();
                NativeWin32.ApplyDarkFrame(Handle, true);
                NativeWin32.ExtendShadow(Handle);
                await InitAsync(env, wwwDir);
            };
            Move += (s, e) =>
            {
                if (Visible && _onPositionChanged != null)
                {
                    _onPositionChanged(Left, Top);
                }
            };
        }

        private async System.Threading.Tasks.Task InitAsync(CoreWebView2Environment env, string wwwDir)
        {
            try
            {
                await _webView.EnsureCoreWebView2Async(env);
                var core = _webView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.SetVirtualHostNameToFolderMapping(
                    "velora.app",
                    wwwDir,
                    CoreWebView2HostResourceAccessKind.Allow
                );
                core.NavigationStarting += (s, e) =>
                {
                    if (string.IsNullOrEmpty(e.Uri) ||
                        (!e.Uri.StartsWith("https://velora.app/", StringComparison.OrdinalIgnoreCase) &&
                         !e.Uri.StartsWith("about:", StringComparison.OrdinalIgnoreCase)))
                    {
                        e.Cancel = true;
                    }
                };
                core.WebMessageReceived += OnWebMessage;
                core.NavigationCompleted += (s, e) =>
                {
                    _initialized = true;
                    if (!string.IsNullOrEmpty(_pendingStateJson))
                    {
                        PushStateRaw(_pendingStateJson);
                    }
                };
                core.Navigate("https://velora.app/mini.html");
            }
            catch { }
        }

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                if (e.Source == null || !e.Source.StartsWith("https://velora.app/", StringComparison.OrdinalIgnoreCase))
                {
                    return;
                }
                string raw = e.TryGetWebMessageAsString();
                if (string.IsNullOrEmpty(raw)) return;
                var msg = _json.Deserialize<Dictionary<string, object>>(raw);
                if (msg == null) return;
                string type = msg.ContainsKey("type") && msg["type"] != null ? msg["type"].ToString() : "";
                if (type == "startDrag")
                {
                    NativeWin32.StartWindowDrag(Handle);
                    return;
                }
                if (type == "setMode")
                {
                    string mode = msg.ContainsKey("mode") && msg["mode"] != null ? msg["mode"].ToString() : "artwork";
                    SetMode(mode);
                    return;
                }
                if (type == "close")
                {
                    Hide();
                    return;
                }
                if (type == "focusMain")
                {
                    if (_onCommand != null) _onCommand("focusMain", null);
                    return;
                }
                if (type == "command")
                {
                    string cmd = msg.ContainsKey("cmd") && msg["cmd"] != null ? msg["cmd"].ToString() : "";
                    object val = msg.ContainsKey("value") ? msg["value"] : null;
                    if (_onCommand != null && !string.IsNullOrEmpty(cmd)) _onCommand(cmd, val);
                }
            }
            catch { }
        }

        public void SetMode(string mode)
        {
            _mode = mode == "compact" ? "compact" : "artwork";
            Size = _mode == "compact" ? new Size(340, 96) : new Size(300, 348);
            ApplyRoundedCorners();
            if (_onCommand != null) _onCommand("saveMiniMode", _mode);
        }

        public void PushStateRaw(string stateJson)
        {
            string safe = string.IsNullOrWhiteSpace(stateJson) ? "{}" : stateJson.Trim();
            if (!safe.StartsWith("{") || !safe.EndsWith("}")) return;
            _pendingStateJson = safe;
            if (!_initialized || IsDisposed || _webView.CoreWebView2 == null) return;
            try
            {
                string envelope = "{\"event\":\"mini:state\",\"payload\":" + safe + "}";
                _webView.CoreWebView2.PostWebMessageAsJson(envelope);
            }
            catch { }
        }

        private void ApplyRoundedCorners()
        {
            if (NativeWin32.GetWindowsBuild() >= 22000)
            {
                NativeWin32.ApplyDarkFrame(Handle, true);
                return;
            }
            IntPtr rgn = NativeWin32.CreateRoundRectRgn(0, 0, Width + 1, Height + 1, 18, 18);
            var oldRegion = Region;
            Region = Region.FromHrgn(rgn);
            if (oldRegion != null) oldRegion.Dispose();
            NativeWin32.DeleteObject(rgn);
        }

        private static Point ClampToScreen(Point pt, Size size)
        {
            foreach (var scr in Screen.AllScreens)
            {
                var r = scr.WorkingArea;
                if (r.Contains(new Point(pt.X + size.Width / 2, pt.Y + size.Height / 2)))
                {
                    return pt;
                }
            }
            var primary = Screen.PrimaryScreen.WorkingArea;
            return new Point(primary.Right - size.Width - 24, primary.Bottom - size.Height - 24);
        }
    }
}
