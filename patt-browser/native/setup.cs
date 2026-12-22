// Patt Browser GUI installer for Windows (built by tools/build_release.py).
// Single self-contained EXE: embeds payload.zip and installs the native host,
// bundled xray.exe, extension files, native-messaging registry entries and an
// uninstall entry in "Apps & Features". C# 5 / .NET Framework 4.x compatible.

using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Win32;

namespace PattBrowserSetup
{
    static class Program
    {
        internal const string HostName = "__HOST_NAME__";
        internal const string ChromeExtId = "__CHROME_EXT_ID__";
        internal const string FirefoxExtId = "__FIREFOX_EXT_ID__";
        internal const string Version = "__VERSION__";
        internal const string ProductName = "پت کروم";

        internal static string DataDir
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PattChrome"); }
        }

        internal static string ChromeExtDir { get { return Path.Combine(DataDir, "extension", "chrome"); } }
        internal static string FirefoxExtDir { get { return Path.Combine(DataDir, "extension", "firefox"); } }
        internal static string HostExe { get { return Path.Combine(DataDir, "patt-chrome-host.exe"); } }
        internal static string InstalledSetupExe { get { return Path.Combine(DataDir, "PattBrowser-Setup.exe"); } }

        internal static string SelfExe
        {
            get { return Path.GetFullPath(Assembly.GetExecutingAssembly().Location); }
        }

        internal static string LogPath
        {
            get { return Path.Combine(Path.GetTempPath(), "PattBrowser-Setup.log"); }
        }

        internal static void Log(string message)
        {
            try
            {
                File.AppendAllText(LogPath, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + message + Environment.NewLine, new UTF8Encoding(false));
            }
            catch { }
        }

