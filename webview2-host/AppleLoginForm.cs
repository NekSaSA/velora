using System;
using System.Collections.Generic;
using System.Drawing;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SonoraHost
{
    internal sealed class AppleLoginForm : Form
    {
        private readonly CoreWebView2Environment _env;
        private readonly WebView2 _appleWebView;
        private readonly bool _ownsWebView;
        private readonly Control _originalParent;
        private readonly Point _originalLocation;
        private readonly Size _originalSize;
        private readonly List<Form> _popups = new List<Form>();
        private readonly EventHandler<CoreWebView2NewWindowRequestedEventArgs> _newWinHandler;
        private readonly Font _hintFont;
        private readonly Font _btnFont;
        private readonly Timer _cookieTimer;
        private readonly string _initialUrl;
        private string _initialTokenValue = "";
        private bool _cookieCheckBusy;
        private bool _restored;

        // Dedicated shared-environment constructor (avoids WinForms WebView2 reparenting blank surface bug)
        public AppleLoginForm(
            CoreWebView2Environment env,
            string initialUrl,
            Icon appIcon,
            string title,
            string hintText = null
        )
        {
            _env = env;
            _ownsWebView = true;
            _initialUrl = string.IsNullOrEmpty(initialUrl) ? "https://music.apple.com/" : initialUrl;

            Text = string.IsNullOrEmpty(title) ? "Вход в Apple Music" : title;
            Size = new Size(980, 740);
            MinimumSize = new Size(720, 560);
            StartPosition = FormStartPosition.CenterParent;
            BackColor = Color.FromArgb(18, 18, 22);
            ForeColor = Color.White;
            if (appIcon != null) Icon = appIcon;

            _hintFont = new Font("Segoe UI", 9.5f, FontStyle.Regular);
            _btnFont = new Font("Segoe UI", 8.5f, FontStyle.Regular);

            var topBar = new Panel
            {
                Dock = DockStyle.Top,
                Height = 38,
                BackColor = Color.FromArgb(26, 26, 32),
                Padding = new Padding(12, 0, 10, 0),
            };

            var reloadBtn = new Button
            {
                Text = "Обновить",
                Dock = DockStyle.Right,
                Width = 92,
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(42, 42, 52),
                ForeColor = Color.FromArgb(235, 235, 242),
                Font = _btnFont,
                Cursor = Cursors.Hand,
                Margin = new Padding(0, 6, 0, 6),
            };
            reloadBtn.FlatAppearance.BorderSize = 0;

            var hint = new Label
            {
                Text = string.IsNullOrEmpty(hintText)
                    ? "Sign in below — this window closes automatically once signed in."
                    : hintText,
                Dock = DockStyle.Fill,
                TextAlign = ContentAlignment.MiddleLeft,
                BackColor = Color.FromArgb(26, 26, 32),
                ForeColor = Color.FromArgb(220, 220, 228),
                Font = _hintFont,
            };

            topBar.Controls.Add(hint);
            topBar.Controls.Add(reloadBtn);

            _appleWebView = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = Color.FromArgb(18, 18, 22),
            };

            Controls.Add(_appleWebView);
            Controls.Add(topBar);

            _newWinHandler = OnNewWindowRequested;

            reloadBtn.Click += (s, e) =>
            {
                try
                {
                    if (_appleWebView != null && !_appleWebView.IsDisposed && _appleWebView.CoreWebView2 != null)
                    {
                        _appleWebView.CoreWebView2.Reload();
                    }
                }
                catch { }
            };

            _cookieTimer = new Timer();
            _cookieTimer.Interval = 1500;
            _cookieTimer.Tick += async (s, e) => await CheckAppleSessionCookieAsync();

            Shown += async (s, e) =>
            {
                NativeWin32.ApplyDarkFrame(Handle, true);
                try
                {
                    if (_env == null || IsDisposed || _appleWebView == null || _appleWebView.IsDisposed) return;
                    await _appleWebView.EnsureCoreWebView2Async(_env);
                    if (IsDisposed || _restored || _appleWebView.IsDisposed || _appleWebView.CoreWebView2 == null) return;
                    var core = _appleWebView.CoreWebView2;
                    core.Settings.AreDefaultContextMenusEnabled = true;
                    core.Settings.IsStatusBarEnabled = false;
                    core.NewWindowRequested += _newWinHandler;
                    core.NavigationCompleted += async (ns, ne) =>
                    {
                        await CheckAppleSessionCookieAsync();
                    };
                    // Baseline any pre-existing/stale media-user-token so we only auto-close on a new sign-in
                    try
                    {
                        var existing = await core.CookieManager.GetCookiesAsync("https://music.apple.com");
                        if (existing != null)
                        {
                            for (int i = 0; i < existing.Count; i++)
                            {
                                var ec = existing[i];
                                if (ec != null &&
                                    string.Equals(ec.Name, "media-user-token", StringComparison.OrdinalIgnoreCase) &&
                                    !string.IsNullOrWhiteSpace(ec.Value))
                                {
                                    _initialTokenValue = ec.Value;
                                    break;
                                }
                            }
                        }
                    }
                    catch { }
                    if (IsDisposed || _restored || _appleWebView.IsDisposed || _appleWebView.CoreWebView2 == null) return;
                    core.Navigate(_initialUrl);
                    if (!IsDisposed && !_restored)
                    {
                        _cookieTimer.Start();
                    }
                }
                catch
                {
                    try
                    {
                        hint.Text = "Не удалось открыть окно входа. Нажмите «Обновить» или попробуйте снова.";
                    }
                    catch { }
                }
            };

            FormClosing += (s, e) => RestoreWebView();
        }

        // Existing reparenting constructor (used by YTM/YouTube consent dialogs)
        public AppleLoginForm(
            CoreWebView2Environment env,
            WebView2 appleWebView,
            Control originalParent,
            Icon appIcon,
            string title,
            string hintText = null
        )
        {
            _env = env;
            _appleWebView = appleWebView;
            _ownsWebView = false;
            _originalParent = originalParent;
            _originalLocation = appleWebView.Location;
            _originalSize = appleWebView.Size;

            Text = string.IsNullOrEmpty(title) ? "Вход в Apple Music" : title;
            Size = new Size(980, 740);
            MinimumSize = new Size(720, 560);
            StartPosition = FormStartPosition.CenterParent;
            BackColor = Color.FromArgb(18, 18, 22);
            ForeColor = Color.White;
            if (appIcon != null) Icon = appIcon;

            _hintFont = new Font("Segoe UI", 9.5f, FontStyle.Regular);
            var hint = new Label
            {
                Text = string.IsNullOrEmpty(hintText)
                    ? "Sign in below — this window closes automatically once signed in."
                    : hintText,
                Dock = DockStyle.Top,
                Height = 36,
                TextAlign = ContentAlignment.MiddleCenter,
                BackColor = Color.FromArgb(26, 26, 32),
                ForeColor = Color.FromArgb(220, 220, 228),
                Font = _hintFont,
            };
            Controls.Add(hint);

            _newWinHandler = OnNewWindowRequested;
            if (_appleWebView.CoreWebView2 != null)
            {
                _appleWebView.CoreWebView2.NewWindowRequested += _newWinHandler;
            }

            // Reparent the live WebView2 right into this modal so session & engine stay unified
            _appleWebView.Dock = DockStyle.Fill;
            _appleWebView.Visible = true;
            Controls.Add(_appleWebView);
            _appleWebView.BringToFront();

            Shown += (s, e) =>
            {
                NativeWin32.ApplyDarkFrame(Handle, true);
                try
                {
                    PerformLayout();
                    if (_appleWebView != null && !_appleWebView.IsDisposed)
                    {
                        _appleWebView.Invalidate();
                        _appleWebView.Update();
                    }
                }
                catch { }
            };
            FormClosing += (s, e) => RestoreWebView();
        }

        private async System.Threading.Tasks.Task CheckAppleSessionCookieAsync()
        {
            if (!_ownsWebView || _cookieCheckBusy || _restored || IsDisposed) return;
            if (_appleWebView == null || _appleWebView.IsDisposed || _appleWebView.CoreWebView2 == null) return;
            _cookieCheckBusy = true;
            try
            {
                var cookies = await _appleWebView.CoreWebView2.CookieManager.GetCookiesAsync("https://music.apple.com");
                if (cookies != null)
                {
                    for (int i = 0; i < cookies.Count; i++)
                    {
                        var c = cookies[i];
                        if (c != null &&
                            string.Equals(c.Name, "media-user-token", StringComparison.OrdinalIgnoreCase) &&
                            !string.IsNullOrWhiteSpace(c.Value) &&
                            !string.Equals(c.Value, _initialTokenValue, StringComparison.Ordinal) &&
                            (c.IsSession || c.Expires > DateTime.UtcNow))
                        {
                            try { _cookieTimer.Stop(); } catch { }
                            if (!IsDisposed && !_restored)
                            {
                                Close();
                            }
                            return;
                        }
                    }
                }
            }
            catch { }
            finally
            {
                _cookieCheckBusy = false;
            }
        }

        private async void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            string uriStr = e.Uri ?? "";
            bool allowed = false;
            if (string.IsNullOrEmpty(uriStr) ||
                uriStr.Equals("about:blank", StringComparison.OrdinalIgnoreCase))
            {
                // Apple Music Sign-In calls window.open("", ...) / about:blank before redirecting to idmsa.apple.com
                allowed = true;
            }
            else
            {
                Uri target;
                if (Uri.TryCreate(uriStr, UriKind.Absolute, out target) &&
                    (target.Scheme == "https" || target.Scheme == "about"))
                {
                    allowed = true;
                }
            }

            if (!allowed)
            {
                e.Handled = true;
                return;
            }

            // Keep OAuth / 2FA popup inside a child WebView2 sharing the SAME environment
            var deferral = e.GetDeferral();
            Form popupForm = null;
            try
            {
                popupForm = new Form
                {
                    Text = Text,
                    Size = new Size(560, 680),
                    StartPosition = FormStartPosition.CenterParent,
                    BackColor = Color.FromArgb(20, 20, 24),
                    Icon = Icon,
                };
                var popupWv = new WebView2
                {
                    Dock = DockStyle.Fill,
                    DefaultBackgroundColor = Color.FromArgb(20, 20, 24),
                };
                popupForm.Controls.Add(popupWv);
                _popups.Add(popupForm);

                popupForm.Shown += (s, ev) => NativeWin32.ApplyDarkFrame(popupForm.Handle, true);
                popupForm.FormClosed += (s, ev) => _popups.Remove(popupForm);

                await popupWv.EnsureCoreWebView2Async(_env);
                if (IsDisposed || _restored || popupForm.IsDisposed)
                {
                    popupForm.Dispose();
                    e.Handled = true;
                    return;
                }
                popupWv.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
                popupWv.CoreWebView2.NewWindowRequested += (s, ev) =>
                {
                    ev.Handled = true;
                    NativeWin32.OpenExternal(ev.Uri);
                };
                popupWv.CoreWebView2.WindowCloseRequested += (s, ev) =>
                {
                    if (!popupForm.IsDisposed) popupForm.Close();
                };
                popupForm.Show(this);
                e.NewWindow = popupWv.CoreWebView2;
                e.Handled = true;
            }
            catch
            {
                if (popupForm != null && !popupForm.IsDisposed) try { popupForm.Dispose(); } catch { }
                e.Handled = true;
            }
            finally
            {
                deferral.Complete();
            }
        }

        public void RestoreWebView()
        {
            if (_restored) return;
            _restored = true;

            try
            {
                if (_cookieTimer != null)
                {
                    _cookieTimer.Stop();
                    _cookieTimer.Dispose();
                }
            }
            catch { }

            try
            {
                if (_appleWebView != null && !_appleWebView.IsDisposed && _appleWebView.CoreWebView2 != null)
                {
                    _appleWebView.CoreWebView2.NewWindowRequested -= _newWinHandler;
                }
            }
            catch { }

            foreach (var p in _popups.ToArray())
            {
                try { if (!p.IsDisposed) p.Close(); } catch { }
            }
            _popups.Clear();

            if (_ownsWebView)
            {
                try
                {
                    if (_appleWebView != null && !_appleWebView.IsDisposed)
                    {
                        _appleWebView.Dispose();
                    }
                }
                catch { }
            }
            else
            {
                try
                {
                    if (_originalParent != null && !_originalParent.IsDisposed && _appleWebView != null && !_appleWebView.IsDisposed)
                    {
                        _appleWebView.Dock = DockStyle.None;
                        _appleWebView.Location = _originalLocation;
                        _appleWebView.Size = _originalSize.Width > 0 && _originalSize.Height > 0 ? _originalSize : new Size(480, 320);
                        _appleWebView.Visible = true;
                        _originalParent.Controls.Add(_appleWebView);
                        _appleWebView.SendToBack();
                    }
                }
                catch { }
            }

            try { if (_hintFont != null) _hintFont.Dispose(); } catch { }
            try { if (_btnFont != null) _btnFont.Dispose(); } catch { }
        }
    }
}
