"""Build the single Chrome release zip for GitHub Releases / manual install.

Usage (from patt-browser/):
    python tools/build_zip.py
    PATT_VERSION=1.0.12 python tools/build_zip.py   (used by GitHub Actions)

Output:
    release/PattBrowser-Chrome-v<version>.zip
      PattBrowser-Chrome/     <- Load unpacked this folder in Chrome (dev mode)
      INSTALL-HOST.bat        <- installs local Xray host + native messaging
      host/                   <- native host exe, xray.exe, install script
      README-FA.txt           <- Persian step-by-step instructions
"""
import hashlib
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
RELEASE = ROOT / "release"
WORK = ROOT / "build" / "zip-work"
sys.path.insert(0, str(ROOT / "tools"))
import build as builder  # noqa: E402


def log(msg):
    print("[zip]", msg)


def render_template(text, chrome_id, firefox_id):
    return (text.replace("__HOST_NAME__", builder.HOST_NAME)
                .replace("__CHROME_EXT_ID__", chrome_id)
                .replace("__FIREFOX_EXT_ID__", firefox_id))


README_TEMPLATE = """پت کروم — نسخهٔ %(version)s
====================================

این بسته شامل افزونهٔ Chrome و هستهٔ محلی Xray است.

مرحلهٔ ۱ — نصب هستهٔ محلی (فقط ویندوز):
  روی فایل INSTALL-HOST.bat دابل‌کلیک کن.
  (این فایل xray.exe و برنامهٔ واسط را در %%LOCALAPPDATA%%\\PattChrome نصب می‌کند و
  مسیر Native Messaging را برای Chrome/Chromium/Edge ثبت می‌کند. نیاز به ادمین ندارد.)
  اگر Chrome از قبل باز بوده، بعد از نصب کامل ببند و باز کن.

مرحلهٔ ۲ — بارگذاری افزونه در Chrome:
  ۱) به chrome://extensions برو.
  ۲) کلید Developer mode را روشن کن.
  ۳) روی Load unpacked بزن و پوشهٔ PattBrowser-Chrome را انتخاب کن
     (همین پوشه‌ای که این فایل داخل آن است).

مرحلهٔ ۳ — استفاده:
  آیکون «پت کروم» را در نوار افزونه‌ها پین کن، روی آن بزن،
  لینک کانفیگ (vless/vmess/trojan/ss) را اضافه کن و «اتصال» را بزن.

نکته‌ها:
  • فقط ترافیک HTTP/HTTPS/WebSocket همین مرورگر از کانفیگ رد می‌شود (نه کل سیستم).
  • پوشهٔ PattBrowser-Chrome را بعد از Load unpacked جابه‌جا یا حذف نکن.
  • برای حذف هسته: پوشهٔ %%LOCALAPPDATA%%\\PattChrome را پاک کن و کلیدهای
    HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.patt.browser
    (و Chromium/Edge) را حذف کن.
  • پشتیبانی‌شده: VLESS، VMess، Trojan، Shadowsocks، SOCKS با TLS/Reality و
    ترنسپورت‌های TCP/WS/gRPC/HTTPUpgrade/XHTTP.
"""


def main():
    os.chdir(ROOT)

    log("step 1/3: building extension + native host")
    subprocess.run([sys.executable, str(ROOT / "tools" / "build.py")], check=True)

    version = builder.resolve_version()
    pub_b64, chrome_id = builder.ensure_keys()
    firefox_id = builder.FIREFOX_EXT_ID
    log("version %s, Chrome extension ID %s" % (version, chrome_id))

    if WORK.exists():
        shutil.rmtree(WORK)
    pkg = WORK / "package"
    pkg.mkdir(parents=True)

    # 2. assemble package layout
    log("step 2/3: assembling package")
    shutil.copytree(DIST / "chrome", pkg / "PattBrowser-Chrome")

    host_dir = pkg / "host"
    host_dir.mkdir()
    shutil.copy2(DIST / "native" / "patt-chrome-host.exe", host_dir / "patt-chrome-host.exe")
    shutil.copy2(DIST / "native" / "xray.exe", host_dir / "xray.exe")
    if (DIST / "native" / "xray-LICENSE.txt").exists():
        shutil.copy2(DIST / "native" / "xray-LICENSE.txt", host_dir / "xray-LICENSE.txt")
    tmpl = (ROOT / "native" / "install-zip.ps1.tmpl").read_text(encoding="utf-8")
    (host_dir / "install.ps1").write_text(render_template(tmpl, chrome_id, firefox_id), encoding="utf-8-sig")
    shutil.copy2(ROOT / "native" / "install-host-zip.bat", pkg / "INSTALL-HOST.bat")
    (pkg / "README-FA.txt").write_text(README_TEMPLATE % {"version": version}, encoding="utf-8-sig")

    # 3. zip everything (one archive; extension folder + host + instructions)
    RELEASE.mkdir(parents=True, exist_ok=True)
    for old in RELEASE.glob("PattBrowser-Chrome-v*.zip"):
        try:
            old.unlink()
        except OSError:
            pass
    zip_path = RELEASE / ("PattBrowser-Chrome-v%s.zip" % version)
    log("step 3/3: writing %s" % zip_path.name)
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for path in sorted(pkg.rglob("*")):
            if path.is_file():
                z.write(path, path.relative_to(pkg).as_posix())

    size_mb = zip_path.stat().st_size / 1024 / 1024
    sha = hashlib.sha256(zip_path.read_bytes()).hexdigest()
    print()
    print("=" * 64)
    print("Release zip ready: %s (%.2f MB)" % (zip_path, size_mb))
    print("  Extension folder inside: PattBrowser-Chrome/")
    print("  Host installer inside   : INSTALL-HOST.bat")
    print("  SHA256: %s" % sha)
    print("=" * 64)


if __name__ == "__main__":
    main()
