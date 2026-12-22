"""End-to-end test of the native host + bundled xray with a local Shadowsocks server.

Run from patt-browser/:  python tests/e2e_host.py
Requires build/bin/patt-chrome-host.exe and build/bin/xray.exe.
"""
import json
import os
import socket
import struct
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.join(ROOT, "build", "bin")
HOST = os.path.join(BIN, "patt-chrome-host.exe")
XRAY = os.path.join(BIN, "xray.exe")
E2E = os.path.join(ROOT, "tests", "out", "e2e")


def send_native(host_exe, message):
    payload = json.dumps(message).encode("utf-8")
    proc = subprocess.run(
        [host_exe],
        input=struct.pack("<I", len(payload)) + payload,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=40,
    )
    out = proc.stdout
    if len(out) < 4:
        raise RuntimeError("no native response; stderr=%r" % proc.stderr[:500])
    length = struct.unpack("<I", out[:4])[0]
    return json.loads(out[4:4 + length].decode("utf-8"))


def port_open(port):
    s = socket.socket()
    s.settimeout(0.5)
    try:
        s.connect(("127.0.0.1", port))
        return True
    except OSError:
        return False
    finally:
        s.close()


def curl_through(port, url):
    return subprocess.run(
        ["curl", "-sS", "-m", "20", "-x", "http://127.0.0.1:%d" % port, "-o", "NUL", "-w", "%{http_code}", url],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )


def main():
    with open(os.path.join(E2E, "ss-client.json"), encoding="utf-8") as f:
        client_cfg = json.load(f)

    server = subprocess.Popen(
        [XRAY, "run", "-c", os.path.join(E2E, "ss-server.json")],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        for _ in range(50):
            if port_open(18388):
                break
            time.sleep(0.1)
        assert port_open(18388), "local ss server did not start"
        print("local ss server up on 18388")

        # clean any stale state
        r = send_native(HOST, {"type": "stop"})
        print("stop:", r)
        r = send_native(HOST, {"type": "ping"})
        print("ping:", r)
        assert r["ok"] and r["xrayFound"], r
        r = send_native(HOST, {"type": "status"})
        assert r["ok"], r
        print("status before:", r)

        r = send_native(HOST, {"type": "test", "config": client_cfg})
        print("delay test:", {k: v for k, v in r.items() if k != "log"})
        assert r["ok"] and r["delay"] >= 0, r

        r = send_native(HOST, {"type": "start", "config": client_cfg, "name": "Local SS"})
        print("start:", r)
        assert r["ok"], r
        port = r["port"]

        # host process already exited; xray must still be alive (detached)
        time.sleep(1.0)
        assert port_open(port), "xray died after host exited"
        print("xray survived host exit on port", port)

        r = send_native(HOST, {"type": "status"})
        print("status after:", r)
        assert r["ok"] and r["running"] and r["port"] == port, r

        for url in ["https://www.gstatic.com/generate_204", "https://example.com/"]:
            res = curl_through(port, url)
            print("curl", url, "->", res.stdout.strip(), res.stderr.strip())
            assert res.returncode == 0 and res.stdout.strip() in ("200", "204"), (url, res.stdout, res.stderr)

        r = send_native(HOST, {"type": "stop"})
        print("stop:", r)
        time.sleep(0.5)
        assert not port_open(port), "port still open after stop"
        r = send_native(HOST, {"type": "status"})
        print("status final:", r)
        assert r["ok"] and not r["running"], r
        print("E2E HOST OK")
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except Exception:
            server.kill()
        send_native(HOST, {"type": "stop"})


if __name__ == "__main__":
    main()
