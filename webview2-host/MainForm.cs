using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SonoraHost
{
    internal sealed class MainForm : Form
    {
        private readonly string _appDir;
        private readonly string _wwwDir;
        private readonly Icon _appIcon;
        private readonly StorageManager _storage;
        private readonly string _smokeOutDir;
        private readonly string _dataDirOverride;
        private readonly DiscordRpcClient _discord = new DiscordRpcClient();
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };

        private CoreWebView2Environment _env;
        private WebView2 _uiView;
        private WebView2 _appleView;
        private WebView2 _ytmView;
        private WebView2 _ytVideoView;
        private WebView2 _webPlayerView;
        private Task _webPlayerInitTask;
        private string _pendingWebPlayerUrl = "https://open.spotify.com";
        private readonly HashSet<string> _mappedLocalHosts = new HashSet<string>();
        private readonly HashSet<string> _approvedLocalFolders = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private bool _appleReady;
        private bool _applePendingLoginClosed;
        private bool _ytmReady;
        private bool _ytmConsentRequired;
        private bool _ytmConsentAutoClosing;
        private bool _ytVideoReady;
        private bool _ytVideoConsentAutoClosing;
        private string _appleStorefront = "de";
        private string _appleBootScript = "";
        private string _ytmBootScript = "";
        private string _ytVideoBootScript = "";
        private Task _appleInitTask;
        private Task _ytmInitTask;
        private Task _ytVideoInitTask;
        private AppleLoginForm _appleLoginForm;
        private AppleLoginForm _ytmConsentForm;
        private AppleLoginForm _ytVideoConsentForm;
        private VideoPipForm _videoPipForm;
        private bool _ytVideoFullscreen;
        private FormWindowState _preFsWindowState = FormWindowState.Normal;
        private Rectangle _preFsBounds;
        private bool _preFsTopMost;
        private bool _smokeStarted;
        private MiniPlayerForm _miniForm;
        private int _evalCounter;
        private readonly Dictionary<string, TaskCompletionSource<string>> _evalWaiters =
            new Dictionary<string, TaskCompletionSource<string>>();
        private readonly object _evalLock = new object();

        public MainForm(string dataDirOverride = null, string smokeOutDir = null)
        {
            _dataDirOverride = dataDirOverride;
            _smokeOutDir = smokeOutDir;
            _storage = new StorageManager(dataDirOverride);
            _appDir = AppDomain.CurrentDomain.BaseDirectory;
            _wwwDir = Path.Combine(_appDir, "www");

            string icoPath = Path.Combine(_appDir, "icon.ico");
            if (File.Exists(icoPath))
            {
                try { _appIcon = new Icon(icoPath); } catch { }
            }

            Text = "Velora";
            FormBorderStyle = FormBorderStyle.None;
            MinimumSize = new Size(920, 620);
            Size = new Size(1280, 820);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(14, 14, 18);
            DoubleBuffered = true;
            if (_appIcon != null) Icon = _appIcon;

            _uiView = new WebView2
            {
                Dock = DockStyle.Fill,
                DefaultBackgroundColor = Color.FromArgb(14, 14, 18),
            };
            Controls.Add(_uiView);

            LoadWindowBoundsFromSettings();
            LoadApprovedLocalFolders();

            Shown += async (s, e) =>
            {
                NativeWin32.ApplyDarkFrame(Handle, true);
                NativeWin32.ExtendShadow(Handle);
                await InitEnvironmentAndUiAsync();
            };

            Resize += (s, e) =>
            {
                PushUiEvent("window:maximized", WindowState == FormWindowState.Maximized);
            };

            FormClosing += (s, e) =>
            {
                SaveWindowBoundsToSettings();
                try { if (_miniForm != null && !_miniForm.IsDisposed) _miniForm.Close(); } catch { }
                try { if (_appleLoginForm != null && !_appleLoginForm.IsDisposed) _appleLoginForm.Close(); } catch { }
                try { if (_ytmConsentForm != null && !_ytmConsentForm.IsDisposed) _ytmConsentForm.Close(); } catch { }
                try { if (_ytVideoConsentForm != null && !_ytVideoConsentForm.IsDisposed) _ytVideoConsentForm.Close(); } catch { }
                try { if (_videoPipForm != null && !_videoPipForm.IsDisposed) _videoPipForm.Close(); } catch { }
                try { if (_webPlayerView != null && !_webPlayerView.IsDisposed) _webPlayerView.Dispose(); } catch { }
                try { if (_ytVideoView != null && !_ytVideoView.IsDisposed) _ytVideoView.Dispose(); } catch { }
                try { if (_ytmView != null && !_ytmView.IsDisposed) _ytmView.Dispose(); } catch { }
                try { if (_appleView != null && !_appleView.IsDisposed) _appleView.Dispose(); } catch { }
                _discord.Dispose();
                _storage.Dispose();
                if (_appIcon != null) { try { _appIcon.Dispose(); } catch { } }
            };
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x0016 && m.WParam != IntPtr.Zero) // WM_ENDSESSION
            {
                SaveWindowBoundsToSettings();
                base.WndProc(ref m);
                return;
            }
            if (m.Msg == NativeWin32.WM_NCHITTEST)
            {
                IntPtr ht = NativeWin32.HitTestResizeBorder(this, m.LParam, 6);
                if (ht != (IntPtr)NativeWin32.HTCLIENT)
                {
                    m.Result = ht;
                    return;
                }
            }
            else if (m.Msg == NativeWin32.WM_GETMINMAXINFO)
            {
                var mmi = (NativeWin32.MINMAXINFO)System.Runtime.InteropServices.Marshal.PtrToStructure(
                    m.LParam,
                    typeof(NativeWin32.MINMAXINFO)
                );
                var area = Screen.FromHandle(Handle).WorkingArea;
                mmi.ptMaxPosition.X = Math.Abs(area.Left - Screen.FromHandle(Handle).Bounds.Left);
                mmi.ptMaxPosition.Y = Math.Abs(area.Top - Screen.FromHandle(Handle).Bounds.Top);
                mmi.ptMaxSize.X = area.Width;
                mmi.ptMaxSize.Y = area.Height;
                System.Runtime.InteropServices.Marshal.StructureToPtr(mmi, m.LParam, true);
                m.Result = IntPtr.Zero;
                return;
            }
            base.WndProc(ref m);
        }

        private async Task InitEnvironmentAndUiAsync()
        {
            try
            {
                string userData = string.IsNullOrWhiteSpace(_dataDirOverride)
                    ? Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "Velora",
                        "WebView2Data"
                    )
                    : Path.Combine(_dataDirOverride, "WebView2Data");
                Directory.CreateDirectory(userData);

                // Keep Edge's officially signed Widevine/PlayReady DRM enabled out of the box!
                // Allow unmuted playback in background engine WebView2 views without user gesture.
                var opts = new CoreWebView2EnvironmentOptions
                {
                    AllowSingleSignOnUsingOSPrimaryAccount = false,
                    AdditionalBrowserArguments = "--autoplay-policy=no-user-gesture-required",
                };
                _env = await CoreWebView2Environment.CreateAsync(null, userData, opts);

                await _uiView.EnsureCoreWebView2Async(_env);
                var core = _uiView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = !string.IsNullOrWhiteSpace(_smokeOutDir);
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = true;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.AreDevToolsEnabled = !string.IsNullOrWhiteSpace(_smokeOutDir);
                core.SetVirtualHostNameToFolderMapping(
                    "velora.app",
                    _wwwDir,
                    CoreWebView2HostResourceAccessKind.Allow
                );
                core.NavigationStarting += (s, e) =>
                {
                    if (string.IsNullOrEmpty(e.Uri) ||
                        (!e.Uri.StartsWith("https://velora.app/", StringComparison.OrdinalIgnoreCase) &&
                         !e.Uri.StartsWith("about:", StringComparison.OrdinalIgnoreCase)))
                    {
                        e.Cancel = true;
                        NativeWin32.OpenExternal(e.Uri);
                    }
                };
                core.WebMessageReceived += OnUiWebMessage;
                core.NewWindowRequested += (s, e) =>
                {
                    e.Handled = true;
                    NativeWin32.OpenExternal(e.Uri);
                };

                core.NavigationCompleted += async (s, e) =>
                {
                    if (!string.IsNullOrWhiteSpace(_smokeOutDir) && e.IsSuccess && !_smokeStarted)
                    {
                        _smokeStarted = true;
                        await RunSmokeTestAsync(_smokeOutDir);
                    }
                };
                core.Navigate("https://velora.app/index.html");
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Не удалось запустить WebView2:\n" + ex.Message,
                    "Velora — ошибка запуска",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
            }
        }

        private async Task RunSmokeTestAsync(string outDir)
        {
            var report = new Dictionary<string, object>();
            try
            {
                Directory.CreateDirectory(outDir);
                await Task.Delay(1800);

                File.WriteAllText(Path.Combine(outDir, "smoke-step.log"), "step1-onboarding\n");
                // 1) Onboarding dialog screenshot
                string onboardInfo = await EvalUiJsonAsync(
                    "(() => { const d = document.querySelector('dialog.onboarding-dialog'); return { open: Boolean(d && d.open), title: d ? (d.querySelector('#onboarding-title')?.textContent || '') : '' }; })()"
                );
                report["onboarding"] = onboardInfo;
                await CaptureUiPngAsync(Path.Combine(outDir, "01-onboarding.png"));

                File.AppendAllText(Path.Combine(outDir, "smoke-step.log"), "step2-home\n");
                // 2) Click Continue without sign-in (EN or RU) -> wait for Apple Music Home charts (de)
                await EvalUiJsonAsync(
                    "(() => { const skip = document.querySelector('dialog.onboarding-dialog button[data-onboard-skip]') || Array.from(document.querySelectorAll('dialog.onboarding-dialog button')).find(b => b.textContent && (b.textContent.includes('Continue without') || b.textContent.includes('без входа'))); if (skip) { skip.click(); return true; } return false; })()"
                );

                // Wait up to 22s for Apple Music charts & shelves to render
                string homeStats = "{}";
                for (int i = 0; i < 44; i++)
                {
                    await Task.Delay(500);
                    homeStats = await EvalUiJsonAsync(
                        "(() => { const shelves = document.querySelectorAll('.shelf-section, .shelf-row').length; const cards = document.querySelectorAll('.media-card').length; const rows = document.querySelectorAll('.track-row').length; const firstTitle = document.querySelector('.track-row .track-title')?.textContent || ''; const firstImg = document.querySelector('.track-row img, .media-card img'); const imgLoaded = Boolean(firstImg && firstImg.complete && firstImg.naturalWidth > 0); const loading = document.querySelectorAll('.skeleton').length; return { shelves, cards, rows, firstTitle, imgLoaded, loading, runtime: window.sonora?.runtime || '' }; })()"
                    );
                    if (homeStats.Contains("\"rows\":") && !homeStats.Contains("\"rows\":0") && homeStats.Contains("\"loading\":0"))
                    {
                        await Task.Delay(1400);
                        homeStats = await EvalUiJsonAsync(
                            "(() => { const shelves = document.querySelectorAll('.shelf-section, .shelf-row').length; const cards = document.querySelectorAll('.media-card').length; const rows = document.querySelectorAll('.track-row').length; const firstTitle = document.querySelector('.track-row .track-title')?.textContent || ''; const firstImg = document.querySelector('.track-row img, .media-card img'); const imgLoaded = Boolean(firstImg && firstImg.complete && firstImg.naturalWidth > 0); return { shelves, cards, rows, firstTitle, imgLoaded, runtime: window.sonora?.runtime || '' }; })()"
                        );
                        break;
                    }
                }
                report["appleHomeDe"] = homeStats;
                await CaptureUiPngAsync(Path.Combine(outDir, "02-apple-home.png"));
                File.AppendAllText(Path.Combine(outDir, "smoke-step.log"), "step2-done " + homeStats + "\n");

                // Capture Apple Music engine state too
                if (_appleView != null && _appleView.CoreWebView2 != null)
                {
                    try
                    {
                        string engSt = await EvalAsyncInWebView(
                            _appleView,
                            "window.__sonoraApple ? window.__sonoraApple.getAuthState() : { booted: false }",
                            6000
                        );
                        report["appleEngineState"] = engSt;
                        File.AppendAllText(Path.Combine(outDir, "smoke-step.log"), "step2-eng " + engSt + "\n");
                    }
                    catch (Exception ex)
                    {
                        report["appleEngineError"] = ex.Message;
                        File.AppendAllText(Path.Combine(outDir, "smoke-step.log"), "step2-eng-err " + ex.Message + "\n");
                    }
                }

                // 3) Radio view
                File.AppendAllText(Path.Combine(outDir, "smoke-step.log"), "step3-radio\n");
                await EvalUiJsonAsync(
                    "(() => { const b = Array.from(document.querySelectorAll('.sidebar .nav-item')).find(el => el.textContent && (el.textContent.trim() === 'Radio' || el.textContent.trim() === 'Радио')); if (b) { b.click(); return true; } return false; })()"
                );
                await Task.Delay(3500);
                report["appleRadio"] = await EvalUiJsonAsync(
                    "(() => ({ stations: document.querySelectorAll('.radio-card').length, empty: Boolean(document.querySelector('.empty-state')) }))()"
                );
                await CaptureUiPngAsync(Path.Combine(outDir, "03-apple-radio.png"));

                // Return to Home to play first track
                await EvalUiJsonAsync(
                    "(() => { const b = Array.from(document.querySelectorAll('.sidebar .nav-item')).find(el => el.textContent && (el.textContent.trim() === 'Home' || el.textContent.trim() === 'Главная')); if (b) { b.click(); return true; } return false; })()"
                );
                await Task.Delay(1200);

                // 4) Play first track -> Open Fullscreen Karaoke -> Switch to Vinyl
                await EvalUiJsonAsync(
                    "(() => { const r = document.querySelector('.track-row'); if (r) { r.click(); r.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true; } return false; })()"
                );
                await Task.Delay(2600);
                await EvalUiJsonAsync(
                    "(() => { const btn = document.querySelector('.lcd-art-btn, button[aria-label=\"Lyrics\"], button[aria-label=\"Текст песни\"]'); if (btn) { btn.click(); return true; } return false; })()"
                );
                await Task.Delay(1800);
                await EvalUiJsonAsync(
                    "(() => { const btns = Array.from(document.querySelectorAll('.mode-switch button')); const v = btns.find(b => b.textContent && (b.textContent.includes('Vinyl') || b.textContent.includes('Винил'))); if (v) { v.click(); return true; } return false; })()"
                );
                await Task.Delay(1800);
                report["appleKaraoke"] = await EvalUiJsonAsync(
                    "(() => { const stage = document.querySelector('.karaoke-stage'); const hasEq = Boolean(document.querySelector('.stage-icon-btn[aria-label=\"Эквалайзер\"]')); const hasVideo = Array.from(document.querySelectorAll('.mode-switch button')).some(b => b.textContent && b.textContent.includes('Видео')); const hasVocal = Array.from(document.querySelectorAll('.stage-chip-btn')).some(b => b.textContent && b.textContent.includes('Без вокала')); const title = document.querySelector('.stage-title')?.textContent || ''; const timeText = document.querySelector('.stage-times span')?.textContent || ''; const lyricsLines = document.querySelectorAll('.karaoke-line').length; const emptyTxt = document.querySelector('.karaoke-empty')?.textContent || ''; return { open: Boolean(stage), hasEq, hasVideo, hasVocal, title, timeText, lyricsLines, emptyTxt }; })()"
                );
                await CaptureUiPngAsync(Path.Combine(outDir, "04-apple-karaoke-vinyl.png"));

                // 4b) Open Queue Drawer inside Karaoke Stage to verify zero overlap with lyrics
                await EvalUiJsonAsync(
                    "(() => { const q = document.querySelector('.stage-topbar button[aria-label=\"Очередь\"]'); if (q) { q.click(); return true; } return false; })()"
                );
                await Task.Delay(700);
                await CaptureUiPngAsync(Path.Combine(outDir, "04b-karaoke-queue.png"));
                await EvalUiJsonAsync(
                    "(() => { const q = document.querySelector('.stage-topbar button[aria-label=\"Очередь\"]'); if (q) { q.click(); return true; } return false; })()"
                );
                await Task.Delay(300);

                // Close stage
                File.AppendAllText(Path.Combine(outDir, "smoke-step.log"), "step4-close-stage\n");
                await EvalUiJsonAsync(
                    "(() => { const c = document.querySelector('.stage-topbar .stage-icon-btn'); if (c) { c.click(); return true; } return false; })()"
                );
                await Task.Delay(500);

                // 5) Open Settings (2-in-1 + Storefront switch de -> us)
                File.AppendAllText(Path.Combine(outDir, "smoke-step.log"), "step5-settings\n");
                await EvalUiJsonAsync(
                    "(() => { const s = document.querySelector('button[aria-label=\"Settings\"], button[aria-label=\"Настройки\"]'); if (s) { s.click(); return true; } return false; })()"
                );
                await Task.Delay(600);
                await CaptureUiPngAsync(Path.Combine(outDir, "05-settings-2in1.png"));
                // Verify Settings theme toggle switches to Light theme & restore Dark
                await EvalUiJsonAsync(
                    "(() => { const b = document.querySelector('dialog.apple-dialog[open] [data-theme-toggle]') || Array.from(document.querySelectorAll('dialog.apple-dialog[open] .setting-row button')).find(el => el.textContent && (el.textContent.includes('Dark') || el.textContent.includes('Тёмная'))); if (b) { b.click(); return true; } return false; })()"
                );
                await Task.Delay(500);
                report["lightThemeCheck"] = await EvalUiJsonAsync(
                    "(() => ({ theme: document.documentElement.getAttribute('data-theme') }))()"
                );
                await CaptureUiPngAsync(Path.Combine(outDir, "07-light-theme.png"));
                await EvalUiJsonAsync(
                    "(() => { const b = document.querySelector('dialog.apple-dialog[open] [data-theme-toggle]') || Array.from(document.querySelectorAll('dialog.apple-dialog[open] .setting-row button')).find(el => el.textContent && (el.textContent.includes('Light') || el.textContent.includes('Светлая'))); if (b) { b.click(); return true; } return false; })()"
                );
                await Task.Delay(300);
                string sfChanged = await EvalUiJsonAsync(
                    "(() => { const sel = document.querySelector('dialog.apple-dialog[open] select.eq-select'); if (sel) { sel.value = 'us'; sel.dispatchEvent(new Event('change', { bubbles: true })); return sel.value; } return ''; })()"
                );
                report["storefrontSwitch"] = sfChanged;
                await Task.Delay(2500);

                // 6) Close Settings & switch skin to Deck (compact bottom layout)
                File.AppendAllText(Path.Combine(outDir, "smoke-step.log"), "step6-spotify\n");
                await EvalUiJsonAsync(
                    "(() => { const d = document.querySelector('dialog.apple-dialog[open] button[aria-label=\"Close\"], dialog.apple-dialog[open] button[aria-label=\"Закрыть\"]'); if (d) d.click(); return true; })()"
                );
                await Task.Delay(400);
                await EvalUiJsonAsync(
                    "(() => { const btn = document.querySelector('.skin-quick-toggle button[data-skin-option=\"spotify\"]') || Array.from(document.querySelectorAll('.skin-quick-toggle button')).find(b => b.textContent && (b.textContent.trim() === 'Deck' || b.textContent.trim() === 'Spotify')); if (btn) { btn.click(); return true; } const appBtn = document.querySelector('button[aria-label=\"Appearance\"], button[aria-label=\"Оформление\"]'); if (appBtn) appBtn.click(); return false; })()"
                );
                await Task.Delay(1400);
                await EvalUiJsonAsync(
                    "(() => { const d = document.querySelector('dialog.apple-dialog[open]'); if (!d) return false; const sp = d.querySelector('[data-skin-option=\"spotify\"]') || Array.from(d.querySelectorAll('button')).find(b => b.textContent && (b.textContent.includes('Deck') || b.textContent.includes('Spotify'))); if (sp) { sp.click(); } const close = d.querySelector('button[aria-label=\"Close\"], button[aria-label=\"Закрыть\"]'); if (close) close.click(); return true; })()"
                );
                await Task.Delay(1800);
                report["spotifySkin"] = await EvalUiJsonAsync(
                    "(() => ({ skin: document.documentElement.getAttribute('data-skin'), playerPos: document.documentElement.getAttribute('data-player-pos'), firstTitle: document.querySelector('.track-row .track-title')?.textContent || '' }))()"
                );
                await CaptureUiPngAsync(Path.Combine(outDir, "06-spotify-skin.png"));

                // 7) Switch provider to YouTube Music
                File.AppendAllText(Path.Combine(outDir, "smoke-step.log"), "step7-ytm\n");
                await EvalUiJsonAsync(
                    "(() => { const s = document.querySelector('button[aria-label=\"Settings\"], button[aria-label=\"Настройки\"]'); if (s) { s.click(); return true; } return false; })()"
                );
                await Task.Delay(400);
                await EvalUiJsonAsync(
                    "(() => { const btns = Array.from(document.querySelectorAll('dialog.apple-dialog[open] .skin-quick-toggle button')); const y = btns.find(b => b.textContent && b.textContent.includes('YouTube')); if (y) { y.click(); return true; } return false; })()"
                );
                await Task.Delay(2200);
                await EvalUiJsonAsync(
                    "(() => { const d = document.querySelector('dialog.apple-dialog[open] button[aria-label=\"Close\"], dialog.apple-dialog[open] button[aria-label=\"Закрыть\"]'); if (d) d.click(); return true; })()"
                );
                await Task.Delay(600);
                report["ytmSwitch"] = await EvalUiJsonAsync(
                    "(() => ({ hasEqBtn: Boolean(document.querySelector('button[aria-label=\"Эквалайзер\"]')), hasVideoBtn: Boolean(document.querySelector('button[aria-label=\"Видеоклип\"], button[aria-label=\"Переключить аудио и видео\"]')) }))()"
                );

                // 7b) Verify real YouTube Music track playback inside WebView2
                File.AppendAllText(Path.Combine(outDir, "smoke-step.log"), "step7b-ytm-play\n");
                await EvalUiJsonAsync(
                    "(async () => { try { const res = await window.sonora.ytm.search('Billie Eilish Bad Guy', 'songs'); const t = res && res.tracks && res.tracks[0]; if (t) { window.__smokeYtmTrack = t.videoId; await window.sonora.player.load(t.videoId); } } catch (e) { window.__smokeYtmErr = String(e); } })()"
                );
                await Task.Delay(7500);
                string ytmPlayCheck = "null";
                if (_ytmView != null && _ytmView.CoreWebView2 != null)
                {
                    try
                    {
                        ytmPlayCheck = await EvalAsyncInWebView(
                            _ytmView,
                            "(() => { const v = document.querySelector('video'); const dbg = window.__SONORA_ENGINE_DEBUG__ ? window.__SONORA_ENGINE_DEBUG__() : null; return { url: location.href, currentTime: v ? v.currentTime : -1, duration: v ? v.duration : -1, paused: v ? v.paused : true, readyState: v ? v.readyState : -1, error: v && v.error ? v.error.message || v.error.code : null, dbg }; })()",
                            8000
                        );
                    }
                    catch (Exception ex)
                    {
                        ytmPlayCheck = "{\"err\":\"" + ex.Message.Replace("\"", "'") + "\"}";
                    }
                }
                report["ytmPlayback"] = ytmPlayCheck;
                File.AppendAllText(Path.Combine(outDir, "smoke-step.log"), "step7b-done " + ytmPlayCheck + "\n");

                // Brief Mini-Player toggle test
                bool miniOpened = ToggleMiniPlayer("artwork");
                await Task.Delay(900);
                bool miniClosed = !ToggleMiniPlayer("artwork");
                report["miniPlayer"] = new Dictionary<string, object> { { "opened", miniOpened }, { "closed", miniClosed } };

                // 8) Navigate to redesigned YouTube tab & capture screenshot
                await EvalUiJsonAsync(
                    "(() => { const b = Array.from(document.querySelectorAll('.sidebar .nav-item')).find(el => el.textContent && el.textContent.trim() === 'YouTube'); if (b) { b.click(); return true; } return false; })()"
                );
                await Task.Delay(2600);
                report["youtubeTab"] = await EvalUiJsonAsync(
                    "(() => ({ title: document.querySelector('.yt-hub .page-title')?.textContent || '', cards: document.querySelectorAll('.yt-card').length, resumeCards: document.querySelectorAll('.yt-resume-card').length, miniBarVisible: Boolean(document.querySelector('.yt-mini-audio-bar')), tabs: document.querySelectorAll('.yt-tabs-row [role=\"tab\"]').length }))()"
                );
                await CaptureUiPngAsync(Path.Combine(outDir, "08-youtube-hub.png"));

                // 9) If a resume card is present, open WatchView + open dual/AI CC drawer
                string openedWatch = await EvalUiJsonAsync(
                    "(() => { const c = document.querySelector('.yt-resume-card .yt-resume-thumb-btn'); if (c) { c.click(); return true; } return false; })()"
                );
                if (openedWatch.Contains("true"))
                {
                    await Task.Delay(1600);
                    await EvalUiJsonAsync(
                        "(() => { const cc = document.querySelector('button[aria-label=\"Субтитры\"]'); if (cc) { cc.click(); return true; } return false; })()"
                    );
                    await Task.Delay(600);
                    // Switch CC mode to Dual to inspect dual-lang UI
                    await EvalUiJsonAsync(
                        "(() => { const d = Array.from(document.querySelectorAll('.yt-cc-panel button')).find(b => b.textContent && b.textContent.trim() === 'Двойные'); if (d) { d.click(); return true; } return false; })()"
                    );
                    await Task.Delay(400);
                    report["youtubeWatch"] = await EvalUiJsonAsync(
                        "(() => ({ hasFsBtn: Boolean(document.querySelector('button[aria-label=\"На весь экран\"]')), hasCcPanel: Boolean(document.querySelector('.yt-cc-panel')), hasScrubber: Boolean(document.querySelector('.yt-scrubber')) }))()"
                    );
                    await CaptureUiPngAsync(Path.Combine(outDir, "09-youtube-watch.png"));
                }
            }
            catch (Exception ex)
            {
                report["fatalError"] = ex.ToString();
            }
            finally
            {
                try
                {
                    File.WriteAllText(
                        Path.Combine(outDir, "smoke-report.json"),
                        _json.Serialize(report),
                        System.Text.Encoding.UTF8
                    );
                }
                catch { }
                Close();
            }
        }

        private async Task<string> EvalUiJsonAsync(string jsExpr)
        {
            try
            {
                string raw = await _uiView.CoreWebView2.ExecuteScriptAsync(jsExpr);
                return raw ?? "null";
            }
            catch (Exception ex)
            {
                return "{\"error\":\"" + ex.Message.Replace("\"", "'") + "\"}";
            }
        }

        private async Task CaptureUiPngAsync(string filePath)
        {
            try
            {
                using (var fs = File.Create(filePath))
                {
                    await _uiView.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, fs);
                }
            }
            catch { }
        }

        private void PushUiEvent(string eventName, object payload)
        {
            if (IsDisposed || _uiView == null || _uiView.CoreWebView2 == null) return;
            Action act = () =>
            {
                try
                {
                    string json = _json.Serialize(new Dictionary<string, object>
                    {
                        { "event", eventName },
                        { "payload", payload },
                    });
                    _uiView.CoreWebView2.PostWebMessageAsJson(json);
                }
                catch { }
            };
            if (InvokeRequired) BeginInvoke(act);
            else act();
        }

        private void ReplyRpc(string id, bool ok, object result, string error)
        {
            if (IsDisposed || _uiView == null || _uiView.CoreWebView2 == null) return;
            Action act = () =>
            {
                try
                {
                    string json = _json.Serialize(new Dictionary<string, object>
                    {
                        { "id", id },
                        { "ok", ok },
                        { "result", result },
                        { "error", error },
                    });
                    _uiView.CoreWebView2.PostWebMessageAsJson(json);
                }
                catch { }
            };
            if (InvokeRequired) BeginInvoke(act);
            else act();
        }

        private async void OnUiWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string id = "";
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
                id = GetStr(msg, "id");
                string method = GetStr(msg, "method");
                var p = msg.ContainsKey("params") ? msg["params"] as Dictionary<string, object> : null;
                if (p == null) p = new Dictionary<string, object>();

                object res = await HandleRpcAsync(method, p);
                if (!string.IsNullOrEmpty(id)) ReplyRpc(id, true, res, null);
            }
            catch (Exception ex)
            {
                if (!string.IsNullOrEmpty(id)) ReplyRpc(id, false, null, ex.Message);
            }
        }

        private async Task<object> HandleRpcAsync(string method, Dictionary<string, object> p)
        {
            switch (method)
            {
                // Window controls
                case "window:startDrag":
                    NativeWin32.StartWindowDrag(Handle);
                    return true;
                case "window:minimize":
                    WindowState = FormWindowState.Minimized;
                    return true;
                case "window:toggleMaximize":
                    WindowState = WindowState == FormWindowState.Maximized
                        ? FormWindowState.Normal
                        : FormWindowState.Maximized;
                    return WindowState == FormWindowState.Maximized;
                case "window:isMaximized":
                    return WindowState == FormWindowState.Maximized;
                case "window:close":
                    Close();
                    return true;
                case "window:setMaterial":
                    NativeWin32.ApplyBackdropMaterial(Handle, GetStr(p, "material"));
                    return true;
                case "shell:openExternal":
                    NativeWin32.OpenExternal(GetStr(p, "url"));
                    return true;

                // Storage
                case "storage:read":
                    return _storage.ReadJsonRaw(GetStr(p, "file"), GetStr(p, "fallback", "{}"));
                case "storage:write":
                    _storage.WriteJsonRaw(GetStr(p, "file"), GetStr(p, "json", "{}"));
                    return true;

                // CORS-free HTTP fetch (LRCLIB, Google Translate) & Artwork DataURL
                case "rpc:httpFetch":
                    return await _storage.HttpFetchAsync(GetStr(p, "url"), GetInt(p, "timeoutMs", 8000));
                case "navidrome:fetch":
                    return await _storage.SubsonicFetchAsync(GetStr(p, "url"), GetInt(p, "timeoutMs", 10000));
                case "art:fetchDataUrl":
                    return await _storage.FetchDataUrlAsync(GetStr(p, "url"));

                // Native dialogs
                case "dialog:pickWallpaper":
                    return _storage.PickWallpaper(this);
                case "dialog:savePng":
                    return _storage.SavePngDataUrl(this, GetStr(p, "dataUrl"), GetStr(p, "suggestedName"));
                case "dialog:exportBackup":
                    return _storage.ExportBackup(this);
                case "dialog:importBackup":
                    return _storage.ImportBackupRaw(this);
                case "dialog:saveText":
                    return _storage.SaveTextFile(this, GetStr(p, "content"), GetStr(p, "suggestedName"), GetStr(p, "filter"));
                case "dialog:pickMusicFolder":
                    var pickRes = _storage.PickMusicFolder(this);
                    if (GetBool(pickRes, "ok"))
                    {
                        string picked = GetStr(pickRes, "path");
                        if (!string.IsNullOrWhiteSpace(picked))
                        {
                            try { _approvedLocalFolders.Add(Path.GetFullPath(picked).TrimEnd('\\', '/')); } catch { }
                        }
                    }
                    return pickRes;
                case "local:scanFolders":
                    return await ScanAndMapLocalFoldersAsync(p);

                // Docked DRM Web Players (Spotify / Deezer)
                case "webplayer:open":
                    await EnsureWebPlayerAsync(GetStr(p, "service", "spotify"));
                    return true;
                case "webplayer:setBounds":
                    UpdateWebPlayerBounds(p);
                    return true;

                // Discord RPC
                case "discord:update":
                    _discord.Update(p);
                    return true;

                // Mini-Player
                case "mini:toggle":
                    return ToggleMiniPlayer(GetStr(p, "mode", "artwork"));
                case "mini:syncState":
                    if (_miniForm != null && !_miniForm.IsDisposed)
                    {
                        _miniForm.PushStateRaw(GetStr(p, "stateJson", "{}"));
                    }
                    return true;

                // Engine lifecycle & Eval bridges
                case "engine:ensureApple":
                    if (p.ContainsKey("script") && !string.IsNullOrEmpty(GetStr(p, "script")))
                        _appleBootScript = GetStr(p, "script");
                    if (p.ContainsKey("storefront") && !string.IsNullOrEmpty(GetStr(p, "storefront")))
                        _appleStorefront = GetStr(p, "storefront");
                    await EnsureAppleEngineAsync(GetBool(p, "reload"));
                    return new Dictionary<string, object> { { "ok", true }, { "ready", _appleReady } };

                case "engine:appleEval":
                    if (p.ContainsKey("script") && !string.IsNullOrEmpty(GetStr(p, "script")))
                        _appleBootScript = GetStr(p, "script");
                    await EnsureAppleEngineAsync(false);
                    if (_appleView != null && _appleView.CoreWebView2 != null &&
                        !string.IsNullOrEmpty(_appleBootScript) &&
                        (_appleView.CoreWebView2.Source ?? "").StartsWith("https://music.apple.com", StringComparison.OrdinalIgnoreCase))
                    {
                        try { await _appleView.CoreWebView2.ExecuteScriptAsync(_appleBootScript); } catch { }
                    }
                    return await EvalAsyncInWebView(_appleView, GetStr(p, "code"), GetInt(p, "timeoutMs", 25000));

                case "engine:ensureYtm":
                    if (p.ContainsKey("script") && !string.IsNullOrEmpty(GetStr(p, "script")))
                        _ytmBootScript = GetStr(p, "script");
                    await EnsureYtmEngineAsync();
                    return new Dictionary<string, object> { { "ok", true }, { "ready", _ytmReady } };

                case "engine:ytmEval":
                    if (p.ContainsKey("script") && !string.IsNullOrEmpty(GetStr(p, "script")))
                        _ytmBootScript = GetStr(p, "script");
                    await EnsureYtmEngineAsync();
                    if (_ytmView != null && _ytmView.CoreWebView2 != null &&
                        !string.IsNullOrEmpty(_ytmBootScript) &&
                        (_ytmView.CoreWebView2.Source ?? "").StartsWith("https://music.youtube.com", StringComparison.OrdinalIgnoreCase))
                    {
                        try { await _ytmView.CoreWebView2.ExecuteScriptAsync(_ytmBootScript); } catch { }
                    }
                    return await EvalAsyncInWebView(_ytmView, GetStr(p, "code"), GetInt(p, "timeoutMs", 25000));

                case "engine:ytmNavigate":
                    await EnsureYtmEngineAsync();
                    if (_ytmView != null && _ytmView.CoreWebView2 != null)
                    {
                        string targetUrl = GetStr(p, "url", "https://music.youtube.com");
                        Uri navUri;
                        if (Uri.TryCreate(targetUrl, UriKind.Absolute, out navUri) &&
                            navUri.Scheme == "https" &&
                            string.Equals(navUri.Host, "music.youtube.com", StringComparison.OrdinalIgnoreCase))
                        {
                            _ytmView.CoreWebView2.Navigate(navUri.ToString());
                        }
                    }
                    return true;

                case "video:setBounds":
                    UpdateYtmVideoBounds(p);
                    return true;

                // Dedicated YouTube Video (www.youtube.com) engine & PiP RPCs
                case "engine:ensureYtVideo":
                    if (p.ContainsKey("script") && !string.IsNullOrEmpty(GetStr(p, "script")))
                        _ytVideoBootScript = GetStr(p, "script");
                    await EnsureYtVideoEngineAsync();
                    return new Dictionary<string, object> { { "ok", true }, { "ready", _ytVideoReady } };

                case "engine:ytVideoEval":
                    if (p.ContainsKey("script") && !string.IsNullOrEmpty(GetStr(p, "script")))
                        _ytVideoBootScript = GetStr(p, "script");
                    await EnsureYtVideoEngineAsync();
                    if (_ytVideoView != null && _ytVideoView.CoreWebView2 != null &&
                        !string.IsNullOrEmpty(_ytVideoBootScript))
                    {
                        string src = _ytVideoView.CoreWebView2.Source ?? "";
                        if (src.StartsWith("https://www.youtube.com", StringComparison.OrdinalIgnoreCase))
                        {
                            try { await _ytVideoView.CoreWebView2.ExecuteScriptAsync(_ytVideoBootScript); } catch { }
                        }
                    }
                    return await EvalAsyncInWebView(_ytVideoView, GetStr(p, "code"), GetInt(p, "timeoutMs", 25000));

                case "ytvideo:setBounds":
                    UpdateYtVideoBounds(p);
                    return true;

                case "ytvideo:setFullscreen":
                    SetYtVideoFullscreen(GetBool(p, "fullscreen"));
                    return _ytVideoFullscreen;

                case "ytvideo:toggleFullscreen":
                    SetYtVideoFullscreen(!_ytVideoFullscreen);
                    return _ytVideoFullscreen;

                case "ytvideo:togglePip":
                    if (p.ContainsKey("script") && !string.IsNullOrEmpty(GetStr(p, "script")))
                        _ytVideoBootScript = GetStr(p, "script");
                    await EnsureYtVideoEngineAsync();
                    return ToggleVideoPip(GetStr(p, "title"));

                case "ytvideo:setPipMeta":
                    if (_videoPipForm != null && !_videoPipForm.IsDisposed)
                    {
                        _videoPipForm.SetTitleText(GetStr(p, "title"));
                    }
                    return true;

                case "ytvideo:openWindow":
                    if (p.ContainsKey("script") && !string.IsNullOrEmpty(GetStr(p, "script")))
                        _ytVideoBootScript = GetStr(p, "script");
                    await EnsureYtVideoEngineAsync();
                    OpenYtVideoConsentDialog(
                        "YouTube — окно плеера",
                        "Здесь можно подтвердить cookies или проверить воспроизведение видео напрямую."
                    );
                    return true;

                // Auth
                case "auth:openAppleLogin":
                    if (p.ContainsKey("script") && !string.IsNullOrEmpty(GetStr(p, "script")))
                        _appleBootScript = GetStr(p, "script");
                    if (p.ContainsKey("storefront") && !string.IsNullOrEmpty(GetStr(p, "storefront")))
                        _appleStorefront = GetStr(p, "storefront");
                    await EnsureAppleEngineAsync(false);
                    OpenAppleLoginDialog();
                    return true;

                case "auth:signOutApple":
                    {
                        CoreWebView2 appleCookieCore = (_appleView != null && _appleView.CoreWebView2 != null)
                            ? _appleView.CoreWebView2
                            : (_uiView != null ? _uiView.CoreWebView2 : null);
                        if (appleCookieCore != null)
                        {
                            try
                            {
                                var cm = appleCookieCore.CookieManager;
                                string[] appleDomains = new[] { "https://music.apple.com", "https://apple.com", "https://idmsa.apple.com", "https://buy.music.apple.com" };
                                foreach (var d in appleDomains)
                                {
                                    try
                                    {
                                        var listC = await cm.GetCookiesAsync(d);
                                        foreach (var c in listC) cm.DeleteCookie(c);
                                    }
                                    catch { }
                                }
                            }
                            catch { }
                        }
                        if (_appleView != null && _appleView.CoreWebView2 != null)
                        {
                            _appleReady = false;
                            _appleView.CoreWebView2.Navigate("https://music.apple.com/" + _appleStorefront);
                        }
                    }
                    return true;

                case "auth:openYtmWindow":
                    if (p.ContainsKey("script") && !string.IsNullOrEmpty(GetStr(p, "script")))
                        _ytmBootScript = GetStr(p, "script");
                    await EnsureYtmEngineAsync();
                    OpenYtmConsentDialog(
                        "YouTube Music — player window",
                        "Confirm cookies or check YouTube Music playback directly below."
                    );
                    return true;

                case "auth:openYtmLogin":
                    if (p.ContainsKey("script") && !string.IsNullOrEmpty(GetStr(p, "script")))
                        _ytmBootScript = GetStr(p, "script");
                    await EnsureYtmEngineAsync();
                    OpenYtmConsentDialog(
                        "Sign in to YouTube Music",
                        "Sign in with your Google account below — this window closes automatically once YouTube Music loads."
                    );
                    if (_ytmView != null && _ytmView.CoreWebView2 != null)
                    {
                        _ytmReady = false;
                        _ytmConsentRequired = false;
                        _ytmView.CoreWebView2.Navigate(
                            "https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&uilel=3&passive=false&hl=en&continue=https%3A%2F%2Fmusic.youtube.com%2F"
                        );
                    }
                    return true;

                case "auth:importYtmCookies":
                    if (p.ContainsKey("script") && !string.IsNullOrEmpty(GetStr(p, "script")))
                        _ytmBootScript = GetStr(p, "script");
                    await EnsureYtmEngineAsync();
                    return await ImportYtmCookiesAsync(p);

                case "auth:clearYtmVault":
                    _storage.ClearProtectedCookies();
                    return true;

                case "auth:signOutYtm":
                    _storage.ClearProtectedCookies();
                    {
                        CoreWebView2 ytmCookieCore = (_ytmView != null && _ytmView.CoreWebView2 != null)
                            ? _ytmView.CoreWebView2
                            : (_uiView != null ? _uiView.CoreWebView2 : null);
                        if (ytmCookieCore != null)
                        {
                            try
                            {
                                var cm = ytmCookieCore.CookieManager;
                                string[] gDomains = new[] { "https://music.youtube.com", "https://www.youtube.com", "https://youtube.com", "https://accounts.google.com", "https://google.com" };
                                foreach (var d in gDomains)
                                {
                                    try
                                    {
                                        var listC = await cm.GetCookiesAsync(d);
                                        foreach (var c in listC) cm.DeleteCookie(c);
                                    }
                                    catch { }
                                }
                            }
                            catch { }
                        }
                        if (_ytmView != null && _ytmView.CoreWebView2 != null)
                        {
                            _ytmReady = false;
                            _ytmConsentRequired = false;
                            _ytmView.CoreWebView2.Navigate("https://music.youtube.com");
                        }
                    }
                    if (_ytVideoView != null && _ytVideoView.CoreWebView2 != null)
                    {
                        try
                        {
                            var cm2 = _ytVideoView.CoreWebView2.CookieManager;
                            var ytCookies2 = await cm2.GetCookiesAsync("https://www.youtube.com");
                            foreach (var c in ytCookies2) cm2.DeleteCookie(c);
                        }
                        catch { }
                        _ytVideoReady = false;
                        try { _ytVideoView.CoreWebView2.Navigate("https://www.youtube.com"); } catch { }
                    }
                    return true;

                // Verification / Screenshot capture (strictly gated to smoke-test runs)
                case "app:capturePreview":
                    if (string.IsNullOrWhiteSpace(_smokeOutDir))
                    {
                        throw new UnauthorizedAccessException("Preview capture is only available during smoke tests");
                    }
                    string outPath = GetStr(p, "path");
                    if (!string.IsNullOrEmpty(outPath))
                    {
                        string smokePrefix = Path.GetFullPath(_smokeOutDir).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
                        string fullOut = Path.GetFullPath(outPath);
                        if (!fullOut.StartsWith(smokePrefix, StringComparison.OrdinalIgnoreCase))
                        {
                            throw new UnauthorizedAccessException("Preview capture path must reside inside smoke output directory");
                        }
                        Directory.CreateDirectory(Path.GetDirectoryName(fullOut));
                        using (var fs = File.Create(fullOut))
                        {
                            await _uiView.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, fs);
                        }
                        return true;
                    }
                    return false;

                default:
                    throw new NotSupportedException("Unknown RPC method: " + method);
            }
        }

        private async Task EnsureAppleEngineAsync(bool forceReload)
        {
            if (_appleView != null && _appleView.CoreWebView2 != null)
            {
                if (forceReload)
                {
                    _appleReady = false;
                    _appleView.CoreWebView2.Navigate("https://music.apple.com/" + _appleStorefront);
                }
                if (!_appleReady)
                {
                    int waitApple = 0;
                    while (!_appleReady && waitApple < 8000)
                    {
                        await Task.Delay(100);
                        waitApple += 100;
                    }
                }
                return;
            }
            if (_appleInitTask == null)
            {
                _appleInitTask = InitAppleEngineCoreAsync();
            }
            await _appleInitTask;
        }

        private async Task InitAppleEngineCoreAsync()
        {
            try
            {
                _appleView = new WebView2
                {
                    Size = new Size(480, 320),
                    Location = new Point(0, 0),
                    Visible = true,
                    DefaultBackgroundColor = Color.FromArgb(14, 14, 18),
                };
                Controls.Add(_appleView);
                _appleView.SendToBack();
                _uiView.BringToFront();

                await _appleView.EnsureCoreWebView2Async(_env);
                var core = _appleView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.IsStatusBarEnabled = false;
                core.IsMuted = false;

                if (!string.IsNullOrEmpty(_appleBootScript))
                {
                    await core.AddScriptToExecuteOnDocumentCreatedAsync(_appleBootScript);
                }

                core.WebMessageReceived += OnEngineWebMessage;
                core.NavigationCompleted += async (s, e) =>
                {
                    if (_applePendingLoginClosed && !e.IsSuccess &&
                        e.WebErrorStatus == CoreWebView2WebErrorStatus.ConnectionAborted)
                    {
                        // Ignore aborted prior navigation triggered by our post-login Navigate()
                        return;
                    }
                    _appleReady = true;
                    if (!string.IsNullOrEmpty(_appleBootScript) &&
                        (core.Source ?? "").StartsWith("https://music.apple.com", StringComparison.OrdinalIgnoreCase))
                    {
                        try { await core.ExecuteScriptAsync(_appleBootScript); } catch { }
                    }
                    PushUiEvent("apple:navigated", new Dictionary<string, object> { { "ok", e.IsSuccess } });
                    if (_applePendingLoginClosed)
                    {
                        _applePendingLoginClosed = false;
                        PushUiEvent("apple:loginClosed", true);
                    }
                };

                core.Navigate("https://music.apple.com/" + _appleStorefront);
            }
            catch
            {
                try
                {
                    if (_appleView != null)
                    {
                        Controls.Remove(_appleView);
                        _appleView.Dispose();
                    }
                }
                catch { }
                _appleView = null;
            }
            finally
            {
                _appleInitTask = null;
            }
        }

        private async Task EnsureYtmEngineAsync()
        {
            if (_ytmView != null && _ytmView.CoreWebView2 != null) return;
            if (_ytmInitTask == null)
            {
                _ytmInitTask = InitYtmEngineCoreAsync();
            }
            await _ytmInitTask;
        }

        private async Task InitYtmEngineCoreAsync()
        {
            try
            {
                _ytmView = new WebView2
                {
                    Size = new Size(480, 320),
                    Location = new Point(0, 0),
                    Visible = true,
                    DefaultBackgroundColor = Color.Black,
                };
                Controls.Add(_ytmView);
                _ytmView.SendToBack();
                _uiView.BringToFront();

                await _ytmView.EnsureCoreWebView2Async(_env);
                var core = _ytmView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.IsMuted = false;

                if (!string.IsNullOrEmpty(_ytmBootScript))
                {
                    try { await core.AddScriptToExecuteOnDocumentCreatedAsync(_ytmBootScript); } catch { }
                }

                core.WebMessageReceived += OnEngineWebMessage;
                core.NavigationCompleted += async (s, e) =>
                {
                    string url = core.Source ?? "";
                    bool isConsent =
                        url.IndexOf("consent.youtube.com", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        url.IndexOf("consent.google.com", StringComparison.OrdinalIgnoreCase) >= 0;

                    if (isConsent)
                    {
                        _ytmReady = false;
                        _ytmConsentRequired = true;
                        DiagLog("ytm:consentRequired url=" + url);
                        if (string.IsNullOrWhiteSpace(_smokeOutDir))
                        {
                            SafeBeginInvoke(() => OpenYtmConsentDialog());
                        }
                        PushUiEvent("ytm:consentRequired", new Dictionary<string, object> { { "url", url } });
                        return;
                    }

                    if (url.StartsWith("https://music.youtube.com", StringComparison.OrdinalIgnoreCase))
                    {
                        _ytmConsentRequired = false;
                        bool wasDialogOpen = _ytmConsentForm != null && !_ytmConsentForm.IsDisposed;
                        if (wasDialogOpen)
                        {
                            _ytmConsentAutoClosing = true;
                            SafeBeginInvoke(() =>
                            {
                                try { _ytmConsentForm.Close(); } catch { }
                            });
                        }
                        if (!string.IsNullOrEmpty(_ytmBootScript))
                        {
                            try { await core.ExecuteScriptAsync(_ytmBootScript); } catch { }
                        }
                        _ytmReady = true;
                        try { await SnapshotYtmCookiesToVaultAsync(); } catch { }
                        if (wasDialogOpen && _ytVideoView != null && _ytVideoView.CoreWebView2 != null)
                        {
                            _ytVideoReady = false;
                            try { _ytVideoView.CoreWebView2.Navigate("https://www.youtube.com"); } catch { }
                        }
                        DiagLog("ytm:navigated url=" + url + " ok=" + e.IsSuccess);
                        PushUiEvent("ytm:navigated", new Dictionary<string, object> { { "ok", e.IsSuccess }, { "url", url } });
                    }
                    else
                    {
                        _ytmReady = false;
                        DiagLog("ytm:navigated-other url=" + url + " ok=" + e.IsSuccess);
                    }
                };

                try { await RestoreYtmCookiesFromVaultIfMissingAsync(core); } catch { }

                core.Navigate("https://music.youtube.com");
                int waitMs = 0;
                while (!_ytmReady && !_ytmConsentRequired && waitMs < 8000)
                {
                    await Task.Delay(100);
                    waitMs += 100;
                }
            }
            catch
            {
                try
                {
                    if (_ytmView != null)
                    {
                        Controls.Remove(_ytmView);
                        _ytmView.Dispose();
                    }
                }
                catch { }
                _ytmView = null;
            }
            finally
            {
                _ytmInitTask = null;
            }
        }

        private void OnEngineWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                var senderCore = sender as CoreWebView2;
                if (senderCore == null) return;
                string srcUri = e.Source ?? "";
                bool isAppleSender = _appleView != null && _appleView.CoreWebView2 == senderCore;
                bool isYtmSender = _ytmView != null && _ytmView.CoreWebView2 == senderCore;
                bool isYtVideoSender = _ytVideoView != null && _ytVideoView.CoreWebView2 == senderCore;
                if (!isAppleSender && !isYtmSender && !isYtVideoSender) return;

                string raw = e.TryGetWebMessageAsString();
                if (string.IsNullOrEmpty(raw)) return;
                var msg = _json.Deserialize<Dictionary<string, object>>(raw);
                if (msg == null) return;
                string source = GetStr(msg, "source");

                // Resolve C#-initiated eval replies even when on consent/login pages so callers
                // receive { onOrigin: false } immediately instead of hanging 20-25 seconds.
                if (source == "sonora-eval-res")
                {
                    string reqId = GetStr(msg, "reqId");
                    TaskCompletionSource<string> tcs;
                    lock (_evalLock)
                    {
                        if (_evalWaiters.TryGetValue(reqId, out tcs))
                        {
                            _evalWaiters.Remove(reqId);
                        }
                    }
                    if (tcs != null)
                    {
                        bool ok = GetBool(msg, "ok");
                        if (ok) tcs.TrySetResult(GetStr(msg, "value", "null"));
                        else tcs.TrySetException(new Exception(GetStr(msg, "error", "Engine eval error")));
                    }
                    return;
                }

                bool originOk =
                    (isAppleSender && srcUri.StartsWith("https://music.apple.com", StringComparison.OrdinalIgnoreCase)) ||
                    (isYtmSender && srcUri.StartsWith("https://music.youtube.com", StringComparison.OrdinalIgnoreCase)) ||
                    (isYtVideoSender && srcUri.StartsWith("https://www.youtube.com", StringComparison.OrdinalIgnoreCase));
                if (!originOk) return;

                string ev = GetStr(msg, "event");
                object payload = msg.ContainsKey("payload") ? msg["payload"] : null;

                if (source == "apple-engine" && isAppleSender)
                {
                    if (ev == "tick") PushUiEvent("engine:tick", payload);
                    else if (ev == "ended") PushUiEvent("engine:ended", payload);
                    else if (ev == "ready") PushUiEvent("apple:ready", payload);
                    else if (ev == "authChanged")
                    {
                        PushUiEvent("apple:authChanged", payload);
                        var pd = payload as Dictionary<string, object>;
                        if (pd != null && GetBool(pd, "signedIn") && _appleLoginForm != null && !_appleLoginForm.IsDisposed)
                        {
                            SafeBeginInvoke(() =>
                            {
                                try { _appleLoginForm.Close(); } catch { }
                            });
                        }
                    }
                }
                else if (source == "ytvideo-engine" && isYtVideoSender)
                {
                    if (ev == "tick") PushUiEvent("ytvideo:tick", payload);
                    else if (ev == "ended") PushUiEvent("ytvideo:ended", payload);
                    else if (ev == "ready") PushUiEvent("ytvideo:ready", payload);
                    else if (ev == "toggle-fullscreen")
                    {
                        SafeBeginInvoke(() => SetYtVideoFullscreen(!_ytVideoFullscreen));
                    }
                    else if (ev == "exit-fullscreen")
                    {
                        SafeBeginInvoke(() => SetYtVideoFullscreen(false));
                    }
                    else if (ev == "request-pip")
                    {
                        SafeBeginInvoke(() =>
                        {
                            if (_ytVideoFullscreen) SetYtVideoFullscreen(false);
                            PushUiEvent("ytvideo:requestPip", true);
                        });
                    }
                    else if (ev == "volume-changed") PushUiEvent("ytvideo:volumeChanged", payload);
                    else if (ev == "audio-chunk") PushUiEvent("ytvideo:audioChunk", payload);
                    else if (ev == "cc-toggle") PushUiEvent("ytvideo:ccToggle", payload);
                    else if (ev == "need-navigate")
                    {
                        var pd = payload as Dictionary<string, object>;
                        string vid = pd != null ? GetStr(pd, "videoId") : "";
                        int startSec = pd != null ? GetInt(pd, "startSec", 0) : 0;
                        if (!string.IsNullOrEmpty(vid) && _ytVideoView != null && _ytVideoView.CoreWebView2 != null)
                        {
                            string navUrl = "https://www.youtube.com/watch?v=" + Uri.EscapeDataString(vid);
                            if (startSec > 2) navUrl = navUrl + "&t=" + startSec + "s";
                            _ytVideoView.CoreWebView2.Navigate(navUrl);
                        }
                    }
                }
                else if (source == "ytm-engine" && isYtmSender)
                {
                    if (ev == "tick") PushUiEvent("engine:tick", payload);
                    else if (ev == "ended") PushUiEvent("engine:ended", payload);
                    else if (ev == "viz") PushUiEvent("engine:viz", payload);
                    else if (ev == "ready") PushUiEvent("ytm:ready", payload);
                    else if (ev == "need-navigate")
                    {
                        var pd = payload as Dictionary<string, object>;
                        string vid = pd != null ? GetStr(pd, "videoId") : "";
                        DiagLog("ytm:need-navigate vid=" + vid);
                        if (!string.IsNullOrEmpty(vid) && _ytmView != null && _ytmView.CoreWebView2 != null)
                        {
                            _ytmView.CoreWebView2.Navigate("https://music.youtube.com/watch?v=" + Uri.EscapeDataString(vid));
                        }
                    }
                }
            }
            catch { }
        }

        private async Task<string> EvalAsyncInWebView(WebView2 view, string jsExpr, int timeoutMs)
        {
            if (view == null || view.CoreWebView2 == null)
            {
                throw new InvalidOperationException("Engine WebView2 is not initialized");
            }

            string reqId;
            var tcs = new TaskCompletionSource<string>();
            lock (_evalLock)
            {
                _evalCounter++;
                reqId = "ev_" + _evalCounter;
                _evalWaiters[reqId] = tcs;
            }

            string wrapped =
                "(async () => {" +
                "  try {" +
                "    const __r = await (" + jsExpr + ");" +
                "    window.chrome.webview.postMessage(JSON.stringify({ source: 'sonora-eval-res', reqId: '" + reqId + "', ok: true, value: JSON.stringify(__r === undefined ? null : __r) }));" +
                "  } catch (__e) {" +
                "    window.chrome.webview.postMessage(JSON.stringify({ source: 'sonora-eval-res', reqId: '" + reqId + "', ok: false, error: (__e && __e.message) ? __e.message : String(__e) }));" +
                "  }" +
                "})();";

            try
            {
                await view.CoreWebView2.ExecuteScriptAsync(wrapped);
            }
            catch
            {
                lock (_evalLock) { _evalWaiters.Remove(reqId); }
                throw;
            }

            using (var delayCts = new System.Threading.CancellationTokenSource())
            {
                var delayTask = Task.Delay(timeoutMs > 0 ? timeoutMs : 20000, delayCts.Token);
                var finished = await Task.WhenAny(tcs.Task, delayTask);
                if (finished != tcs.Task)
                {
                    lock (_evalLock) { _evalWaiters.Remove(reqId); }
                    throw new TimeoutException("Engine eval timed out after " + timeoutMs + "ms");
                }
                delayCts.Cancel();
            }
            return await tcs.Task;
        }

        private void OpenAppleLoginDialog()
        {
            if (_env == null) return;
            if (_appleLoginForm != null && !_appleLoginForm.IsDisposed)
            {
                _appleLoginForm.BringToFront();
                return;
            }

            string loginUrl = "https://music.apple.com/" + _appleStorefront;
            _appleLoginForm = new AppleLoginForm(
                _env,
                loginUrl,
                _appIcon,
                "Вход в Apple Music",
                "Войдите через Apple ID ниже — окно закроется автоматически после входа."
            );
            _appleLoginForm.FormClosed += (s, e) =>
            {
                _appleLoginForm = null;
                if (_appleView != null && _appleView.CoreWebView2 != null)
                {
                    _applePendingLoginClosed = true;
                    _appleReady = false;
                    try
                    {
                        _appleView.CoreWebView2.Navigate("https://music.apple.com/" + _appleStorefront);
                    }
                    catch
                    {
                        _applePendingLoginClosed = false;
                        PushUiEvent("apple:loginClosed", true);
                    }
                }
                else
                {
                    PushUiEvent("apple:loginClosed", true);
                }
            };
            _appleLoginForm.Show(this);
        }

        private void OpenYtmConsentDialog(string title = null, string hint = null)
        {
            if (_ytmView == null) return;
            if (_ytmConsentForm != null && !_ytmConsentForm.IsDisposed)
            {
                _ytmConsentForm.BringToFront();
                return;
            }
            if (_ytmView.CoreWebView2 != null)
            {
                try
                {
                    _ytmView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
                    _ytmView.CoreWebView2.ExecuteScriptAsync(
                        "window.__SONORA_YTM_INSPECT_MODE__ = true; (function(){ var s = document.getElementById('sonora-engine-css'); if (s && s.parentNode) s.parentNode.removeChild(s); })();"
                    );
                }
                catch { }
            }

            _ytmConsentAutoClosing = false;
            _ytmConsentForm = new AppleLoginForm(
                _env,
                _ytmView,
                this,
                _appIcon,
                string.IsNullOrEmpty(title) ? "YouTube Music — cookies & sign-in" : title,
                string.IsNullOrEmpty(hint) ? "Confirm cookies or sign in below — this window closes automatically." : hint
            );
            _ytmConsentForm.FormClosed += async (s, e) =>
            {
                bool autoClosed = _ytmConsentAutoClosing;
                _ytmConsentAutoClosing = false;
                _ytmConsentForm = null;
                if (_ytmView != null && _ytmView.CoreWebView2 != null)
                {
                    try
                    {
                        if (string.IsNullOrWhiteSpace(_smokeOutDir))
                        {
                            _ytmView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                        }
                        await _ytmView.CoreWebView2.ExecuteScriptAsync("window.__SONORA_YTM_INSPECT_MODE__ = false;");
                    }
                    catch { }
                    try { await SnapshotYtmCookiesToVaultAsync(); } catch { }
                }
                if (_uiView != null && !_uiView.IsDisposed) _uiView.BringToFront();
                PushUiEvent("ytm:windowClosed", new Dictionary<string, object> { { "autoClosed", autoClosed } });
            };
            _ytmConsentForm.Show(this);
        }

        private void DiagLog(string line)
        {
            try
            {
                string path = Path.Combine(_storage.DataDir, "ytm-diag.log");
                File.AppendAllText(path, DateTime.UtcNow.ToString("o") + " " + line + Environment.NewLine);
            }
            catch { }
        }

        private async Task EnsureYtVideoEngineAsync()
        {
            if (_ytVideoView != null && _ytVideoView.CoreWebView2 != null) return;
            if (_ytVideoInitTask == null)
            {
                _ytVideoInitTask = InitYtVideoEngineCoreAsync();
            }
            await _ytVideoInitTask;
        }

        private async Task InitYtVideoEngineCoreAsync()
        {
            try
            {
                _ytVideoView = new WebView2
                {
                    Size = new Size(480, 320),
                    Location = new Point(0, 0),
                    Visible = true,
                    DefaultBackgroundColor = Color.Black,
                };
                Controls.Add(_ytVideoView);
                _ytVideoView.SendToBack();
                _uiView.BringToFront();

                await _ytVideoView.EnsureCoreWebView2Async(_env);
                var core = _ytVideoView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.IsMuted = false;

                if (!string.IsNullOrEmpty(_ytVideoBootScript))
                {
                    await core.AddScriptToExecuteOnDocumentCreatedAsync(_ytVideoBootScript);
                }

                core.WebMessageReceived += OnEngineWebMessage;
                core.ContainsFullScreenElementChanged += (s, e) =>
                {
                    SafeBeginInvoke(() => SetYtVideoFullscreen(core.ContainsFullScreenElement));
                };
                core.NavigationCompleted += async (s, e) =>
                {
                    string url = core.Source ?? "";
                    bool isConsent =
                        url.IndexOf("consent.youtube.com", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        url.IndexOf("consent.google.com", StringComparison.OrdinalIgnoreCase) >= 0;

                    if (isConsent)
                    {
                        if (string.IsNullOrWhiteSpace(_smokeOutDir))
                        {
                            SafeBeginInvoke(() => OpenYtVideoConsentDialog());
                        }
                        PushUiEvent("ytvideo:consentRequired", new Dictionary<string, object> { { "url", url } });
                        return;
                    }

                    if (url.StartsWith("https://www.youtube.com", StringComparison.OrdinalIgnoreCase))
                    {
                        bool wasDialogOpen = _ytVideoConsentForm != null && !_ytVideoConsentForm.IsDisposed;
                        if (wasDialogOpen)
                        {
                            _ytVideoConsentAutoClosing = true;
                            SafeBeginInvoke(() =>
                            {
                                try { _ytVideoConsentForm.Close(); } catch { }
                            });
                        }
                        if (!string.IsNullOrEmpty(_ytVideoBootScript))
                        {
                            try { await core.ExecuteScriptAsync(_ytVideoBootScript); } catch { }
                        }
                        _ytVideoReady = true;
                        if (wasDialogOpen && _ytmView != null && _ytmView.CoreWebView2 != null)
                        {
                            _ytmReady = false;
                            _ytmConsentRequired = false;
                            try { _ytmView.CoreWebView2.Navigate("https://music.youtube.com"); } catch { }
                        }
                        PushUiEvent("ytvideo:navigated", new Dictionary<string, object> { { "ok", e.IsSuccess } });
                    }
                };

                core.Navigate("https://www.youtube.com");
                int waitMs = 0;
                while (!_ytVideoReady && waitMs < 8000)
                {
                    await Task.Delay(100);
                    waitMs += 100;
                }
            }
            catch
            {
                try
                {
                    if (_ytVideoView != null)
                    {
                        Controls.Remove(_ytVideoView);
                        _ytVideoView.Dispose();
                    }
                }
                catch { }
                _ytVideoView = null;
            }
            finally
            {
                _ytVideoInitTask = null;
            }
        }

        private void OpenYtVideoConsentDialog(string title = null, string hint = null)
        {
            if (_ytVideoView == null) return;
            if (_ytVideoConsentForm != null && !_ytVideoConsentForm.IsDisposed)
            {
                _ytVideoConsentForm.BringToFront();
                return;
            }
            if (_ytVideoView.CoreWebView2 != null)
            {
                try
                {
                    _ytVideoView.CoreWebView2.ExecuteScriptAsync(
                        "window.__SONORA_YT_INSPECT_MODE__ = true; window.__sonoraYtVideo && window.__sonoraYtVideo.setInspectMode(true);"
                    );
                }
                catch { }
            }
            _ytVideoConsentAutoClosing = false;
            _ytVideoConsentForm = new AppleLoginForm(
                _env,
                _ytVideoView,
                this,
                _appIcon,
                string.IsNullOrEmpty(title) ? "Подтверждение cookies — YouTube" : title,
                string.IsNullOrEmpty(hint) ? "Подтвердите выбор cookies YouTube ниже — после этого окно закроется автоматически." : hint
            );
            _ytVideoConsentForm.FormClosed += (s, e) =>
            {
                bool autoClosed = _ytVideoConsentAutoClosing;
                _ytVideoConsentAutoClosing = false;
                _ytVideoConsentForm = null;
                if (_ytVideoView != null && _ytVideoView.CoreWebView2 != null)
                {
                    try
                    {
                        _ytVideoView.CoreWebView2.ExecuteScriptAsync(
                            "window.__SONORA_YT_INSPECT_MODE__ = false; window.__sonoraYtVideo && window.__sonoraYtVideo.setInspectMode(false);"
                        );
                    }
                    catch { }
                }
                bool reloadedYtm = false;
                if (!autoClosed && _ytmView != null && _ytmView.CoreWebView2 != null)
                {
                    _ytmReady = false;
                    _ytmConsentRequired = false;
                    reloadedYtm = true;
                    try { _ytmView.CoreWebView2.Navigate("https://music.youtube.com"); } catch { reloadedYtm = false; }
                }
                if (_uiView != null && !_uiView.IsDisposed) _uiView.BringToFront();
                PushUiEvent("ytvideo:windowClosed", new Dictionary<string, object> { { "autoClosed", autoClosed }, { "reloadedYtm", reloadedYtm } });
            };
            _ytVideoConsentForm.Show(this);
        }

        private void SetYtVideoFullscreen(bool enter)
        {
            if (enter == _ytVideoFullscreen)
            {
                if (enter && _ytVideoView != null && !_ytVideoView.IsDisposed)
                {
                    _ytVideoView.Dock = DockStyle.Fill;
                    _ytVideoView.BringToFront();
                    try { _ytVideoView.Focus(); } catch { }
                }
                return;
            }

            if (enter)
            {
                if (_videoPipForm != null && !_videoPipForm.IsDisposed)
                {
                    try { _videoPipForm.Close(); } catch { }
                }
                if (_ytVideoConsentForm != null && !_ytVideoConsentForm.IsDisposed)
                {
                    try { _ytVideoConsentForm.Close(); } catch { }
                }
                if (_ytVideoView == null || _ytVideoView.CoreWebView2 == null) return;

                _preFsWindowState = WindowState;
                _preFsBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                _preFsTopMost = TopMost;
                _ytVideoFullscreen = true;

                var scr = Screen.FromControl(this).Bounds;
                if (WindowState == FormWindowState.Maximized) WindowState = FormWindowState.Normal;
                Bounds = scr;
                _ytVideoView.Dock = DockStyle.Fill;
                _ytVideoView.Visible = true;
                _ytVideoView.BringToFront();
                try { _ytVideoView.Focus(); } catch { }
                try { _ytVideoView.CoreWebView2.ExecuteScriptAsync("window.__sonoraYtVideo && window.__sonoraYtVideo.setFullscreenState(true)"); } catch { }
                PushUiEvent("ytvideo:fullscreenChanged", true);
            }
            else
            {
                _ytVideoFullscreen = false;
                if (_ytVideoView != null && !_ytVideoView.IsDisposed)
                {
                    _ytVideoView.Dock = DockStyle.None;
                    _ytVideoView.Location = new Point(0, 0);
                    _ytVideoView.Size = new Size(480, 320);
                    _ytVideoView.SendToBack();
                }
                if (_uiView != null && !_uiView.IsDisposed) _uiView.BringToFront();
                TopMost = _preFsTopMost;
                if (_preFsWindowState == FormWindowState.Maximized)
                {
                    if (_preFsBounds.Width >= 400 && _preFsBounds.Height >= 300) Bounds = _preFsBounds;
                    WindowState = FormWindowState.Maximized;
                }
                else
                {
                    WindowState = FormWindowState.Normal;
                    if (_preFsBounds.Width >= 400 && _preFsBounds.Height >= 300) Bounds = _preFsBounds;
                }
                try
                {
                    if (_ytVideoView != null && _ytVideoView.CoreWebView2 != null)
                        _ytVideoView.CoreWebView2.ExecuteScriptAsync("window.__sonoraYtVideo && window.__sonoraYtVideo.setFullscreenState(false)");
                }
                catch { }
                PushUiEvent("ytvideo:fullscreenChanged", false);
            }
        }

        private bool ToggleVideoPip(string title)
        {
            if (_videoPipForm != null && !_videoPipForm.IsDisposed)
            {
                _videoPipForm.Close();
                return false;
            }
            if (_ytVideoFullscreen) SetYtVideoFullscreen(false);
            if (_ytVideoView == null) return false;
            _videoPipForm = new VideoPipForm(
                _ytVideoView,
                this,
                _uiView,
                _appIcon,
                title,
                () => PushUiEvent("ytvideo:pipReturn", true),
                () => SafeBeginInvoke(() => SetYtVideoFullscreen(true))
            );
            _videoPipForm.FormClosed += (s, e) =>
            {
                _videoPipForm = null;
                PushUiEvent("ytvideo:pipClosed", true);
            };
            _videoPipForm.Show();
            return true;
        }

        private void LoadApprovedLocalFolders()
        {
            try
            {
                string raw = _storage.ReadJsonRaw("settings.json", "{}");
                var dict = _json.Deserialize<Dictionary<string, object>>(raw);
                if (dict != null && dict.ContainsKey("localFolders"))
                {
                    var arr = dict["localFolders"] as System.Collections.ArrayList;
                    if (arr != null)
                    {
                        foreach (var item in arr)
                        {
                            if (item != null)
                            {
                                string s = item.ToString();
                                if (!string.IsNullOrWhiteSpace(s) && Directory.Exists(s))
                                {
                                    _approvedLocalFolders.Add(Path.GetFullPath(s).TrimEnd('\\', '/'));
                                }
                            }
                        }
                    }
                }
            }
            catch { }
        }

        private async Task<List<Dictionary<string, object>>> ScanAndMapLocalFoldersAsync(Dictionary<string, object> p)
        {
            var list = new List<string>();
            var arr = p.ContainsKey("folders") ? p["folders"] as System.Collections.ArrayList : null;
            if (arr != null)
            {
                foreach (var item in arr)
                {
                    if (item != null)
                    {
                        string path = item.ToString();
                        if (!string.IsNullOrWhiteSpace(path))
                        {
                            try
                            {
                                string full = Path.GetFullPath(path).TrimEnd('\\', '/');
                                if (_approvedLocalFolders.Contains(full) && Directory.Exists(full))
                                {
                                    list.Add(full);
                                }
                            }
                            catch { }
                        }
                    }
                }
            }
            if (_uiView != null && _uiView.CoreWebView2 != null)
            {
                foreach (var oldHost in _mappedLocalHosts)
                {
                    try { _uiView.CoreWebView2.ClearVirtualHostNameToFolderMapping(oldHost); } catch { }
                }
                _mappedLocalHosts.Clear();

                for (int i = 0; i < list.Count; i++)
                {
                    string host = "local" + i + ".velora.app";
                    try
                    {
                        _uiView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                            host,
                            list[i],
                            CoreWebView2HostResourceAccessKind.Allow
                        );
                        _mappedLocalHosts.Add(host);
                    }
                    catch { }
                }
            }
            return await Task.Run(() => _storage.ScanMusicFolders(list));
        }

        private static bool IsAllowedWebPlayerUri(string uriStr)
        {
            Uri u;
            if (!Uri.TryCreate(uriStr, UriKind.Absolute, out u)) return false;
            if (u.Scheme != "https") return false;
            string h = u.Host.ToLowerInvariant();
            return h.EndsWith(".spotify.com") || h == "spotify.com" ||
                   h.EndsWith(".scdn.co") ||
                   h.EndsWith(".deezer.com") || h == "deezer.com" ||
                   h.EndsWith(".dzcdn.net") ||
                   h.EndsWith(".google.com") || h.EndsWith(".apple.com") ||
                   h.EndsWith(".facebook.com");
        }

        private async Task EnsureWebPlayerAsync(string service)
        {
            string url = string.Equals(service, "deezer", StringComparison.OrdinalIgnoreCase)
                ? "https://www.deezer.com"
                : "https://open.spotify.com";
            _pendingWebPlayerUrl = url;

            if (_webPlayerView != null && _webPlayerView.CoreWebView2 != null)
            {
                string cur = _webPlayerView.CoreWebView2.Source ?? "";
                if (!cur.StartsWith(url, StringComparison.OrdinalIgnoreCase))
                {
                    _webPlayerView.CoreWebView2.Navigate(url);
                }
                return;
            }

            if (_webPlayerInitTask == null)
            {
                _webPlayerInitTask = InitWebPlayerCoreAsync();
            }
            await _webPlayerInitTask;
            if (_webPlayerView != null && _webPlayerView.CoreWebView2 != null)
            {
                string cur = _webPlayerView.CoreWebView2.Source ?? "";
                if (!cur.StartsWith(_pendingWebPlayerUrl, StringComparison.OrdinalIgnoreCase))
                {
                    _webPlayerView.CoreWebView2.Navigate(_pendingWebPlayerUrl);
                }
            }
        }

        private async Task InitWebPlayerCoreAsync()
        {
            try
            {
                _webPlayerView = new WebView2
                {
                    Size = new Size(480, 320),
                    Location = new Point(0, 0),
                    Visible = true,
                    DefaultBackgroundColor = Color.FromArgb(14, 14, 18),
                };
                Controls.Add(_webPlayerView);
                _webPlayerView.SendToBack();
                _uiView.BringToFront();
                await _webPlayerView.EnsureCoreWebView2Async(_env);
                var core = _webPlayerView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.IsStatusBarEnabled = false;
                core.IsMuted = false;
                core.NavigationStarting += (s, e) =>
                {
                    if (!string.IsNullOrEmpty(e.Uri) && !e.Uri.StartsWith("about:", StringComparison.OrdinalIgnoreCase) && !IsAllowedWebPlayerUri(e.Uri))
                    {
                        e.Cancel = true;
                    }
                };
                core.NewWindowRequested += (s, e) =>
                {
                    e.Handled = true;
                    if (IsAllowedWebPlayerUri(e.Uri))
                    {
                        core.Navigate(e.Uri);
                    }
                    else
                    {
                        NativeWin32.OpenExternal(e.Uri);
                    }
                };
                core.Navigate(_pendingWebPlayerUrl);
            }
            catch
            {
                try
                {
                    if (_webPlayerView != null)
                    {
                        Controls.Remove(_webPlayerView);
                        _webPlayerView.Dispose();
                    }
                }
                catch { }
                _webPlayerView = null;
            }
            finally
            {
                _webPlayerInitTask = null;
            }
        }

        private void UpdateWebPlayerBounds(Dictionary<string, object> p)
        {
            if (_webPlayerView == null) return;
            bool visible = GetBool(p, "visible");
            if (!visible)
            {
                _webPlayerView.Location = new Point(0, 0);
                _webPlayerView.Size = new Size(480, 320);
                _webPlayerView.SendToBack();
                _uiView.BringToFront();
                return;
            }
            float scale = DeviceDpi > 0 ? DeviceDpi / 96f : 1f;
            int x = (int)Math.Round(GetInt(p, "x", 0) * scale);
            int y = (int)Math.Round(GetInt(p, "y", 0) * scale);
            int w = Math.Max(120, (int)Math.Round(GetInt(p, "width", 480) * scale));
            int h = Math.Max(90, (int)Math.Round(GetInt(p, "height", 270) * scale));
            _webPlayerView.Location = new Point(x, y);
            _webPlayerView.Size = new Size(w, h);
            _webPlayerView.BringToFront();
        }

        private void UpdateYtVideoBounds(Dictionary<string, object> p)
        {
            if (_ytVideoFullscreen) return;
            if (_ytVideoView == null || (_videoPipForm != null && !_videoPipForm.IsDisposed)) return;
            bool visible = GetBool(p, "visible");
            if (!visible)
            {
                _ytVideoView.Location = new Point(0, 0);
                _ytVideoView.Size = new Size(480, 320);
                _ytVideoView.SendToBack();
                _uiView.BringToFront();
                return;
            }
            float scale = DeviceDpi > 0 ? DeviceDpi / 96f : 1f;
            int x = (int)Math.Round(GetInt(p, "x", 0) * scale);
            int y = (int)Math.Round(GetInt(p, "y", 0) * scale);
            int w = Math.Max(120, (int)Math.Round(GetInt(p, "width", 480) * scale));
            int h = Math.Max(90, (int)Math.Round(GetInt(p, "height", 270) * scale));
            _ytVideoView.Location = new Point(x, y);
            _ytVideoView.Size = new Size(w, h);
            _ytVideoView.BringToFront();
        }

        private void UpdateYtmVideoBounds(Dictionary<string, object> p)
        {
            if (_ytmView == null) return;
            bool visible = GetBool(p, "visible");
            if (!visible)
            {
                _ytmView.Location = new Point(0, 0);
                _ytmView.Size = new Size(480, 320);
                _ytmView.SendToBack();
                _uiView.BringToFront();
                return;
            }
            float scale = DeviceDpi > 0 ? DeviceDpi / 96f : 1f;
            int x = (int)Math.Round(GetInt(p, "x", 0) * scale);
            int y = (int)Math.Round(GetInt(p, "y", 0) * scale);
            int w = Math.Max(120, (int)Math.Round(GetInt(p, "width", 480) * scale));
            int h = Math.Max(90, (int)Math.Round(GetInt(p, "height", 270) * scale));
            _ytmView.Location = new Point(x, y);
            _ytmView.Size = new Size(w, h);
            _ytmView.BringToFront();
        }

        private static readonly HashSet<string> GoogleMirrorCookieNames = new HashSet<string>(StringComparer.Ordinal)
        {
            "SID", "HSID", "SSID", "APISID", "SAPISID",
            "__Secure-1PSID", "__Secure-3PSID",
            "__Secure-1PAPISID", "__Secure-3PAPISID",
            "__Secure-1PSIDTS", "__Secure-3PSIDTS",
            "__Secure-1PSIDCC", "__Secure-3PSIDCC",
            "SIDCC", "LOGIN_INFO", "SOCS", "CONSENT", "PREF"
        };

        private static bool IsGoogleAuthCookieName(string name)
        {
            return string.Equals(name, "SAPISID", StringComparison.Ordinal) ||
                   string.Equals(name, "__Secure-1PAPISID", StringComparison.Ordinal) ||
                   string.Equals(name, "__Secure-3PAPISID", StringComparison.Ordinal) ||
                   string.Equals(name, "SID", StringComparison.Ordinal) ||
                   string.Equals(name, "__Secure-1PSID", StringComparison.Ordinal) ||
                   string.Equals(name, "__Secure-3PSID", StringComparison.Ordinal);
        }

        private async Task SnapshotYtmCookiesToVaultAsync()
        {
            if (_ytmView == null || _ytmView.CoreWebView2 == null) return;
            var cm = _ytmView.CoreWebView2.CookieManager;
            string[] origins = new[] { "https://music.youtube.com", "https://www.youtube.com", "https://google.com", "https://accounts.google.com" };
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var list = new List<Dictionary<string, object>>();
            bool hasAuth = false;

            foreach (var origin in origins)
            {
                try
                {
                    var cookies = await cm.GetCookiesAsync(origin);
                    foreach (var c in cookies)
                    {
                        if (c == null || string.IsNullOrEmpty(c.Name) || string.IsNullOrEmpty(c.Value)) continue;
                        string key = (c.Domain ?? "") + "|" + (c.Path ?? "/") + "|" + c.Name;
                        if (!seen.Add(key)) continue;
                        if (IsGoogleAuthCookieName(c.Name)) hasAuth = true;
                        list.Add(new Dictionary<string, object>
                        {
                            { "name", c.Name },
                            { "value", c.Value },
                            { "domain", c.Domain ?? ".youtube.com" },
                            { "path", c.Path ?? "/" },
                            { "isHttpOnly", c.IsHttpOnly },
                            { "isSecure", c.IsSecure },
                            { "sameSite", c.SameSite.ToString() },
                        });
                    }
                }
                catch { }
            }

            if (hasAuth && list.Count > 0)
            {
                _storage.SaveProtectedCookies(_json.Serialize(list));
            }
        }

        private async Task RestoreYtmCookiesFromVaultIfMissingAsync(CoreWebView2 core)
        {
            if (core == null) return;
            var cm = core.CookieManager;
            try
            {
                var existing = await cm.GetCookiesAsync("https://music.youtube.com");
                foreach (var c in existing)
                {
                    if (c != null && !string.IsNullOrEmpty(c.Value) &&
                        (string.Equals(c.Name, "SAPISID", StringComparison.Ordinal) ||
                         string.Equals(c.Name, "__Secure-1PAPISID", StringComparison.Ordinal) ||
                         string.Equals(c.Name, "__Secure-3PAPISID", StringComparison.Ordinal)))
                    {
                        return;
                    }
                }
            }
            catch { }

            string raw = _storage.LoadProtectedCookies();
            if (string.IsNullOrWhiteSpace(raw)) return;
            var saved = _json.Deserialize<List<Dictionary<string, object>>>(raw);
            if (saved == null || saved.Count == 0) return;

            int restored = 0;
            DateTime expiry = DateTime.UtcNow.AddDays(365);
            foreach (var item in saved)
            {
                if (item == null) continue;
                string name = GetStr(item, "name");
                string val = GetStr(item, "value");
                string domain = GetStr(item, "domain", ".youtube.com");
                string path = GetStr(item, "path", "/");
                if (string.IsNullOrEmpty(name) || string.IsNullOrEmpty(val)) continue;
                string dl = (domain ?? "").ToLowerInvariant();
                bool domainAllowed =
                    dl == ".youtube.com" || dl == "music.youtube.com" || dl == "www.youtube.com" ||
                    dl == "youtube.com" || dl == ".google.com" || dl == "google.com" ||
                    dl == "accounts.google.com";
                if (!domainAllowed) continue;
                try
                {
                    var cookie = cm.CreateCookie(name, val, domain, string.IsNullOrEmpty(path) ? "/" : path);
                    cookie.IsSecure = GetBool(item, "isSecure") || name.StartsWith("__Secure-", StringComparison.Ordinal) || name.StartsWith("__Host-", StringComparison.Ordinal);
                    cookie.IsHttpOnly = GetBool(item, "isHttpOnly");
                    string ss = GetStr(item, "sameSite", "Lax");
                    cookie.SameSite = ss == "None"
                        ? CoreWebView2CookieSameSiteKind.None
                        : ss == "Strict"
                            ? CoreWebView2CookieSameSiteKind.Strict
                            : CoreWebView2CookieSameSiteKind.Lax;
                    cookie.Expires = expiry;
                    cm.AddOrUpdateCookie(cookie);
                    restored++;
                }
                catch { }
            }
            if (restored > 0)
            {
                DiagLog("ytm:vaultRestored count=" + restored);
            }
        }

        private async Task<object> ImportYtmCookiesAsync(Dictionary<string, object> p)
        {
            if (_ytmView == null || _ytmView.CoreWebView2 == null)
            {
                return new Dictionary<string, object> { { "ok", false }, { "error", "YouTube Music WebView2 engine is not ready" } };
            }
            var cm = _ytmView.CoreWebView2.CookieManager;
            var cookies = p.ContainsKey("cookies") ? p["cookies"] as System.Collections.ArrayList : null;
            if (cookies == null || cookies.Count == 0)
            {
                return new Dictionary<string, object> { { "ok", false }, { "error", "Cookies list is empty" } };
            }
            int count = 0;
            int authCount = 0;
            var skipped = new List<string>();
            DateTime expiry = DateTime.UtcNow.AddDays(365);
            foreach (var obj in cookies)
            {
                var c = obj as Dictionary<string, object>;
                if (c == null) continue;
                string name = GetStr(c, "name");
                string val = GetStr(c, "value");
                if (string.IsNullOrEmpty(name)) continue;
                bool isHostPrefixed = name.StartsWith("__Host-", StringComparison.Ordinal);
                bool isAuthCookie =
                    string.Equals(name, "SAPISID", StringComparison.Ordinal) ||
                    string.Equals(name, "__Secure-1PAPISID", StringComparison.Ordinal) ||
                    string.Equals(name, "__Secure-3PAPISID", StringComparison.Ordinal);
                bool is3pCookie =
                    name.StartsWith("__Secure-3P", StringComparison.Ordinal) ||
                    name.StartsWith("__Host-3P", StringComparison.Ordinal);
                string domain = isHostPrefixed ? "music.youtube.com" : GetStr(c, "domain", ".youtube.com");
                string dl = (domain ?? "").ToLowerInvariant();
                bool domainAllowed =
                    dl == ".youtube.com" || dl == "music.youtube.com" || dl == "www.youtube.com" ||
                    dl == "youtube.com" || dl == ".google.com" || dl == "google.com";
                if (!domainAllowed) { skipped.Add(name); continue; }

                bool needsJsRead = isAuthCookie;
                var sameSite = is3pCookie
                    ? CoreWebView2CookieSameSiteKind.None
                    : CoreWebView2CookieSameSiteKind.Lax;
                try
                {
                    var cookie = cm.CreateCookie(name, val, domain, "/");
                    cookie.IsSecure = true;
                    cookie.IsHttpOnly = !needsJsRead;
                    cookie.SameSite = sameSite;
                    cookie.Expires = expiry;
                    cm.AddOrUpdateCookie(cookie);
                    count++;
                    if (isAuthCookie && !string.IsNullOrEmpty(val)) authCount++;

                    // Mirror Google-wide auth & rotation cookies onto .google.com so RotateCookies can renew PSIDTS
                    if (!isHostPrefixed && GoogleMirrorCookieNames.Contains(name))
                    {
                        try
                        {
                            bool isConsent = string.Equals(name, "SOCS", StringComparison.Ordinal) ||
                                             string.Equals(name, "CONSENT", StringComparison.Ordinal);
                            var gCookie = cm.CreateCookie(name, val, ".google.com", "/");
                            gCookie.IsSecure = true;
                            gCookie.IsHttpOnly = isConsent ? false : !needsJsRead;
                            gCookie.SameSite = isConsent ? CoreWebView2CookieSameSiteKind.None : sameSite;
                            gCookie.Expires = expiry;
                            cm.AddOrUpdateCookie(gCookie);
                        }
                        catch { }
                    }
                }
                catch
                {
                    skipped.Add(name);
                }
            }
            if (skipped.Count > 0)
            {
                DiagLog("auth:importYtmCookies skipped=" + string.Join(",", skipped.ToArray()));
            }
            if (count == 0 || authCount == 0)
            {
                return new Dictionary<string, object>
                {
                    { "ok", false },
                    { "count", count },
                    { "authCount", authCount },
                    { "error", "Failed to import YouTube auth cookies (SAPISID) into WebView2" }
                };
            }
            try { await SnapshotYtmCookiesToVaultAsync(); } catch { }
            _ytmReady = false;
            _ytmConsentRequired = false;
            DiagLog("auth:importYtmCookies count=" + count + " authCount=" + authCount);
            _ytmView.CoreWebView2.Navigate("https://music.youtube.com");
            if (_ytVideoView != null && _ytVideoView.CoreWebView2 != null)
            {
                _ytVideoReady = false;
                try { _ytVideoView.CoreWebView2.Navigate("https://www.youtube.com"); } catch { }
            }
            int waitNav = 0;
            while (!_ytmReady && !_ytmConsentRequired && waitNav < 12000)
            {
                await Task.Delay(100);
                waitNav += 100;
            }
            string finalUrl = _ytmView.CoreWebView2.Source ?? "";
            return new Dictionary<string, object>
            {
                { "ok", true },
                { "count", count },
                { "authCount", authCount },
                { "navCompleted", _ytmReady },
                { "needsConsent", _ytmConsentRequired },
                { "url", finalUrl }
            };
        }

        private bool ToggleMiniPlayer(string mode)
        {
            if (_miniForm != null && !_miniForm.IsDisposed && _miniForm.Visible)
            {
                _miniForm.Hide();
                return false;
            }
            if (_miniForm == null || _miniForm.IsDisposed)
            {
                _miniForm = new MiniPlayerForm(
                    _env,
                    _wwwDir,
                    _appIcon,
                    null,
                    mode,
                    (cmd, val) =>
                    {
                        if (cmd == "focusMain")
                        {
                            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                            Activate();
                            BringToFront();
                            return;
                        }
                        if (cmd == "saveMiniMode")
                        {
                            PushUiEvent("mini:modeChanged", val);
                            return;
                        }
                        PushUiEvent("mini:command", new Dictionary<string, object> { { "type", cmd }, { "value", val } });
                    },
                    (x, y) => { /* position kept live while open */ }
                );
            }
            _miniForm.Show();
            return true;
        }

        private void LoadWindowBoundsFromSettings()
        {
            try
            {
                string raw = _storage.ReadJsonRaw("settings.json", "{}");
                var d = _json.Deserialize<Dictionary<string, object>>(raw);
                if (d == null) return;
                if (d.ContainsKey("appleStorefront") && d["appleStorefront"] != null)
                {
                    string sf = d["appleStorefront"].ToString();
                    if (!string.IsNullOrEmpty(sf) && sf != "auto") _appleStorefront = sf;
                }
                if (d.ContainsKey("windowBounds"))
                {
                    var wb = d["windowBounds"] as Dictionary<string, object>;
                    if (wb != null)
                    {
                        int w = GetInt(wb, "width", 1280);
                        int h = GetInt(wb, "height", 820);
                        Size = new Size(Math.Max(920, w), Math.Max(620, h));
                        if (GetBool(wb, "maximized")) WindowState = FormWindowState.Maximized;
                    }
                }
            }
            catch { }
        }

        private void SaveWindowBoundsToSettings()
        {
            try
            {
                string raw = _storage.ReadJsonRaw("settings.json", "{}");
                var d = _json.Deserialize<Dictionary<string, object>>(raw) ?? new Dictionary<string, object>();
                var b = _ytVideoFullscreen
                    ? _preFsBounds
                    : (WindowState == FormWindowState.Normal ? Bounds : RestoreBounds);
                bool isMax = _ytVideoFullscreen
                    ? (_preFsWindowState == FormWindowState.Maximized)
                    : (WindowState == FormWindowState.Maximized);
                d["windowBounds"] = new Dictionary<string, object>
                {
                    { "width", b.Width },
                    { "height", b.Height },
                    { "maximized", isMax },
                };
                _storage.WriteJsonRaw("settings.json", _json.Serialize(d));
            }
            catch { }
        }

        private void SafeBeginInvoke(Action action)
        {
            try
            {
                if (!IsDisposed && IsHandleCreated)
                {
                    BeginInvoke(action);
                }
            }
            catch { }
        }

        private static string GetStr(Dictionary<string, object> d, string k, string def = "")
        {
            object v;
            if (!d.TryGetValue(k, out v) || v == null) return def;
            string s = v.ToString();
            return string.IsNullOrEmpty(s) ? def : s;
        }

        private static bool GetBool(Dictionary<string, object> d, string k)
        {
            object v;
            if (!d.TryGetValue(k, out v) || v == null) return false;
            if (v is bool) return (bool)v;
            bool b;
            return bool.TryParse(v.ToString(), out b) && b;
        }

        private static int GetInt(Dictionary<string, object> d, string k, int def = 0)
        {
            object v;
            if (!d.TryGetValue(k, out v) || v == null) return def;
            try { return Convert.ToInt32(v); } catch { return def; }
        }
    }
}
