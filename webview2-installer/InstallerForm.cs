using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace VeloraInstaller
{
    internal static class Program
    {
        private const string AppName = "Velora";
        private const string AppVersion = "3.1.4";
        private const string UninstallRegPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Velora";

        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool uninstall = false;
            bool silent = false;
            bool noShortcuts = false;
            string customDir = null;

            string exeName = Path.GetFileName(Application.ExecutablePath) ?? "";
            if (exeName.IndexOf("uninstall", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                uninstall = true;
            }

            foreach (var raw in args)
            {
                string a = raw ?? "";
                if (a.Equals("--uninstall", StringComparison.OrdinalIgnoreCase)) uninstall = true;
                else if (a.Equals("--silent", StringComparison.OrdinalIgnoreCase)) silent = true;
                else if (a.Equals("--no-shortcuts", StringComparison.OrdinalIgnoreCase)) noShortcuts = true;
                else if (a.StartsWith("--dir=", StringComparison.OrdinalIgnoreCase)) customDir = a.Substring(6).Trim('"');
            }

            if (uninstall)
            {
                return RunUninstall(silent);
            }

            if (silent)
            {
                string dir = string.IsNullOrEmpty(customDir) ? DefaultInstallDir() : customDir;
                try
                {
                    PerformInstall(dir, !noShortcuts, !noShortcuts, null);
                    return 0;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine(ex.Message);
                    return 1;
                }
            }

            using (var form = new InstallerForm(string.IsNullOrEmpty(customDir) ? DefaultInstallDir() : customDir))
            {
                Application.Run(form);
            }
            return 0;
        }

        public static string DefaultInstallDir()
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Velora"
            );
        }

        private static bool IsSafeInstallDir(string dir)
        {
            if (string.IsNullOrWhiteSpace(dir)) return false;
            try
            {
                string full = Path.GetFullPath(dir).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                string root = Path.GetPathRoot(full);
                if (root != null && string.Equals(full, root.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar), StringComparison.OrdinalIgnoreCase))
                    return false;
                if (full.IndexOfAny(new[] { '"', '&', '|', '%', '^', '(', ')', '<', '>', ';', '\r', '\n' }) >= 0)
                    return false;
                string[] forbidden = new[]
                {
                    Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
                    Environment.GetFolderPath(Environment.SpecialFolder.Windows),
                    Environment.GetFolderPath(Environment.SpecialFolder.System),
                    Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                    Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                    Path.GetTempPath().TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar),
                };
                foreach (var f in forbidden)
                {
                    if (!string.IsNullOrEmpty(f) &&
                        string.Equals(full, f.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar), StringComparison.OrdinalIgnoreCase))
                        return false;
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static void PerformInstall(
            string targetDir,
            bool desktopShortcut,
            bool startMenuShortcut,
            Action<int, string> progress
        )
        {
            if (!IsSafeInstallDir(targetDir))
                throw new InvalidOperationException("Invalid installation directory. Choose a dedicated subfolder such as LocalAppData\\Velora.");

            if (progress != null) progress(5, "Подготовка папки установки...");
            Directory.CreateDirectory(targetDir);

            string targetPrefix = Path.GetFullPath(targetDir).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;

            // Stop running Velora.exe inside target directory if updating
            try
            {
                foreach (var p in Process.GetProcessesByName("Velora"))
                {
                    using (p)
                    {
                        try
                        {
                            if (p.MainModule != null &&
                                p.MainModule.FileName.StartsWith(targetPrefix, StringComparison.OrdinalIgnoreCase))
                            {
                                p.Kill();
                                p.WaitForExit(2000);
                            }
                        }
                        catch { }
                    }
                }
            }
            catch { }

            if (progress != null) progress(15, "Распаковка файлов Velora...");
            var asm = Assembly.GetExecutingAssembly();
            using (var resStream = asm.GetManifestResourceStream("VeloraPayload.zip"))
            {
                if (resStream == null) throw new InvalidOperationException("Встроенный архив не найден.");
                using (var archive = new ZipArchive(resStream, ZipArchiveMode.Read))
                {
                    int total = Math.Max(1, archive.Entries.Count);
                    int done = 0;
                    foreach (var entry in archive.Entries)
                    {
                        // Skip POSIX symlink entries
                        int unixType = (entry.ExternalAttributes >> 16) & 0xF000;
                        if (unixType == 0xA000) continue;

                        string destPath = Path.GetFullPath(Path.Combine(targetDir, entry.FullName));
                        if (!destPath.StartsWith(targetPrefix, StringComparison.OrdinalIgnoreCase) &&
                            !string.Equals(destPath, Path.GetFullPath(targetDir), StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }
                        if (string.IsNullOrEmpty(entry.Name))
                        {
                            Directory.CreateDirectory(destPath);
                        }
                        else
                        {
                            string parentDir = Path.GetDirectoryName(destPath);
                            Directory.CreateDirectory(parentDir);
                            if (HasReparsePointAncestor(parentDir, targetPrefix)) continue;
                            entry.ExtractToFile(destPath, true);
                        }
                        done++;
                        if (progress != null)
                        {
                            int pct = 15 + (int)(70.0 * done / total);
                            progress(pct, "Копирование: " + entry.Name);
                        }
                    }
                }
            }

            if (progress != null) progress(88, "Сохранение деинсталлятора...");
            string selfExe = Assembly.GetExecutingAssembly().Location;
            string uninstallExe = Path.Combine(targetDir, "Uninstall.exe");
            try
            {
                if (!string.Equals(Path.GetFullPath(selfExe), Path.GetFullPath(uninstallExe), StringComparison.OrdinalIgnoreCase))
                {
                    File.Copy(selfExe, uninstallExe, true);
                }
            }
            catch { }

            string VeloraExe = Path.Combine(targetDir, "Velora.exe");
            string iconPath = Path.Combine(targetDir, "icon.ico");

            if (desktopShortcut)
            {
                if (progress != null) progress(92, "Создание ярлыка на Рабочем столе...");
                string lnk = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    "Velora.lnk"
                );
                CreateShortcut(lnk, VeloraExe, targetDir, iconPath, "Velora — Apple Music & YouTube Music");
            }

            if (startMenuShortcut)
            {
                if (progress != null) progress(95, "Добавление в меню «Пуск»...");
                string lnk = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                    "Velora.lnk"
                );
                CreateShortcut(lnk, VeloraExe, targetDir, iconPath, "Velora — Apple Music & YouTube Music");
            }

            if (progress != null) progress(98, "Регистрация в Windows...");
            try
            {
                using (var key = Registry.CurrentUser.CreateSubKey(UninstallRegPath))
                {
                    if (key != null)
                    {
                        key.SetValue("DisplayName", AppName);
                        key.SetValue("DisplayVersion", AppVersion);
                        key.SetValue("Publisher", "Velora");
                        key.SetValue("DisplayIcon", File.Exists(iconPath) ? iconPath : VeloraExe);
                        key.SetValue("InstallLocation", targetDir);
                        key.SetValue("UninstallString", "\"" + uninstallExe + "\" --uninstall");
                        key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                        key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                    }
                }
            }
            catch { }

            if (progress != null) progress(100, "Установка завершена!");
        }

        private static bool HasReparsePointAncestor(string dir, string stopPrefix)
        {
            string cur = Path.GetFullPath(dir);
            string stop = stopPrefix.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            while (!string.IsNullOrEmpty(cur) && cur.Length >= stop.Length)
            {
                try
                {
                    if ((File.GetAttributes(cur) & FileAttributes.ReparsePoint) != 0) return true;
                }
                catch { return true; }
                if (string.Equals(cur.TrimEnd(Path.DirectorySeparatorChar), stop, StringComparison.OrdinalIgnoreCase)) break;
                string parent = Path.GetDirectoryName(cur);
                if (string.Equals(parent, cur, StringComparison.OrdinalIgnoreCase)) break;
                cur = parent;
            }
            return false;
        }

        private static int RunUninstall(bool silent)
        {
            if (!silent)
            {
                var confirm = MessageBox.Show(
                    "Удалить приложение Velora с этого компьютера?",
                    "Удаление Velora",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question
                );
                if (confirm != DialogResult.Yes) return 0;
            }

            string exeDir = Path.GetDirectoryName(Application.ExecutablePath);
            string installDir = null;
            if (!string.IsNullOrEmpty(exeDir) && File.Exists(Path.Combine(exeDir, "Velora.exe")))
            {
                installDir = exeDir;
            }
            if (string.IsNullOrEmpty(installDir))
            {
                try
                {
                    using (var key = Registry.CurrentUser.OpenSubKey(UninstallRegPath))
                    {
                        if (key != null) installDir = key.GetValue("InstallLocation") as string;
                    }
                }
                catch { }
            }
            if (string.IsNullOrEmpty(installDir)) installDir = exeDir;

            try
            {
                if (!string.IsNullOrEmpty(installDir) && Directory.Exists(installDir) && IsSafeInstallDir(installDir))
                {
                    string safeDir = Path.GetFullPath(installDir);
                    string targetPrefix = safeDir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
                    foreach (var p in Process.GetProcessesByName("Velora"))
                    {
                        using (p)
                        {
                            try
                            {
                                if (p.MainModule != null &&
                                    p.MainModule.FileName.StartsWith(targetPrefix, StringComparison.OrdinalIgnoreCase))
                                {
                                    p.Kill();
                                    p.WaitForExit(2000);
                                }
                            }
                            catch { }
                        }
                    }
                }
            }
            catch { }

            try
            {
                string desktopLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Velora.lnk");
                if (File.Exists(desktopLnk)) File.Delete(desktopLnk);
                string startLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Velora.lnk");
                if (File.Exists(startLnk)) File.Delete(startLnk);
                Registry.CurrentUser.DeleteSubKeyTree(UninstallRegPath, false);
            }
            catch { }

            if (!silent)
            {
                MessageBox.Show("Velora удалена.", "Удаление завершено", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }

            try
            {
                if (!string.IsNullOrEmpty(installDir) && Directory.Exists(installDir) && IsSafeInstallDir(installDir))
                {
                    string safeDir = Path.GetFullPath(installDir);
                    string escapedPs = safeDir.Replace("'", "''");
                    int myPid = Process.GetCurrentProcess().Id;
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = "powershell.exe",
                        Arguments = "-NoProfile -NonInteractive -WindowStyle Hidden -Command \"Wait-Process -Id " + myPid + " -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 500; Remove-Item -LiteralPath '" + escapedPs + "' -Recurse -Force -ErrorAction SilentlyContinue\"",
                        CreateNoWindow = true,
                        UseShellExecute = false,
                    });
                }
            }
            catch { }
            return 0;
        }

        private static void CreateShortcut(string shortcutPath, string targetPath, string workingDir, string iconPath, string description)
        {
            object shell = null;
            object shortcut = null;
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                shell = Activator.CreateInstance(shellType);
                shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
                Type scType = shortcut.GetType();
                scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath });
                scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workingDir });
                scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { description });
                if (File.Exists(iconPath))
                {
                    scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { iconPath });
                }
                scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
            }
            catch { }
            finally
            {
                if (shortcut != null) try { Marshal.ReleaseComObject(shortcut); } catch { }
                if (shell != null) try { Marshal.ReleaseComObject(shell); } catch { }
            }
        }
    }

    internal sealed class InstallerForm : Form
    {
        private readonly TextBox _dirBox;
        private readonly CheckBox _chkDesktop;
        private readonly CheckBox _chkStart;
        private readonly CheckBox _chkLaunch;
        private readonly ProgressBar _progress;
        private readonly Label _statusLabel;
        private readonly Button _installBtn;
        private readonly Button _browseBtn;

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        public InstallerForm(string initialDir)
        {
            Text = "Install Velora 3.1.4";
            Size = new Size(520, 390);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(18, 18, 22);
            ForeColor = Color.FromArgb(245, 245, 247);
            Font = new Font("Segoe UI", 9.5f);

            var title = new Label
            {
                Text = "Velora 3.1.4",
                Location = new Point(28, 22),
                Size = new Size(440, 32),
                Font = new Font("Segoe UI", 18f, FontStyle.Bold),
                ForeColor = Color.White,
            };
            var sub = new Label
            {
                Text = "Apple Music и YouTube Music в одном лёгком приложении (Windows 10 / 11)",
                Location = new Point(28, 56),
                Size = new Size(460, 22),
                ForeColor = Color.FromArgb(170, 170, 182),
            };

            var dirLabel = new Label
            {
                Text = "Папка установки:",
                Location = new Point(28, 96),
                Size = new Size(200, 20),
                ForeColor = Color.FromArgb(215, 215, 225),
            };

            _dirBox = new TextBox
            {
                Text = initialDir,
                Location = new Point(28, 120),
                Size = new Size(372, 28),
                BackColor = Color.FromArgb(30, 30, 36),
                ForeColor = Color.White,
                BorderStyle = BorderStyle.FixedSingle,
            };

            _browseBtn = new Button
            {
                Text = "Обзор...",
                Location = new Point(408, 118),
                Size = new Size(80, 28),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(40, 40, 48),
                ForeColor = Color.White,
            };
            _browseBtn.FlatAppearance.BorderColor = Color.FromArgb(65, 65, 76);
            _browseBtn.Click += (s, e) =>
            {
                using (var dlg = new FolderBrowserDialog())
                {
                    dlg.SelectedPath = _dirBox.Text;
                    if (dlg.ShowDialog(this) == DialogResult.OK)
                    {
                        _dirBox.Text = Path.Combine(dlg.SelectedPath, "Velora");
                    }
                }
            };

            _chkDesktop = new CheckBox
            {
                Text = "Создать ярлык на Рабочем столе",
                Checked = true,
                Location = new Point(28, 166),
                Size = new Size(340, 24),
                ForeColor = Color.FromArgb(230, 230, 238),
            };
            _chkStart = new CheckBox
            {
                Text = "Добавить в меню «Пуск»",
                Checked = true,
                Location = new Point(28, 194),
                Size = new Size(340, 24),
                ForeColor = Color.FromArgb(230, 230, 238),
            };
            _chkLaunch = new CheckBox
            {
                Text = "Запустить Velora после установки",
                Checked = true,
                Location = new Point(28, 222),
                Size = new Size(340, 24),
                ForeColor = Color.FromArgb(230, 230, 238),
            };

            _progress = new ProgressBar
            {
                Location = new Point(28, 260),
                Size = new Size(460, 14),
                Minimum = 0,
                Maximum = 100,
                Style = ProgressBarStyle.Continuous,
            };

            _statusLabel = new Label
            {
                Text = "Готово к установке (права администратора не требуются)",
                Location = new Point(28, 280),
                Size = new Size(460, 20),
                Font = new Font("Segoe UI", 8.5f),
                ForeColor = Color.FromArgb(165, 165, 178),
            };

            _installBtn = new Button
            {
                Text = "Установить",
                Location = new Point(358, 308),
                Size = new Size(130, 36),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(250, 36, 60),
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 10f, FontStyle.Bold),
            };
            _installBtn.FlatAppearance.BorderSize = 0;
            _installBtn.Click += async (s, e) => await RunInstallAsync();

            Controls.AddRange(new Control[]
            {
                title, sub, dirLabel, _dirBox, _browseBtn,
                _chkDesktop, _chkStart, _chkLaunch,
                _progress, _statusLabel, _installBtn
            });

            Shown += (s, e) =>
            {
                try
                {
                    int one = 1;
                    DwmSetWindowAttribute(Handle, 20, ref one, sizeof(int));
                }
                catch { }
            };
        }

        private async Task RunInstallAsync()
        {
            string target = _dirBox.Text.Trim();
            if (string.IsNullOrEmpty(target))
            {
                MessageBox.Show("Укажите папку установки.", "Velora", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            bool desktop = _chkDesktop.Checked;
            bool start = _chkStart.Checked;
            bool launch = _chkLaunch.Checked;

            _installBtn.Enabled = false;
            _browseBtn.Enabled = false;
            _dirBox.Enabled = false;

            try
            {
                await Task.Run(() =>
                {
                    Program.PerformInstall(target, desktop, start, (pct, msg) =>
                    {
                        BeginInvoke((Action)(() =>
                        {
                            _progress.Value = Math.Max(0, Math.Min(100, pct));
                            _statusLabel.Text = msg;
                        }));
                    });
                });

                if (launch)
                {
                    string exe = Path.Combine(target, "Velora.exe");
                    if (File.Exists(exe))
                    {
                        Process.Start(new ProcessStartInfo
                        {
                            FileName = exe,
                            WorkingDirectory = target,
                            UseShellExecute = true,
                        });
                    }
                }
                Close();
            }
            catch (Exception ex)
            {
                MessageBox.Show("Ошибка установки:\n" + ex.Message, "Velora", MessageBoxButtons.OK, MessageBoxIcon.Error);
                _installBtn.Enabled = true;
                _browseBtn.Enabled = true;
                _dirBox.Enabled = true;
            }
        }
    }
}