        [STAThread]
        static int Main(string[] args)
        {
            bool silent = HasArg(args, "--silent") || HasArg(args, "/S");
            bool uninstall = HasArg(args, "--uninstall") || HasArg(args, "/uninstall");
            bool noOpen = HasArg(args, "--no-open");

            if (silent)
            {
                try
                {
                    if (uninstall) UninstallCore();
                    else InstallCore();
                    return 0;
                }
                catch (Exception ex)
                {
                    Log("SILENT FAILED: " + ex);
                    return 1;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            if (uninstall)
            {
                DialogResult r = MessageBox.Show(
                    "برنامهٔ پت کروم حذف شود؟\n\nهستهٔ Xray، فایل‌های افزونه و ثبت Native Messaging حذف می‌شوند. خود افزونه را باید از صفحهٔ افزونه‌های مرورگر دستی پاک کنی.",
                    "حذف نصب پت کروم", MessageBoxButtons.YesNo, MessageBoxIcon.Question,
                    MessageBoxDefaultButton.Button2, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
                if (r == DialogResult.Yes)
                {
                    try
                    {
                        UninstallCore();
                        MessageBox.Show(
                            "حذف کامل شد.\nاگر افزونه هنوز در Chrome/Firefox نصب است، از صفحهٔ افزونه‌ها حذفش کن.",
                            "پت کروم", MessageBoxButtons.OK, MessageBoxIcon.Information,
                            MessageBoxDefaultButton.Button1, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
                    }
                    catch (Exception ex)
                    {
                        Log("UNINSTALL FAILED: " + ex);
                        MessageBox.Show("حذف با خطا مواجه شد:\n" + ex.Message, "پت کروم", MessageBoxButtons.OK, MessageBoxIcon.Error,
                            MessageBoxDefaultButton.Button1, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
                    }
                }
                return 0;
            }

            Application.Run(new SetupForm(noOpen));
            return 0;
        }

        static bool HasArg(string[] args, string name)
        {
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], name, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        // ------------------------------------------------------------- install

        internal static void InstallCore()
        {
            Directory.CreateDirectory(DataDir);
            StopRunningXray();

            string payloadPath = Path.Combine(Path.GetTempPath(), "patt-payload-" + Guid.NewGuid().ToString("N") + ".zip");
            string extractDir = Path.Combine(DataDir, "_extract_" + Guid.NewGuid().ToString("N"));
            try
            {
                using (Stream res = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
                {
                    if (res == null) throw new Exception("Installation payload is missing from the setup executable.");
                    using (FileStream fs = File.Create(payloadPath))
                    {
                        byte[] buf = new byte[81920];
                        int n;
                        while ((n = res.Read(buf, 0, buf.Length)) > 0) fs.Write(buf, 0, n);
                    }
                }
                ZipFile.ExtractToDirectory(payloadPath, extractDir);

                string extSrc = Path.Combine(extractDir, "extension");
                string extDst = Path.Combine(DataDir, "extension");
                if (Directory.Exists(extDst)) Directory.Delete(extDst, true);
                Directory.CreateDirectory(extDst);
                CopyDirectory(Path.Combine(extSrc, "chrome"), Path.Combine(extDst, "chrome"));
                CopyDirectory(Path.Combine(extSrc, "firefox"), Path.Combine(extDst, "firefox"));

                CopyFile(Path.Combine(extractDir, "patt-chrome-host.exe"), HostExe);
                CopyFile(Path.Combine(extractDir, "xray.exe"), Path.Combine(DataDir, "xray.exe"));
                CopyFile(Path.Combine(extractDir, "xray-LICENSE.txt"), Path.Combine(DataDir, "xray-LICENSE.txt"));
                string readme = Path.Combine(extractDir, "README.md");
                if (File.Exists(readme)) CopyFile(readme, Path.Combine(DataDir, "README.md"));
            }
            finally
            {
                try { if (File.Exists(payloadPath)) File.Delete(payloadPath); } catch { }
                try { if (Directory.Exists(extractDir)) Directory.Delete(extractDir, true); } catch { }
            }

            // Keep a copy of this setup executable for uninstall / repair.
            try
            {
                string self = SelfExe;
                string installed = InstalledSetupExe;
                if (!string.Equals(self, installed, StringComparison.OrdinalIgnoreCase))
                {
                    File.Copy(self, installed, true);
                }
            }
            catch (Exception ex) { Log("copy self failed: " + ex.Message); }

            // Native messaging manifests contain absolute paths for this user.
            string manifestChromePath = Path.Combine(DataDir, "manifest-chrome.json");
            string manifestFirefoxPath = Path.Combine(DataDir, "manifest-firefox.json");
            string pathJson = HostExe.Replace("\\", "\\\\");
            string chromeManifest =
                "{\r\n" +
                "  \"name\": \"" + HostName + "\",\r\n" +
                "  \"description\": \"Patt Browser local Xray host\",\r\n" +
                "  \"path\": \"" + pathJson + "\",\r\n" +
                "  \"type\": \"stdio\",\r\n" +
                "  \"allowed_origins\": [\r\n" +
                "    \"chrome-extension://" + ChromeExtId + "/\"\r\n" +
                "  ]\r\n" +
                "}\r\n";
            string firefoxManifest =
                "{\r\n" +
                "  \"name\": \"" + HostName + "\",\r\n" +
                "  \"description\": \"Patt Browser local Xray host\",\r\n" +
                "  \"path\": \"" + pathJson + "\",\r\n" +
                "  \"type\": \"stdio\",\r\n" +
                "  \"allowed_extensions\": [\r\n" +
                "    \"" + FirefoxExtId + "\"\r\n" +
                "  ]\r\n" +
                "}\r\n";
            File.WriteAllText(manifestChromePath, chromeManifest, new UTF8Encoding(false));
            File.WriteAllText(manifestFirefoxPath, firefoxManifest, new UTF8Encoding(false));

            RegisterNativeHost(@"Software\Google\Chrome\NativeMessagingHosts\" + HostName, manifestChromePath);
            RegisterNativeHost(@"Software\Chromium\NativeMessagingHosts\" + HostName, manifestChromePath);
            RegisterNativeHost(@"Software\Microsoft\Edge\NativeMessagingHosts\" + HostName, manifestChromePath);
            RegisterNativeHost(@"Software\Mozilla\NativeMessagingHosts\" + HostName, manifestFirefoxPath);

            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\PattBrowser"))
            {
                if (k != null)
                {
                    k.SetValue("DisplayName", "پت کروم (Patt Browser)");
                    k.SetValue("DisplayVersion", Version);
                    k.SetValue("Publisher", "Patt Browser");
                    k.SetValue("InstallLocation", DataDir);
                    k.SetValue("DisplayIcon", InstalledSetupExe);
                    k.SetValue("UninstallString", "\"" + InstalledSetupExe + "\" --uninstall");
                    k.SetValue("QuietUninstallString", "\"" + InstalledSetupExe + "\" --uninstall --silent");
                    k.SetValue("NoModify", 1, RegistryValueKind.DWord);
                    k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                    try
                    {
                        long kb = DirectorySizeKb(DataDir);
                        k.SetValue("EstimatedSize", (int)Math.Min(kb, int.MaxValue), RegistryValueKind.DWord);
                    }
                    catch { }
                }
            }
            Log("Installed version " + Version + " to " + DataDir);
        }

        // ------------------------------------------------------------- uninstall

        internal static void UninstallCore()
        {
            StopRunningXray();
            DeleteKey(@"Software\Google\Chrome\NativeMessagingHosts\" + HostName);
            DeleteKey(@"Software\Chromium\NativeMessagingHosts\" + HostName);
            DeleteKey(@"Software\Microsoft\Edge\NativeMessagingHosts\" + HostName);
            DeleteKey(@"Software\Mozilla\NativeMessagingHosts\" + HostName);
            DeleteKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\PattBrowser");

            string dataDir = Path.GetFullPath(DataDir);
            string self = SelfExe;
            bool selfInside = self.StartsWith(dataDir + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);

            if (Directory.Exists(dataDir))
            {
                foreach (string file in Directory.GetFiles(dataDir))
                {
                    try
                    {
                        if (!string.Equals(Path.GetFullPath(file), self, StringComparison.OrdinalIgnoreCase)) File.Delete(file);
                    }
                    catch { }
                }
                foreach (string dir in Directory.GetDirectories(dataDir))
                {
                    try { Directory.Delete(dir, true); } catch { }
                }
            }

            if (selfInside)
            {
                // Delete the running setup exe and remaining folder once this process exits.
                string cmdArgs = "/c for /L %i in (1,1,120) do @(del /f /q \"" + self + "\" >nul 2>&1 & " +
                                 "if not exist \"" + self + "\" (rmdir /s /q \"" + dataDir + "\" >nul 2>&1 & exit) & " +
                                 "ping 127.0.0.1 -n 2 >nul)";
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", cmdArgs);
                    psi.CreateNoWindow = true;
                    psi.UseShellExecute = false;
                    psi.WindowStyle = ProcessWindowStyle.Hidden;
                    Process.Start(psi);
                }
                catch { }
            }
            else
            {
                try { if (Directory.Exists(dataDir)) Directory.Delete(dataDir, true); } catch { }
            }
            Log("Uninstalled");
        }

        // ------------------------------------------------------------- helpers

        internal static void StopRunningXray()
        {
            try
            {
                string statePath = Path.Combine(DataDir, "state.json");
                if (!File.Exists(statePath)) return;
                string text = File.ReadAllText(statePath, Encoding.UTF8);
                Match m = Regex.Match(text, "\"pid\"\\s*:\\s*(\\d+)");
                if (m.Success)
                {
                    int pid = int.Parse(m.Groups[1].Value);
                    try
                    {
                        Process p = Process.GetProcessById(pid);
                        if (!p.HasExited && string.Equals(p.ProcessName, "xray", StringComparison.OrdinalIgnoreCase))
                        {
                            p.Kill();
                            p.WaitForExit(2500);
                        }
                    }
                    catch { }
                }
                try { File.Delete(statePath); } catch { }
            }
            catch { }
        }

        static void RegisterNativeHost(string subKey, string manifestPath)
        {
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(subKey))
            {
                if (k != null) k.SetValue("", manifestPath);
            }
        }

        static void DeleteKey(string subKey)
        {
            try { Registry.CurrentUser.DeleteSubKeyTree(subKey, false); } catch { }
        }

        static void CopyFile(string src, string dst)
        {
            string dir = Path.GetDirectoryName(dst);
            if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
            File.Copy(src, dst, true);
        }

        static void CopyDirectory(string src, string dst)
        {
            Directory.CreateDirectory(dst);
            foreach (string file in Directory.GetFiles(src))
            {
                File.Copy(file, Path.Combine(dst, Path.GetFileName(file)), true);
            }
            foreach (string dir in Directory.GetDirectories(src))
            {
                CopyDirectory(dir, Path.Combine(dst, Path.GetFileName(dir)));
            }
        }

        static long DirectorySizeKb(string dir)
        {
            long total = 0;
            try
            {
                foreach (string file in Directory.GetFiles(dir, "*", SearchOption.AllDirectories))
                {
                    try { total += new FileInfo(file).Length; } catch { }
                }
            }
            catch { }
            return total / 1024;
        }

        internal static string FindChrome()
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe"))
                {
                    if (k != null)
                    {
                        object v = k.GetValue("");
                        if (v != null && File.Exists(v.ToString())) return v.ToString();
                    }
                }
            }
            catch { }

            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string lad = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string[] candidates = new string[]
            {
                Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(lad, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe")
            };
            for (int i = 0; i < candidates.Length; i++)
            {
                if (File.Exists(candidates[i])) return candidates[i];
            }
            return null;
        }

        internal static bool OpenExtensionsPage()
        {
            string browser = FindChrome();
            if (browser == null) return false;
            try
            {
                Process.Start(new ProcessStartInfo(browser, "chrome://extensions/"));
                return true;
            }
            catch { return false; }
        }

        internal static void OpenExtensionFolder()
        {
            try
            {
                if (Directory.Exists(ChromeExtDir)) Process.Start("explorer.exe", "\"" + ChromeExtDir + "\"");
            }
            catch { }
        }
    }

    sealed class SetupForm : Form
    {
        private readonly bool _noOpen;
        private Label _lblStatus;
        private Label _lblInstructions;
        private TextBox _txtPath;
        private ProgressBar _progress;
        private FlowLayoutPanel _flow;
        private Button _btnAction;
        private Button _btnOpenBrowser;
        private Button _btnOpenFolder;
        private Button _btnCopyPath;
        private Button _btnUninstall;
        private Button _btnClose;
        private bool _installed;

        public SetupForm(bool noOpen)
        {
            _noOpen = noOpen;
            InitializeUi();
            RefreshInstalledState(false);
        }

        private void InitializeUi()
        {
            Text = "نصب پت کروم";
            ClientSize = new Size(500, 462);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(11, 18, 32);
            ForeColor = Color.FromArgb(230, 238, 249);
            Font = new Font("Tahoma", 9.5f, FontStyle.Regular);
            RightToLeft = RightToLeft.Yes;
            try { Icon = Icon.ExtractAssociatedIcon(Program.SelfExe); } catch { }

            Panel header = new Panel();
            header.Dock = DockStyle.Top;
            header.Height = 86;
            header.Paint += Header_Paint;
            Controls.Add(header);

            Label lblDesc = new Label();
            lblDesc.Text = "این نصب‌کننده هستهٔ محلی Xray و فایل‌های افزونه را در پوشهٔ کاربری نصب می‌کند و مسیر Native Messaging را برای Chrome، Edge و Firefox ثبت می‌کند.";
            lblDesc.Location = new Point(24, 100);
            lblDesc.Size = new Size(452, 46);
            lblDesc.TextAlign = ContentAlignment.TopRight;
            lblDesc.ForeColor = Color.FromArgb(214, 226, 244);
            lblDesc.BackColor = Color.Transparent;

            Label lblSteps = new Label();
            lblSteps.Text = "• نصب xray.exe و برنامهٔ واسط در پوشهٔ کاربری\r\n• آماده‌سازی افزونه‌های Chrome و Firefox\r\n• ثبت حذف‌کننده در «برنامه‌ها و ویژگی‌ها»";
            lblSteps.Location = new Point(24, 148);
            lblSteps.Size = new Size(452, 62);
            lblSteps.TextAlign = ContentAlignment.TopRight;
            lblSteps.ForeColor = Color.FromArgb(142, 160, 188);

            _lblStatus = new Label();
            _lblStatus.Text = "آمادهٔ نصب";
            _lblStatus.Location = new Point(24, 216);
            _lblStatus.Size = new Size(452, 24);
            _lblStatus.TextAlign = ContentAlignment.MiddleRight;
            _lblStatus.Font = new Font("Tahoma", 10f, FontStyle.Bold);
            _lblStatus.ForeColor = Color.FromArgb(124, 186, 255);

            _progress = new ProgressBar();
            _progress.Location = new Point(24, 244);
            _progress.Size = new Size(452, 7);
            _progress.Style = ProgressBarStyle.Marquee;
            _progress.Visible = false;

            _lblInstructions = new Label();
            _lblInstructions.Location = new Point(24, 258);
            _lblInstructions.Size = new Size(452, 52);
            _lblInstructions.TextAlign = ContentAlignment.TopRight;
            _lblInstructions.ForeColor = Color.FromArgb(214, 226, 244);
            _lblInstructions.Text = "";
            _lblInstructions.Visible = false;

            _txtPath = new TextBox();
            _txtPath.Location = new Point(24, 316);
            _txtPath.Size = new Size(452, 26);
            _txtPath.ReadOnly = true;
            _txtPath.RightToLeft = RightToLeft.No;
            _txtPath.TextAlign = HorizontalAlignment.Left;
            _txtPath.BackColor = Color.FromArgb(10, 18, 34);
            _txtPath.ForeColor = Color.FromArgb(207, 224, 247);
            _txtPath.BorderStyle = BorderStyle.FixedSingle;
            _txtPath.Font = new Font("Consolas", 9.5f, FontStyle.Regular);
            _txtPath.Visible = false;

            _flow = new FlowLayoutPanel();
            _flow.Location = new Point(24, 356);
            _flow.Size = new Size(452, 92);
            _flow.WrapContents = true;
            _flow.BackColor = Color.Transparent;

            _btnAction = MakeButton("نصب", true);
            _btnAction.Click += BtnAction_Click;

            _btnOpenBrowser = MakeButton("صفحهٔ افزونه‌ها", false);
            _btnOpenBrowser.Click += delegate
            {
                if (!Program.OpenExtensionsPage())
                {
                    MessageBox.Show("Chrome یا Edge پیدا نشد. خودت آدرس chrome://extensions را در مرورگر باز کن.", "پت کروم",
                        MessageBoxButtons.OK, MessageBoxIcon.Information, MessageBoxDefaultButton.Button1,
                        MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
                }
            };

            _btnOpenFolder = MakeButton("پوشهٔ افزونه", false);
            _btnOpenFolder.Click += delegate { Program.OpenExtensionFolder(); };

            _btnCopyPath = MakeButton("کپی مسیر", false);
            _btnCopyPath.Click += delegate
            {
                try
                {
                    Clipboard.SetText(Program.ChromeExtDir);
                    _lblStatus.Text = "مسیر پوشهٔ افزونه کپی شد.";
                }
                catch { }
            };

            _btnUninstall = MakeButton("حذف نصب", false);
            _btnUninstall.Click += BtnUninstall_Click;

            _btnClose = MakeButton("خروج", false);
            _btnClose.Click += delegate { Close(); };

            _flow.Controls.Add(_btnAction);
            _flow.Controls.Add(_btnOpenBrowser);
            _flow.Controls.Add(_btnOpenFolder);
            _flow.Controls.Add(_btnCopyPath);
            _flow.Controls.Add(_btnUninstall);
            _flow.Controls.Add(_btnClose);

            Controls.Add(header);
            Controls.Add(lblDesc);
            Controls.Add(lblSteps);
            Controls.Add(_lblStatus);
            Controls.Add(_progress);
            Controls.Add(_lblInstructions);
            Controls.Add(_txtPath);
            Controls.Add(_flow);
        }

        private static Button MakeButton(string text, bool primary)
        {
            Button b = new Button();
            b.Text = text;
            b.AutoSize = true;
            b.MinimumSize = new Size(64, 34);
            b.FlatStyle = FlatStyle.Flat;
            b.Font = new Font("Tahoma", 9f, primary ? FontStyle.Bold : FontStyle.Regular);
            b.Padding = new Padding(8, 4, 8, 4);
            b.Margin = new Padding(4, 2, 0, 2);
            b.Cursor = Cursors.Hand;
            b.UseVisualStyleBackColor = false;
            if (primary)
            {
                b.BackColor = Color.FromArgb(79, 156, 255);
                b.ForeColor = Color.FromArgb(6, 16, 33);
                b.FlatAppearance.BorderSize = 0;
            }
            else
            {
                b.BackColor = Color.FromArgb(24, 40, 66);
                b.ForeColor = Color.FromArgb(230, 238, 249);
                b.FlatAppearance.BorderSize = 1;
                b.FlatAppearance.BorderColor = Color.FromArgb(42, 62, 99);
            }
            return b;
        }

        private void Header_Paint(object sender, PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            Rectangle rect = new Rectangle(0, 0, ((Control)sender).Width, ((Control)sender).Height);
            using (LinearGradientBrush brush = new LinearGradientBrush(rect,
                Color.FromArgb(79, 70, 229), Color.FromArgb(8, 145, 178), LinearGradientMode.Horizontal))
            {
                g.FillRectangle(brush, rect);
            }
            try
            {
                using (Icon ico = Icon.ExtractAssociatedIcon(Program.SelfExe))
                {
                    if (ico != null)
                    {
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g.DrawIcon(ico, new Rectangle(rect.Width - 24 - 48, 19, 48, 48));
                    }
                }
            }
            catch { }
            using (Font titleFont = new Font("Tahoma", 15f, FontStyle.Bold))
            using (Font subFont = new Font("Tahoma", 8.5f, FontStyle.Regular))
            {
                Rectangle titleRect = new Rectangle(24, 16, rect.Width - 24 - 88, 32);
                Rectangle subRect = new Rectangle(24, 48, rect.Width - 24 - 88, 22);
                TextRenderer.DrawText(g, "پت کروم — نصاب", titleFont, titleRect, Color.White,
                    TextFormatFlags.Right | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis);
                TextRenderer.DrawText(g, "پروکسی مرورگر با هستهٔ Xray · نسخهٔ " + Program.Version, subFont, subRect,
                    Color.FromArgb(228, 240, 255),
                    TextFormatFlags.Right | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis);
            }
        }

        private void RefreshInstalledState(bool justInstalled)
        {
            _installed = File.Exists(Program.HostExe) && Directory.Exists(Program.ChromeExtDir);
            _btnOpenBrowser.Visible = _installed;
            _btnOpenFolder.Visible = _installed;
            _btnCopyPath.Visible = _installed;
            _btnUninstall.Visible = _installed;
            _lblInstructions.Visible = _installed;
            _txtPath.Visible = _installed;
            _btnAction.Text = _installed ? "نصب دوباره" : "نصب";
            _btnClose.Text = _installed ? "پایان" : "خروج";
            if (_installed)
            {
                _lblInstructions.Text = "برای استفاده: در صفحهٔ chrome://extensions کلید Developer mode را روشن کن، «Load unpacked» را بزن و پوشهٔ زیر را انتخاب کن. آیکون افزونه را پین کن و کانفیگ اضافه کن.";
                _txtPath.Text = Program.ChromeExtDir;
                _lblStatus.Text = justInstalled ? "نصب کامل شد." : "پت کروم نصب است.";
                _lblStatus.ForeColor = Color.FromArgb(52, 211, 153);
            }
            else
            {
                _lblStatus.Text = "آمادهٔ نصب";
                _lblStatus.ForeColor = Color.FromArgb(124, 186, 255);
            }
        }

        private void BtnAction_Click(object sender, EventArgs e)
        {
            _btnAction.Enabled = false;
            _btnClose.Enabled = false;
            _progress.Visible = true;
            _lblStatus.ForeColor = Color.FromArgb(251, 191, 36);
            _lblStatus.Text = "در حال نصب…";
            Application.DoEvents();
            try
            {
                Program.InstallCore();
                _progress.Visible = false;
                RefreshInstalledState(true);
                if (!_noOpen)
                {
                    Program.OpenExtensionsPage();
                    Program.OpenExtensionFolder();
                }
            }
            catch (Exception ex)
            {
                Program.Log("GUI INSTALL FAILED: " + ex);
                _progress.Visible = false;
                _lblStatus.ForeColor = Color.FromArgb(251, 113, 133);
                _lblStatus.Text = "نصب ناموفق بود";
                MessageBox.Show("نصب با خطا مواجه شد:\n" + ex.Message, "پت کروم",
                    MessageBoxButtons.OK, MessageBoxIcon.Error, MessageBoxDefaultButton.Button1,
                    MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
            }
            finally
            {
                _btnAction.Enabled = true;
                _btnClose.Enabled = true;
            }
        }

        private void BtnUninstall_Click(object sender, EventArgs e)
        {
            DialogResult r = MessageBox.Show(
                "پت کروم حذف شود؟\n\nهستهٔ Xray، فایل‌های افزونه و ثبت Native Messaging حذف می‌شوند. خود افزونه را باید از صفحهٔ افزونه‌های مرورگر دستی پاک کنی.",
                "حذف نصب", MessageBoxButtons.YesNo, MessageBoxIcon.Question,
                MessageBoxDefaultButton.Button2, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
            if (r != DialogResult.Yes) return;
            try
            {
                Program.UninstallCore();
            }
            catch (Exception ex)
            {
                Program.Log("GUI UNINSTALL FAILED: " + ex);
                MessageBox.Show("حذف با خطا مواجه شد:\n" + ex.Message, "پت کروم",
                    MessageBoxButtons.OK, MessageBoxIcon.Error, MessageBoxDefaultButton.Button1,
                    MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
                return;
            }
            MessageBox.Show("حذف کامل شد. اگر افزونه هنوز در مرورگر نصب است، از صفحهٔ افزونه‌ها حذفش کن.",
                "پت کروم", MessageBoxButtons.OK, MessageBoxIcon.Information,
                MessageBoxDefaultButton.Button1, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
            Close();
        }
    }
}
