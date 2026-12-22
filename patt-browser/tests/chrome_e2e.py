"""End-to-end test of the Patt Browser extension in real Chrome (headless=new).

Covers: CDP unpacked load, popup UI rendering + screenshots, adding configs,
latency test, native host start via popup button, chrome.proxy fixed_servers,
real navigation through a local Shadowsocks -> freedom chain (proved by the
server access log), switching configs while connected, and disconnect cleanup.

Run from patt-browser/:  python tests/chrome_e2e.py
"""
import base64
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import time
import urllib.request

import websocket

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")
OUT = os.path.join(ROOT, "tests", "out", "screenshots")
WORK = os.path.join(ROOT, "build", "test-e2e")
PROFILE = os.path.join(ROOT, "build", "chrome-e2e-profile")
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
XRAY_SRC = os.path.join(DIST, "native", "xray.exe")
HOST_NAME = "com.patt.browser"
CDP_PORT = 9345

os.makedirs(OUT, exist_ok=True)
os.makedirs(WORK, exist_ok=True)


class CDP:
    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=30, suppress_origin=True)
        self.mid = 0

    def call(self, method, params=None):
        self.mid += 1
        my_id = self.mid
        self.ws.send(json.dumps({"id": my_id, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == my_id:
                if "error" in msg:
                    raise RuntimeError("%s failed: %s" % (method, msg["error"]))
                return msg.get("result", {})

    def evaluate(self, expr, await_promise=False):
        res = self.call("Runtime.evaluate", {
            "expression": expr, "returnByValue": True, "awaitPromise": await_promise
        })
        if "exceptionDetails" in res:
            raise RuntimeError("JS exception: %s" % json.dumps(res["exceptionDetails"])[:800])
        return res.get("result", {}).get("value")

    def wait_for(self, expr, timeout=20, interval=0.25, desc=""):
        end = time.time() + timeout
        last = None
        while time.time() < end:
            try:
                last = self.evaluate(expr)
                if last:
                    return last
            except Exception as e:
                last = str(e)
            time.sleep(interval)
        raise TimeoutError("wait_for failed (%s): %r" % (desc or expr, last))

    def screenshot(self, name):
        data = self.call("Page.captureScreenshot", {"format": "png", "fromSurface": True})["data"]
        path = os.path.join(OUT, name)
        with open(path, "wb") as f:
            f.write(base64.b64decode(data))
        print("screenshot:", path)
        return path

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


def devtools_json(port, path="/json/list"):
    with urllib.request.urlopen("http://127.0.0.1:%d%s" % (port, path), timeout=2) as r:
        return json.load(r)


def port_open(port):
    s = socket.socket()
    s.settimeout(0.4)
    try:
        s.connect(("127.0.0.1", port))
        return True
    except OSError:
        return False
    finally:
        s.close()


def start_ss_server(port, access_log):
    cfg = {
        "log": {"loglevel": "warning", "access": access_log},
        "inbounds": [{
            "tag": "ss-in", "listen": "127.0.0.1", "port": port, "protocol": "shadowsocks",
            "settings": {"method": "aes-256-gcm", "password": "testpass", "network": "tcp,udp"}
        }],
        "outbounds": [{"tag": "direct", "protocol": "freedom"}]
    }
    path = os.path.join(WORK, "ss-server-%d.json" % port)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(cfg, f)
    log_path = os.path.join(WORK, access_log)
    if os.path.exists(log_path):
        os.remove(log_path)
    proc = subprocess.Popen([XRAY_SRC, "run", "-c", path], cwd=WORK,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    end = time.time() + 8
    while time.time() < end:
        if port_open(port):
            return proc, log_path
        time.sleep(0.1)
    raise RuntimeError("ss server on %d did not start" % port)


def ss_link(port, name):
    cred = base64.urlsafe_b64encode(b"aes-256-gcm:testpass").decode().rstrip("=")
    return "ss://%s@127.0.0.1:%d#%s" % (cred, port, urllib.request.quote(name))


def read_file(path):
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            return f.read()
    except FileNotFoundError:
        return ""


def stop_native_host():
    host_exe = os.path.join(os.environ.get("LOCALAPPDATA", ""), "PattChrome", "patt-chrome-host.exe")
    if not os.path.exists(host_exe):
        return
    payload = json.dumps({"type": "stop"}).encode()
    try:
        subprocess.run([host_exe], input=struct.pack("<I", len(payload)) + payload,
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10)
    except Exception:
        pass


def main():
    # clean state
    stop_native_host()
    for d in (PROFILE,):
        if os.path.exists(d):
            shutil.rmtree(d, ignore_errors=True)

    procs = []
    chrome = None
    popup = None
    try:
        ss1, log1 = start_ss_server(18388, "ss1-access.log")
        procs.append(ss1)
        ss2, log2 = start_ss_server(18389, "ss2-access.log")
        procs.append(ss2)
        print("local ss servers up: 18388, 18389")

        chrome_log = open(os.path.join(ROOT, "tests", "out", "chrome-e2e.log"), "w", encoding="utf-8")
        chrome = subprocess.Popen([
            CHROME, "--headless=new", "--disable-gpu", "--no-first-run",
            "--no-default-browser-check", "--user-data-dir=" + PROFILE,
            "--remote-debugging-port=%d" % CDP_PORT,
            "--enable-unsafe-extension-debugging", "about:blank"
        ], stdout=chrome_log, stderr=chrome_log)
        for _ in range(60):
            try:
                ver = devtools_json(CDP_PORT, "/json/version")
                break
            except Exception:
                time.sleep(0.25)
        else:
            raise RuntimeError("Chrome debugging port did not open")

        browser = CDP(ver["webSocketDebuggerUrl"])
        load = browser.call("Extensions.loadUnpacked", {"path": os.path.join(DIST, "chrome")})
        ext_id = load["id"]
        print("loaded extension:", ext_id)
        assert ext_id == "ibllnhiiohclkhjhmpedcdfkigmnliaj", ext_id

        # open the popup as a page
        tgt = browser.call("Target.createTarget", {"url": "chrome-extension://%s/popup.html" % ext_id})
        target_id = tgt["targetId"]
        page_info = None
        for _ in range(40):
            for t in devtools_json(CDP_PORT):
                if t.get("id") == target_id:
                    page_info = t
            if page_info and page_info.get("webSocketDebuggerUrl"):
                break
            time.sleep(0.2)
        popup = CDP(page_info["webSocketDebuggerUrl"])
        popup.call("Page.enable")
        popup.call("Runtime.enable")
        popup.call("Emulation.setDeviceMetricsOverride", {
            "width": 388, "height": 600, "deviceScaleFactor": 2, "mobile": False
        })
        popup.wait_for("document.readyState === 'complete'", 10, desc="popup loaded")
        popup.wait_for("document.getElementById('coreStatus') && document.getElementById('coreStatus').innerText.indexOf('بررسی') < 0", 20, desc="state loaded")
        core_text = popup.evaluate("document.getElementById('coreStatus').innerText")
        print("core status:", core_text)
        assert "آماده" in core_text or "فعال" in core_text, core_text
        popup.screenshot("01-empty.png")

        # help modal screenshot
        popup.evaluate("document.getElementById('helpBtn').click()")
        popup.wait_for("!document.getElementById('helpOverlay').classList.contains('hidden')", 5)
        popup.evaluate("document.getElementById('helpHostStatus').scrollIntoView()")
        popup.screenshot("02-help.png")
        popup.evaluate("document.getElementById('helpClose').click()")

        # add configs
        popup.evaluate("document.getElementById('addBtn').click()")
        popup.wait_for("!document.getElementById('addOverlay').classList.contains('hidden')", 5)
        links = "\n".join([
            ss_link(18388, "Local SS Test"),
            ss_link(18389, "Local SS Two"),
            "vless://11111111-2222-3333-4444-555555555555@example.com:443?type=tcp&security=reality&pbk=SbVKOEMjXx8Xf0hL9Lc9I_LpVjJ9h0B4h0nQ0y1Vv0M&sni=www.example.com&sid=0123&fp=chrome&flow=xtls-rprx-vision#%D9%86%D9%88%D8%AF%20%D8%B1%DB%8C%D8%A7%D9%84%DB%8C%D8%AA%DB%8C",
            "vless://11111111-2222-3333-4444-555555555555@cdn.example.com:443?type=ws&security=tls&sni=cdn.example.com&host=cdn.example.com&path=%2Fws#Reality%20Node",
            "trojan://p%40ss@example.com:443?security=tls&sni=example.com&type=grpc&serviceName=svc#Trojan%20gRPC",
            "this-is-not-a-link",
        ])
        popup.evaluate("(function(){ var t = document.getElementById('addText'); t.value = %s; t.dispatchEvent(new Event('input', {bubbles:true})); })()" % json.dumps(links))
        popup.evaluate("document.getElementById('addSubmit').click()")
        popup.wait_for("!document.getElementById('addErrors').classList.contains('hidden') || document.getElementById('addOverlay').classList.contains('hidden')", 15, desc="add response")
        err_text = popup.evaluate("document.getElementById('addErrors').innerText")
        print("add errors:", err_text)
        assert "خط" in err_text
        popup.screenshot("03-add-errors.png")
        popup.evaluate("document.getElementById('addText').value = ''; document.getElementById('addText').dispatchEvent(new Event('input', {bubbles:true}));")
        popup.evaluate("document.getElementById('addClose').click()")
        popup.wait_for("document.querySelectorAll('.cfg').length === 5", 10, desc="5 configs added")
        count = popup.evaluate("document.getElementById('cfgCount').innerText")
        print("config count:", count)
        assert count == "۵", count
        popup.screenshot("04-list.png")

        # latency test on active (first) config
        popup.evaluate("document.querySelector('.cfg.active button[data-act=\"test\"]').click()")
        try:
            popup.wait_for("document.querySelector('.cfg.active .delay-chip') && (document.querySelector('.cfg.active .delay-chip').innerText.indexOf('ms') >= 0 || document.querySelector('.cfg.active .delay-chip').innerText.indexOf('بدون پاسخ') >= 0)", 40, desc="latency result")
        except Exception:
            print("DEBUG latency banners:", popup.evaluate("document.getElementById('banners').innerText"))
            print("DEBUG latency hero:", popup.evaluate("document.getElementById('hero').innerText"))
            popup.screenshot("05-latency-failed.png")
            raise
        delay_text = popup.evaluate("document.querySelector('.cfg.active .delay-chip').innerText")
        print("latency chip:", delay_text)
        assert "ms" in delay_text, "latency test failed: " + delay_text
        popup.screenshot("05-latency.png")

        # connect
        popup.evaluate("document.querySelector('[data-hero=\"toggle\"]').click()")
        try:
            popup.wait_for("document.querySelector('.hero-status').innerText.indexOf('متصل') >= 0 && document.querySelector('[data-hero=\"toggle\"]').innerText.indexOf('قطع') >= 0", 25, desc="connected")
        except Exception:
            print("DEBUG banners:", popup.evaluate("document.getElementById('banners').innerText"))
            print("DEBUG hero:", popup.evaluate("document.getElementById('hero').innerText"))
            popup.screenshot("06-connect-failed.png")
            raise
        print("hero after connect:", popup.evaluate("document.querySelector('.hero-status').innerText"))
        assert port_open(10809), "local xray port 10809 not open"
        time.sleep(0.6)
        popup.screenshot("06-connected.png")

        proxy = popup.evaluate("new Promise(function(res){ chrome.proxy.settings.get({incognito:false}, function(c){ res(JSON.stringify(c)); }); })", await_promise=True)
        print("proxy settings:", proxy)
        pj = json.loads(proxy)
        assert pj.get("value", {}).get("mode") == "fixed_servers", pj
        assert pj["value"]["rules"]["proxyForHttps"]["port"] == 10809, pj

        # navigate a real page; it must go through the local ss server
        nav = browser.call("Target.createTarget", {"url": "https://example.com/"})
        nav_id = nav["targetId"]
        nav_target = None
        for _ in range(60):
            for t in devtools_json(CDP_PORT):
                if t.get("id") == nav_id:
                    nav_target = t
            if nav_target and nav_target.get("webSocketDebuggerUrl") and nav_target.get("title"):
                break
            time.sleep(0.25)
        assert nav_target and "Example Domain" in nav_target.get("title", ""), nav_target
        print("navigated page title:", nav_target.get("title"))
        time.sleep(0.4)
        log1_text = read_file(log1)
        assert "example.com" in log1_text, "traffic did not reach local ss server 1:\n" + log1_text[-1000:]
        print("server 1 access log confirms proxied request")

        # switch config while connected
        popup.evaluate("document.querySelectorAll('.cfg')[1].click()")
        popup.wait_for("document.querySelector('.hero-name').innerText.indexOf('Local SS Two') >= 0 && document.querySelector('.hero-status').innerText.indexOf('متصل') >= 0", 25, desc="switched")
        popup.screenshot("07-switched.png")
        nav2 = browser.call("Target.createTarget", {"url": "https://www.gstatic.com/generate_204"})
        time.sleep(2.0)
        log2_text = read_file(log2)
        assert "gstatic.com" in log2_text or "generate_204" in log2_text, "switch did not route via server 2:\n" + log2_text[-1000:]
        print("server 2 access log confirms switched tunnel")
        assert port_open(10809)

        # disconnect
        popup.evaluate("document.querySelector('[data-hero=\"toggle\"]').click()")
        popup.wait_for("document.querySelector('.hero-status').innerText.indexOf('قطع') >= 0 && document.querySelector('[data-hero=\"toggle\"]').innerText.indexOf('اتصال') >= 0", 15, desc="disconnected")
        time.sleep(1.0)
        assert not port_open(10809), "port 10809 still open after disconnect"
        proxy_after = json.loads(popup.evaluate("new Promise(function(res){ chrome.proxy.settings.get({incognito:false}, function(c){ res(JSON.stringify(c)); }); })", await_promise=True))
        print("proxy after clear:", proxy_after)
        assert proxy_after.get("value", {}).get("mode") != "fixed_servers", proxy_after
        popup.screenshot("08-disconnected.png")

        # delete flow (two clicks) on last fake config
        popup.evaluate("var b = document.querySelectorAll('.cfg')[4].querySelector('button[data-act=\"delete\"]'); b.click();")
        popup.wait_for("document.querySelectorAll('.cfg')[4].querySelector('button[data-act=\"delete\"]').classList.contains('confirm')", 5)
        popup.evaluate("document.querySelectorAll('.cfg')[4].querySelector('button[data-act=\"delete\"]').click()")
        popup.wait_for("document.querySelectorAll('.cfg').length === 4", 10, desc="deleted")
        print("delete works, remaining:", popup.evaluate("document.getElementById('cfgCount').innerText"))

        # inspect extension errors
        console = popup.evaluate("window.__errors || []")
        print("chrome log tail:", read_file(os.path.join(ROOT, "tests", "out", "chrome-e2e.log"))[-600:])
        print("CHROME E2E OK")
    finally:
        stop_native_host()
        if popup:
            popup.close()
        if chrome:
            try:
                subprocess.run(["taskkill", "/PID", str(chrome.pid), "/T", "/F"],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
            except Exception:
                pass
        for p in procs:
            try:
                p.terminate()
                p.wait(timeout=5)
            except Exception:
                try:
                    p.kill()
                except Exception:
                    pass


if __name__ == "__main__":
    main()
