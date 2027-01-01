using System;
using System.Drawing;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;

namespace SonoraHost
{
    internal sealed class VideoPipForm : Form
    {
        private readonly WebView2 _videoView;
        private readonly Control _originalParent;
        private readonly Control _uiFrontControl;
        private readonly Label _titleLabel;
        private readonly Action _onReturnToApp;
        private readonly Action _onFullscreen;
        private bool _restored;

        public VideoPipForm(
            WebView2 videoView,
            Control originalParent,
            Control uiFrontControl,
            Icon appIcon,
            string title,
            Action onReturnToApp,
            Action onFullscreen = null
        )
        {
            _videoView = videoView;
            _originalParent = originalParent;
            _uiFrontControl = uiFrontControl;
            _onReturnToApp = onReturnToApp;
            _onFullscreen = onFullscreen;

            FormBorderStyle = FormBorderStyle.None;
            TopMost = true;
            ShowInTaskbar = true;
            Size = new Size(480, 302);
            MinimumSize = new Size(320, 212);
            BackColor = Color.FromArgb(14, 14, 18);
            ForeColor = Color.White;
            if (appIcon != null) Icon = appIcon;

            var area = Screen.PrimaryScreen.WorkingArea;
            StartPosition = FormStartPosition.Manual;
            Location = new Point(area.Right - Width - 24, area.Bottom - Height - 24);

            // Top slim 32px control bar sitting cleanly ABOVE video (zero overlap)
            var bar = new Panel
            {
                Dock = DockStyle.Top,
                Height = 32,
                BackColor = Color.FromArgb(20, 20, 24),
                Padding = new Padding(10, 0, 4, 0),
            };

            _titleLabel = new Label
            {
                Text = string.IsNullOrEmpty(title) ? "Velora — YouTube" : title,
                Dock = DockStyle.Fill,
                TextAlign = ContentAlignment.MiddleLeft,
                ForeColor = Color.FromArgb(232, 232, 240),
                Font = new Font("Segoe UI", 8.75f, FontStyle.Bold),
                AutoEllipsis = true,
            };
            _titleLabel.MouseDown += (s, e) =>
            {
                if (e.Button == MouseButtons.Left) NativeWin32.StartWindowDrag(Handle);
            };
            bar.MouseDown += (s, e) =>
            {
                if (e.Button == MouseButtons.Left) NativeWin32.StartWindowDrag(Handle);
            };

            var returnBtn = new Button
            {
                Text = "В окно",
                Dock = DockStyle.Right,
                Width = 64,
                FlatStyle = FlatStyle.Flat,
                ForeColor = Color.FromArgb(235, 235, 245),
                BackColor = Color.Transparent,
                Font = new Font("Segoe UI", 8.25f, FontStyle.Regular),
                Cursor = Cursors.Hand,
            };
            returnBtn.FlatAppearance.BorderSize = 0;
            returnBtn.Click += (s, e) =>
            {
                if (_onReturnToApp != null) _onReturnToApp();
                Close();
            };

            var fsBtn = new Button
            {
                Text = "\u26F6",
                Dock = DockStyle.Right,
                Width = 30,
                FlatStyle = FlatStyle.Flat,
                ForeColor = Color.FromArgb(235, 235, 245),
                BackColor = Color.Transparent,
                Font = new Font("Segoe UI Symbol", 9.5f, FontStyle.Regular),
                Cursor = Cursors.Hand,
            };
            fsBtn.FlatAppearance.BorderSize = 0;
            fsBtn.Click += (s, e) =>
            {
                Close();
                if (_onFullscreen != null) _onFullscreen();
            };

            var closeBtn = new Button
            {
                Text = "×",
                Dock = DockStyle.Right,
                Width = 30,
                FlatStyle = FlatStyle.Flat,
                ForeColor = Color.FromArgb(220, 220, 230),
                BackColor = Color.Transparent,
                Font = new Font("Segoe UI", 11f, FontStyle.Regular),
                Cursor = Cursors.Hand,
            };
            closeBtn.FlatAppearance.BorderSize = 0;
            closeBtn.Click += (s, e) => Close();

            bar.Controls.Add(_titleLabel);
            bar.Controls.Add(returnBtn);
            bar.Controls.Add(fsBtn);
            bar.Controls.Add(closeBtn);
            Controls.Add(bar);

            // Reparent the live _ytVideoView cleanly without reloading the video.
            // In WinForms Dock layout, higher Z-index (SendToBack) is laid out FIRST,
            // so Top bar gets SendToBack() and Fill video occupies the remaining area below it.
            _videoView.Dock = DockStyle.Fill;
            _videoView.Visible = true;
            Controls.Add(_videoView);
            _videoView.BringToFront();
            bar.SendToBack();
            Shown += (s, e) =>
            {
                NativeWin32.ApplyDarkFrame(Handle, true);
                NativeWin32.ExtendShadow(Handle);
                try { _videoView.Focus(); } catch { }
            };
            FormClosing += (s, e) => RestoreVideoView();
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == NativeWin32.WM_NCHITTEST)
            {
                IntPtr ht = NativeWin32.HitTestResizeBorder(this, m.LParam, 6);
                if (ht != (IntPtr)NativeWin32.HTCLIENT)
                {
                    m.Result = ht;
                    return;
                }
            }
            base.WndProc(ref m);
        }

        public void SetTitleText(string title)
        {
            if (IsDisposed) return;
            Action a = () =>
            {
                _titleLabel.Text = string.IsNullOrEmpty(title) ? "Velora — YouTube" : title;
            };
            if (InvokeRequired) BeginInvoke(a);
            else a();
        }

        public void RestoreVideoView()
        {
            if (_restored) return;
            _restored = true;
            try
            {
                if (_originalParent != null && !_originalParent.IsDisposed && !_videoView.IsDisposed)
                {
                    _videoView.Dock = DockStyle.None;
                    _videoView.Location = new Point(0, 0);
                    _videoView.Size = new Size(480, 320);
                    _videoView.Visible = true;
                    _originalParent.Controls.Add(_videoView);
                    _videoView.SendToBack();
                    if (_uiFrontControl != null && !_uiFrontControl.IsDisposed) _uiFrontControl.BringToFront();
                }
            }
            catch { }
        }
    }
}
