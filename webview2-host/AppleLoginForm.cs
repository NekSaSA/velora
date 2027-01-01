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
        private readonly Control _originalParent;
        private readonly Point _originalLocation;
        private readonly Size _originalSize;
        private readonly List<Form> _popups = new List<Form>();
        private readonly EventHandler<CoreWebView2NewWindowRequestedEventArgs> _newWinHandler;
        private readonly Font _hintFont;
        private bool _restored;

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

            // Reparent the live Apple WebView2 right into this modal so session & MusicKit stay unified
            _appleWebView.Dock = DockStyle.Fill;
            _appleWebView.Visible = true;
            Controls.Add(_appleWebView);
            _appleWebView.BringToFront();

            Shown += (s, e) => NativeWin32.ApplyDarkFrame(Handle, true);
            FormClosing += (s, e) => RestoreWebView();
        }

        private async void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            Uri target;
            if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out target) ||
                (target.Scheme != "https" && target.Scheme != "about"))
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
                if (_appleWebView.CoreWebView2 != null)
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

            try
            {
                if (_originalParent != null && !_originalParent.IsDisposed && !_appleWebView.IsDisposed)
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
            try { _hintFont.Dispose(); } catch { }
        }
    }
}
