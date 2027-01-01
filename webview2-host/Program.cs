using System;
using System.IO;
using System.Windows.Forms;

namespace SonoraHost
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            Application.ThreadException += (s, e) => LogError("ThreadException", e.Exception);
            AppDomain.CurrentDomain.UnhandledException += (s, e) =>
                LogError("UnhandledException", e.ExceptionObject as Exception);

            string dataDirOverride = null;
            string smokeOutDir = null;
            if (args != null)
            {
                foreach (string raw in args)
                {
                    string a = raw ?? "";
                    if (a.StartsWith("--data-dir=", StringComparison.OrdinalIgnoreCase))
                    {
                        dataDirOverride = a.Substring(11).Trim('"');
                    }
                    else if (a.StartsWith("--smoke-test=", StringComparison.OrdinalIgnoreCase))
                    {
                        smokeOutDir = a.Substring(13).Trim('"');
                    }
                }
            }

            NativeWin32.EnsureWebView2RuntimeOrWarn();

            using (var form = new MainForm(dataDirOverride, smokeOutDir))
            {
                Application.Run(form);
            }
        }

        private static void LogError(string kind, Exception ex)
        {
            try
            {
                string dir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    "Velora"
                );
                Directory.CreateDirectory(dir);
                string line = DateTime.UtcNow.ToString("o") + " [" + kind + "] " + (ex != null ? ex.ToString() : "null") + Environment.NewLine;
                File.AppendAllText(Path.Combine(dir, "host-errors.log"), line);
            }
            catch { }
        }
    }
}
