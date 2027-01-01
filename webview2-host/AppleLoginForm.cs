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

            var hint = new Label
            {
                Text = string.IsNullOrEmpty(hintText)
                    ? "Войдите через Apple ID прямо ниже — после успешного входа это окно закроется автоматически."
                    : hintText,
                Dock = DockStyle.Top,
                Height = 36,
                TextAlign = ContentAlignment.MiddleCenter,
                BackColor = Color.FromArgb(26, 26, 32),
                ForeColor = Color.FromArgb(220, 220, 228),
                Font = new Font("Segoe UI", 9.5f, FontStyle.Regular),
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
            // Keep Apple ID / 2FA OAuth popup inside a child WebView2 sharing the SAME environment
            var deferral = e.GetDeferral();
            try
            {
                var popupForm = new Form
                {
                    Text = "Apple ID — Подтверждение входа",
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
                popupForm.Show(this);

                await popupWv.EnsureCoreWebView2Async(_env);
                popupWv.CoreWebView2.WindowCloseRequested += (s, ev) =>
                {
                    if (!popupForm.IsDisposed) popupForm.Close();
                };
                e.NewWindow = popupWv.CoreWebView2;
                e.Handled = true;
            }
            catch
            {
                e.Handled = false;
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
                    _appleWebView.Location = new Point(0, 0);
                    _appleWebView.Size = new Size(480, 320);
                    _appleWebView.Visible = true;
                    _originalParent.Controls.Add(_appleWebView);
                    _appleWebView.SendToBack();
                }
            }
            catch { }
        }
    }
}
