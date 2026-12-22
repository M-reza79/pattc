// Patt Browser — native messaging host for Chrome / Edge / Firefox.
// Receives one JSON request on stdin (native messaging framing), manages a
// local xray.exe (same version bundled with PattN), writes one framed response
// to stdout and exits. xray runs detached so the browser proxy stays alive
// even while the extension service worker is idle.
//
// Built with the .NET Framework 4.x C# compiler (csc.exe), C# 5 compatible.

using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace PattBrowserHost
{
    static class Program
    {
        private const string HostVersion = "1.0.0";
        private const string NativeHostName = "com.patt.browser";
        private const int DefaultPort = 10809;
        private const int MaxMessageBytes = 64 * 1024 * 1024;

        private static string DataDir
        {
            get
            {
                return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PattChrome");
            }
        }

        private static string HostDir
        {
            get
            {
                string location = System.Reflection.Assembly.GetExecutingAssembly().Location;
                return Path.GetDirectoryName(location);
            }
        }

        private static string XrayPath { get { return Path.Combine(HostDir, "xray.exe"); } }
        private static string MainConfigPath { get { return Path.Combine(DataDir, "xray-config.json"); } }
        private static string MainErrorLogPath { get { return Path.Combine(DataDir, "xray-error.log"); } }
        private static string StatePath { get { return Path.Combine(DataDir, "state.json"); } }
        private static string HostLogPath { get { return Path.Combine(DataDir, "host.log"); } }

        private static JavaScriptSerializer NewJson()
        {
            JavaScriptSerializer js = new JavaScriptSerializer();
            js.MaxJsonLength = int.MaxValue;
            js.RecursionLimit = 512;
            return js;
        }

        private static int Main(string[] args)
        {
            try
            {
                Directory.CreateDirectory(DataDir);
                ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; // TLS 1.2
                ServicePointManager.Expect100Continue = false;
            }
            catch { }

            JavaScriptSerializer js = NewJson();
            try
            {
                Stream stdin = Console.OpenStandardInput();
                byte[] lenBuf = ReadExact(stdin, 4);
                if (lenBuf == null) return 0;
                int len = BitConverter.ToInt32(lenBuf, 0);
                if (len <= 0 || len > MaxMessageBytes) return 0;
                byte[] body = ReadExact(stdin, len);
                if (body == null) return 0;
                string text = Encoding.UTF8.GetString(body);

                Dictionary<string, object> msg = null;
                try
                {
                    msg = js.Deserialize<Dictionary<string, object>>(text);
                }
                catch (Exception ex)
                {
                    Send(js, Error("BAD_JSON", "Request is not valid JSON: " + ex.Message));
                    return 0;
                }
                if (msg == null)
                {
                    Send(js, Error("BAD_JSON", "Empty request"));
                    return 0;
                }

                Dictionary<string, object> response = Handle(msg, js);
                Send(js, response);
            }
            catch (Exception ex)
            {
                WriteHostLog("FATAL: " + ex.ToString());
                try { Send(js, Error("HOST_ERROR", "Host error: " + ex.Message)); } catch { }
            }
            return 0;
        }

        private static Dictionary<string, object> Handle(Dictionary<string, object> msg, JavaScriptSerializer js)
        {
            string type = GetString(msg, "type").ToLowerInvariant();
            switch (type)
            {
                case "ping": return Ping();
                case "status": return Status();
                case "start": return Start(msg, js);
                case "stop": return Stop();
                case "test": return Test(msg, js);
                case "xray-version": return XrayVersion();
                default: return Error("UNKNOWN_COMMAND", "Unknown command: " + type);
            }
        }

        // ---------------------------------------------------------------- commands

        private static Dictionary<string, object> Ping()
        {
            Dictionary<string, object> resp = Ok();
            resp["version"] = HostVersion;
            resp["hostName"] = NativeHostName;
            resp["hostDir"] = HostDir;
            resp["dataDir"] = DataDir;
            resp["xrayFound"] = File.Exists(XrayPath);
            int port;
            Process running = FindRunningXray(out port);
            resp["running"] = running != null;
            if (running != null)
            {
                resp["pid"] = running.Id;
                resp["port"] = port;
            }
            return resp;
        }

        private static Dictionary<string, object> Status()
        {
            int port;
            Process running = FindRunningXray(out port);
            if (running == null)
            {
                try { if (File.Exists(StatePath)) File.Delete(StatePath); } catch { }
                Dictionary<string, object> off = Ok();
                off["running"] = false;
                return off;
            }
            Dictionary<string, object> st = ReadState();
            Dictionary<string, object> resp = Ok();
            resp["running"] = true;
            resp["pid"] = running.Id;
            resp["port"] = port;
            resp["name"] = st != null ? GetString(st, "name") : "";
            return resp;
        }

        private static Dictionary<string, object> XrayVersion()
        {
            if (!File.Exists(XrayPath)) return Error("XRAY_NOT_FOUND", "xray.exe was not found at " + XrayPath);
            string output;
            RunProcessCapture(XrayPath, "version", HostDir, 5000, out output);
            Dictionary<string, object> resp = Ok();
            resp["output"] = output.Trim();
            return resp;
        }

        private static Dictionary<string, object> Stop()
        {
            int port;
            Process running = FindRunningXray(out port);
            if (running != null)
            {
                int pid = running.Id;
                KillProcess(pid);
                WriteHostLog("Stopped xray pid=" + pid);
            }
            try { if (File.Exists(StatePath)) File.Delete(StatePath); } catch { }
            Dictionary<string, object> resp = Ok();
            resp["running"] = false;
            return resp;
        }

        private static Dictionary<string, object> Start(Dictionary<string, object> msg, JavaScriptSerializer js)
        {
            Dictionary<string, object> config = msg.ContainsKey("config") ? msg["config"] as Dictionary<string, object> : null;
            if (config == null) return Error("BAD_CONFIG", "Missing Xray config object");
            if (!File.Exists(XrayPath)) return Error("XRAY_NOT_FOUND", "xray.exe was not found at " + XrayPath + ". Run install.bat first.");

            // Stop whatever we started before; ignore foreign processes on the port.
            int oldPort;
            Process oldProc = FindRunningXray(out oldPort);
            if (oldProc != null)
            {
                int oldPid = oldProc.Id;
                KillProcess(oldPid);
                WriteHostLog("Stopped previous xray pid=" + oldPid);
            }
            try { if (File.Exists(StatePath)) File.Delete(StatePath); } catch { }

            int desired = ToInt(msg, "port");
            if (desired <= 0)
            {
                desired = ReadConfigPort(config);
                if (desired <= 0) desired = DefaultPort;
            }

            int chosenPort;
            try
            {
                chosenPort = PrepareConfig(config, desired, MainErrorLogPath);
            }
            catch (Exception ex)
            {
                return Error("BAD_CONFIG", "Invalid config: " + ex.Message);
            }

            string json = null;
            try
            {
                json = js.Serialize(config);
                try { if (File.Exists(MainErrorLogPath)) File.Delete(MainErrorLogPath); } catch { }
                File.WriteAllText(MainConfigPath, json, new UTF8Encoding(false));
            }
            catch (Exception ex)
            {
                return Error("IO_ERROR", "Could not write Xray config: " + ex.Message);
            }

            // Let xray validate the generated config before launching it detached.
            string testOutput;
            int testExit = RunProcessCapture(XrayPath, "run -test -c \"" + MainConfigPath + "\"", DataDir, 8000, out testOutput);
            if (testExit != 0 || testOutput.IndexOf("Configuration OK", StringComparison.OrdinalIgnoreCase) < 0)
            {
                WriteHostLog("Config test failed: " + testOutput);
                Dictionary<string, object> err = Error("XRAY_CONFIG", "Xray rejected the generated config.\n" + TrimTail(testOutput, 1500));
                err["log"] = TrimTail(testOutput, 1500);
                return err;
            }

            Process proc = null;
            try
            {
                proc = StartXray(MainConfigPath);
                WriteState(proc.Id, chosenPort, GetString(msg, "name"));
                if (!WaitForPort(proc, chosenPort, 6000))
                {
                    bool exited = false;
                    try { exited = proc.HasExited; } catch { }
                    try { if (!exited) KillProcess(proc.Id); } catch { }
                    try { if (File.Exists(StatePath)) File.Delete(StatePath); } catch { }
                    string tail = TrimTail(ReadFileTail(MainErrorLogPath, 8192), 1500);
                    Dictionary<string, object> err = Error("XRAY_START", exited ? "xray.exe exited while starting." : "xray.exe did not open the local proxy port in time.");
                    err["log"] = tail;
                    return err;
                }
            }
            catch (Exception ex)
            {
                try { if (proc != null && !proc.HasExited) KillProcess(proc.Id); } catch { }
                try { if (File.Exists(StatePath)) File.Delete(StatePath); } catch { }
                return Error("XRAY_START", "Could not start xray.exe: " + ex.Message);
            }

            WriteHostLog("Started xray pid=" + proc.Id + " port=" + chosenPort + " name=" + GetString(msg, "name"));
            Dictionary<string, object> resp = Ok();
            resp["port"] = chosenPort;
            resp["pid"] = proc.Id;
            return resp;
        }

        private static Dictionary<string, object> Test(Dictionary<string, object> msg, JavaScriptSerializer js)
        {
            Dictionary<string, object> config = msg.ContainsKey("config") ? msg["config"] as Dictionary<string, object> : null;
            if (config == null) return Error("BAD_CONFIG", "Missing Xray config object");
            if (!File.Exists(XrayPath)) return Error("XRAY_NOT_FOUND", "xray.exe was not found at " + XrayPath + ". Run install.bat first.");

            string id = Guid.NewGuid().ToString("N");
            string cfgPath = Path.Combine(DataDir, "test-" + id + ".json");
            string errLog = Path.Combine(DataDir, "test-error-" + id + ".log");
            Process proc = null;
            try
            {
                int port;
                try
                {
                    port = PrepareConfig(config, FindFreePort(), errLog);
                    File.WriteAllText(cfgPath, js.Serialize(config), new UTF8Encoding(false));
                }
                catch (Exception ex)
                {
                    return Error("BAD_CONFIG", "Invalid config: " + ex.Message);
                }

                try
                {
                    proc = StartXray(cfgPath);
                }
                catch (Exception ex)
                {
                    return Error("XRAY_START", "Could not start xray.exe: " + ex.Message);
                }

                if (!WaitForPort(proc, port, 6000))
                {
                    string tail = TrimTail(ReadFileTail(errLog, 8192), 1500);
                    Dictionary<string, object> err = Error("XRAY_START", "xray.exe failed to start the test proxy.");
                    err["log"] = tail;
                    return err;
                }

                string[] urls = new string[]
                {
                    "https://www.gstatic.com/generate_204",
                    "https://cp.cloudflare.com/generate_204",
                    "http://cp.cloudflare.com/generate_204"
                };
                string lastError = "";
                for (int i = 0; i < urls.Length; i++)
                {
                    string oneError;
                    int delay = MeasureViaProxy(port, urls[i], 7000, out oneError);
                    if (delay >= 0)
                    {
                        Dictionary<string, object> ok = Ok();
                        ok["delay"] = delay;
                        ok["endpoint"] = urls[i];
                        return ok;
                    }
                    lastError = oneError;
                }

                string logTail = TrimTail(ReadFileTail(errLog, 8192), 1500);
                Dictionary<string, object> failed = Error("TEST_FAILED", "Connection test failed: " + lastError);
                failed["log"] = logTail;
                return failed;
            }
            finally
            {
                if (proc != null)
                {
                    try { if (!proc.HasExited) KillProcess(proc.Id); } catch { }
                }
                try { if (File.Exists(cfgPath)) File.Delete(cfgPath); } catch { }
                try { if (File.Exists(errLog)) File.Delete(errLog); } catch { }
            }
        }

        // ---------------------------------------------------------------- config helpers

        private static int PrepareConfig(Dictionary<string, object> config, int desiredPort, string errorLogPath)
        {
            object inboundsObj;
            if (!config.TryGetValue("inbounds", out inboundsObj)) throw new Exception("config has no inbounds");
            IList inbounds = inboundsObj as IList;
            if (inbounds == null || inbounds.Count == 0) throw new Exception("config has no inbounds");

            Dictionary<string, object> inbound = inbounds[0] as Dictionary<string, object>;
            if (inbound == null) throw new Exception("invalid inbound entry");

            int port = desiredPort;
            if (port <= 0 || port > 65535) port = DefaultPort;
            if (!IsPortFree(port)) port = FindFreePort();

            // Pin the proxy to loopback so nothing on the LAN can use it.
            inbound["listen"] = "127.0.0.1";
            inbound["port"] = port;
            if (!inbound.ContainsKey("tag")) inbound["tag"] = "mixed-in";
            if (!inbound.ContainsKey("protocol")) inbound["protocol"] = "mixed";

            config["inbounds"] = new object[] { inbound };

            Dictionary<string, object> log = new Dictionary<string, object>();
            log["loglevel"] = "warning";
            log["error"] = errorLogPath;
            config["log"] = log;
            return port;
        }

        private static int ReadConfigPort(Dictionary<string, object> config)
        {
            try
            {
                IList inbounds = config["inbounds"] as IList;
                if (inbounds == null || inbounds.Count == 0) return 0;
                Dictionary<string, object> inbound = inbounds[0] as Dictionary<string, object>;
                if (inbound == null) return 0;
                object p;
                if (inbound.TryGetValue("port", out p)) return Convert.ToInt32(p);
            }
            catch { }
            return 0;
        }

        // ---------------------------------------------------------------- process helpers

        // Launches xray fully detached and with its stdio bound to NUL. Using
        // CreateProcess directly with an explicit handle list prevents xray from
        // inheriting the native-messaging stdout pipe of this host: if it did,
        // the browser would keep waiting on the pipe even after the host exits.
        private static Process StartXray(string configPath)
        {
            const uint GENERIC_READ = 0x80000000;
            const uint GENERIC_WRITE = 0x40000000;
            const uint FILE_SHARE_READ_WRITE = 0x00000003;
            const uint OPEN_EXISTING = 3;
            const uint STARTF_USESTDHANDLES = 0x00000100;
            const uint CREATE_NO_WINDOW = 0x08000000;
            const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
            const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
            const uint PROC_THREAD_ATTRIBUTE_HANDLE_LIST = 0x00020002;

            IntPtr hNulIn = IntPtr.Zero;
            IntPtr hNulOut = IntPtr.Zero;
            IntPtr attrList = IntPtr.Zero;
            IntPtr handleArray = IntPtr.Zero;
            bool attrInitialized = false;
            PROCESS_INFORMATION pi = new PROCESS_INFORMATION();

            try
            {
                SECURITY_ATTRIBUTES sa = new SECURITY_ATTRIBUTES();
                sa.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES));
                sa.bInheritHandle = true;
                hNulIn = CreateFileW("NUL", GENERIC_READ, FILE_SHARE_READ_WRITE, ref sa, OPEN_EXISTING, 0, IntPtr.Zero);
                hNulOut = CreateFileW("NUL", GENERIC_WRITE, FILE_SHARE_READ_WRITE, ref sa, OPEN_EXISTING, 0, IntPtr.Zero);
                if (hNulIn == IntPtr.Zero || hNulIn == new IntPtr(-1) || hNulOut == IntPtr.Zero || hNulOut == new IntPtr(-1))
                {
                    throw new Exception("Could not open NUL device: " + new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()).Message);
                }

                IntPtr size = IntPtr.Zero;
                InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
                if (size == IntPtr.Zero) throw new Exception("InitializeProcThreadAttributeList failed");
                attrList = Marshal.AllocHGlobal(size);
                if (!InitializeProcThreadAttributeList(attrList, 1, 0, ref size))
                {
                    throw new Exception("InitializeProcThreadAttributeList failed: " + Marshal.GetLastWin32Error());
                }
                attrInitialized = true;

                handleArray = Marshal.AllocHGlobal(IntPtr.Size * 2);
                Marshal.WriteIntPtr(handleArray, 0, hNulIn);
                Marshal.WriteIntPtr(handleArray, IntPtr.Size, hNulOut);
                if (!UpdateProcThreadAttribute(attrList, 0, new IntPtr(PROC_THREAD_ATTRIBUTE_HANDLE_LIST), handleArray, new IntPtr(IntPtr.Size * 2), IntPtr.Zero, IntPtr.Zero))
                {
                    throw new Exception("UpdateProcThreadAttribute failed: " + Marshal.GetLastWin32Error());
                }

                STARTUPINFOEX si = new STARTUPINFOEX();
                si.StartupInfo.cb = Marshal.SizeOf(typeof(STARTUPINFOEX));
                si.StartupInfo.dwFlags = (int)STARTF_USESTDHANDLES;
                si.StartupInfo.hStdInput = hNulIn;
                si.StartupInfo.hStdOutput = hNulOut;
                si.StartupInfo.hStdError = hNulOut;
                si.lpAttributeList = attrList;

                StringBuilder cmd = new StringBuilder();
                cmd.Append('"').Append(XrayPath).Append("\" run -c \"").Append(configPath).Append('"');

                uint flags = CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT;
                bool ok = CreateProcessW(XrayPath, cmd, IntPtr.Zero, IntPtr.Zero, true, flags, IntPtr.Zero, DataDir, ref si, out pi);
                if (!ok)
                {
                    int err = Marshal.GetLastWin32Error();
                    throw new Exception("CreateProcess failed (" + err + "): " + new System.ComponentModel.Win32Exception(err).Message);
                }

                int pid = pi.dwProcessId;
                if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
                if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
                pi.hThread = IntPtr.Zero;
                pi.hProcess = IntPtr.Zero;
                return Process.GetProcessById(pid);
            }
            finally
            {
                if (attrInitialized) DeleteProcThreadAttributeList(attrList);
                if (attrList != IntPtr.Zero) Marshal.FreeHGlobal(attrList);
                if (handleArray != IntPtr.Zero) Marshal.FreeHGlobal(handleArray);
                if (hNulIn != IntPtr.Zero && hNulIn != new IntPtr(-1)) CloseHandle(hNulIn);
                if (hNulOut != IntPtr.Zero && hNulOut != new IntPtr(-1)) CloseHandle(hNulOut);
                if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
                if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
            }
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct SECURITY_ATTRIBUTES
        {
            public int nLength;
            public IntPtr lpSecurityDescriptor;
            [MarshalAs(UnmanagedType.Bool)]
            public bool bInheritHandle;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct STARTUPINFO
        {
            public int cb;
            public string lpReserved;
            public string lpDesktop;
            public string lpTitle;
            public int dwX;
            public int dwY;
            public int dwXSize;
            public int dwYSize;
            public int dwXCountChars;
            public int dwYCountChars;
            public int dwFillAttribute;
            public int dwFlags;
            public short wShowWindow;
            public short cbReserved2;
            public IntPtr lpReserved2;
            public IntPtr hStdInput;
            public IntPtr hStdOutput;
            public IntPtr hStdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct STARTUPINFOEX
        {
            public STARTUPINFO StartupInfo;
            public IntPtr lpAttributeList;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROCESS_INFORMATION
        {
            public IntPtr hProcess;
            public IntPtr hThread;
            public int dwProcessId;
            public int dwThreadId;
        }

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateFileW(string lpFileName, uint dwDesiredAccess, uint dwShareMode, ref SECURITY_ATTRIBUTES lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, IntPtr hTemplateFile);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CreateProcessW(string lpApplicationName, StringBuilder lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, [MarshalAs(UnmanagedType.Bool)] bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFOEX lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool InitializeProcThreadAttributeList(IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref IntPtr lpSize);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool UpdateProcThreadAttribute(IntPtr lpAttributeList, uint dwFlags, IntPtr attribute, IntPtr lpValue, IntPtr cbSize, IntPtr lpPreviousValue, IntPtr lpReturnSize);

        [DllImport("kernel32.dll")]
        private static extern void DeleteProcThreadAttributeList(IntPtr lpAttributeList);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        private static void KillProcess(int pid)
        {
            try
            {
                Process p = Process.GetProcessById(pid);
                if (!p.HasExited)
                {
                    p.Kill();
                    p.WaitForExit(2500);
                }
            }
            catch { }
        }

        private static bool WaitForPort(Process proc, int port, int timeoutMs)
        {
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                try
                {
                    if (proc.HasExited) return false;
                }
                catch { return false; }
                if (CanConnect(port)) return true;
                Thread.Sleep(100);
            }
            return false;
        }

        private static bool CanConnect(int port)
        {
            try
            {
                using (TcpClient client = new TcpClient())
                {
                    IAsyncResult ar = client.BeginConnect(IPAddress.Loopback, port, null, null);
                    if (!ar.AsyncWaitHandle.WaitOne(200)) return false;
                    client.EndConnect(ar);
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        private static bool IsPortFree(int port)
        {
            TcpListener listener = null;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, port);
                listener.Start();
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (listener != null)
                {
                    try { listener.Stop(); } catch { }
                }
            }
        }

        private static int FindFreePort()
        {
            TcpListener listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start();
            int port = ((IPEndPoint)listener.LocalEndpoint).Port;
            listener.Stop();
            return port;
        }

        private static int RunProcessCapture(string exe, string args, string workDir, int timeoutMs, out string output)
        {
            StringBuilder sb = new StringBuilder();
            Process proc = new Process();
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(exe, args);
                psi.WorkingDirectory = workDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;
                proc.StartInfo = psi;

                DataReceivedEventHandler handler = delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null)
                    {
                        lock (sb) { sb.AppendLine(e.Data); }
                    }
                };
                proc.OutputDataReceived += handler;
                proc.ErrorDataReceived += handler;

                proc.Start();
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();

                bool exited = proc.WaitForExit(timeoutMs);
                if (!exited)
                {
                    try { proc.Kill(); } catch { }
                }
                try { proc.WaitForExit(); } catch { }
                lock (sb) { output = sb.ToString(); }
                return exited ? proc.ExitCode : -1;
            }
            catch (Exception ex)
            {
                output = ex.Message;
                return -1;
            }
            finally
            {
                try { proc.Dispose(); } catch { }
            }
        }

        private static int MeasureViaProxy(int port, string url, int timeoutMs, out string error)
        {
            error = "";
            Stopwatch sw = Stopwatch.StartNew();
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Proxy = new WebProxy("http://127.0.0.1:" + port);
                req.Method = "GET";
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                req.AllowAutoRedirect = false;
                req.KeepAlive = false;
                req.UserAgent = "Mozilla/5.0 (PattBrowser)";
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    int code = (int)resp.StatusCode;
                    resp.Close();
                    if (code >= 200 && code < 400) return (int)sw.ElapsedMilliseconds;
                    error = "HTTP " + code;
                    return -1;
                }
            }
            catch (WebException wex)
            {
                error = wex.Status.ToString();
                try { if (wex.Response != null) wex.Response.Close(); } catch { }
                return -1;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return -1;
            }
        }

        // ---------------------------------------------------------------- state helpers

        private static Dictionary<string, object> ReadState()
        {
            try
            {
                if (!File.Exists(StatePath)) return null;
                return NewJson().Deserialize<Dictionary<string, object>>(File.ReadAllText(StatePath, Encoding.UTF8));
            }
            catch
            {
                return null;
            }
        }

        private static void WriteState(int pid, int port, string name)
        {
            try
            {
                Dictionary<string, object> d = new Dictionary<string, object>();
                d["pid"] = pid;
                d["port"] = port;
                d["name"] = name != null ? name : "";
                d["startedAt"] = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds;
                File.WriteAllText(StatePath, NewJson().Serialize(d), new UTF8Encoding(false));
            }
            catch { }
        }

        private static Process FindRunningXray(out int port)
        {
            port = 0;
            Dictionary<string, object> st = ReadState();
            if (st == null) return null;
            int pid = ToInt(st, "pid");
            port = ToInt(st, "port");
            if (pid <= 0) return null;
            try
            {
                Process p = Process.GetProcessById(pid);
                if (p.HasExited) return null;
                if (!string.Equals(p.ProcessName, "xray", StringComparison.OrdinalIgnoreCase)) return null;
                return p;
            }
            catch
            {
                return null;
            }
        }

        // ---------------------------------------------------------------- io helpers

        private static byte[] ReadExact(Stream stream, int count)
        {
            byte[] buffer = new byte[count];
            int offset = 0;
            while (offset < count)
            {
                int read = stream.Read(buffer, offset, count - offset);
                if (read <= 0)
                {
                    if (offset == 0) return null;
                    return null;
                }
                offset += read;
            }
            return buffer;
        }

        private static void Send(JavaScriptSerializer js, Dictionary<string, object> response)
        {
            byte[] payload = Encoding.UTF8.GetBytes(js.Serialize(response));
            byte[] lenBytes = BitConverter.GetBytes(payload.Length);
            Stream stdout = Console.OpenStandardOutput();
            stdout.Write(lenBytes, 0, 4);
            stdout.Write(payload, 0, payload.Length);
            stdout.Flush();
        }

        private static string ReadFileTail(string path, int maxBytes)
        {
            try
            {
                if (!File.Exists(path)) return "";
                using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                {
                    long length = fs.Length;
                    long start = length > maxBytes ? length - maxBytes : 0;
                    fs.Seek(start, SeekOrigin.Begin);
                    byte[] buffer = new byte[length - start];
                    int read = fs.Read(buffer, 0, buffer.Length);
                    return Encoding.UTF8.GetString(buffer, 0, read);
                }
            }
            catch
            {
                return "";
            }
        }

        private static string TrimTail(string text, int maxChars)
        {
            if (text == null) return "";
            text = text.Trim();
            if (text.Length <= maxChars) return text;
            return text.Substring(text.Length - maxChars);
        }

        private static void WriteHostLog(string message)
        {
            try
            {
                string line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + message + Environment.NewLine;
                if (File.Exists(HostLogPath))
                {
                    FileInfo fi = new FileInfo(HostLogPath);
                    if (fi.Length > 256 * 1024) File.Delete(HostLogPath);
                }
                File.AppendAllText(HostLogPath, line, new UTF8Encoding(false));
            }
            catch { }
        }

        private static Dictionary<string, object> Ok()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["ok"] = true;
            return d;
        }

        private static Dictionary<string, object> Error(string code, string message)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["ok"] = false;
            d["code"] = code;
            d["error"] = message != null ? message : "Unknown error";
            return d;
        }

        private static string GetString(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null) return Convert.ToString(v);
            return "";
        }

        private static int ToInt(Dictionary<string, object> d, string key)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                try { return Convert.ToInt32(v); } catch { }
            }
            return 0;
        }
    }
}
