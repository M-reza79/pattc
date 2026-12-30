"""Build the Patt Browser extension and native host.

Usage (from patt-browser/):
    python tools/build.py

Outputs:
    dist/chrome/     -> load unpacked in Chrome/Chromium/Edge
    dist/firefox/    -> load temporary add-on (manifest.json) in Firefox
    dist/native/     -> native host exe, xray.exe, license
    dist/install.bat / install.ps1 / uninstall.bat / uninstall.ps1
"""
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
BUILD = ROOT / "build"
KEYS = BUILD / "keys"
PUBKEY_FILE = ROOT / "keys" / "chrome-extension-pub.b64"
HOST_NAME = "com.patt.browser"
FIREFOX_EXT_ID = "patt-browser@patterniha.local"


def log(msg):
    print("[build]", msg)


def find_csc():
    candidates = [
        r"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
        r"C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe",
    ]
    for c in candidates:
        if os.path.exists(c):
            return c
    raise SystemExit("csc.exe (.NET Framework compiler) was not found")


def ensure_keys():
    # A fixed public key in the repository keeps the unpacked extension ID
    # (and therefore the native-messaging allow-list) stable across CI builds
    # and releases without committing the private signing key.
    if PUBKEY_FILE.exists():
        pub_b64 = PUBKEY_FILE.read_text(encoding="ascii").strip()
        pub = base64.b64decode(pub_b64)
        digest = hashlib.sha256(pub).hexdigest()[:32]
        ext_id = "".join(chr(ord("a") + int(ch, 16)) for ch in digest)
        return pub_b64, ext_id

    KEYS.mkdir(parents=True, exist_ok=True)
    pem = KEYS / "chrome-extension-key.pem"
    der = KEYS / "chrome-extension-pub.der"
    if not (pem.exists() and der.exists()):
        openssl = shutil.which("openssl")
        if not openssl:
            raise SystemExit("openssl is required to create the extension key (needed for a stable extension ID)")
        log("generating extension key pair with openssl")
        subprocess.run([openssl, "genrsa", "-out", str(pem), "2048"], check=True, capture_output=True)
        subprocess.run([openssl, "pkey", "-in", str(pem), "-pubout", "-outform", "DER", "-out", str(der)],
                       check=True, capture_output=True)
    pub = der.read_bytes()
    pub_b64 = base64.b64encode(pub).decode("ascii")
    digest = hashlib.sha256(pub).hexdigest()[:32]
    ext_id = "".join(chr(ord("a") + int(ch, 16)) for ch in digest)
    return pub_b64, ext_id


def resolve_version():
    version = os.environ.get("PATT_VERSION", "").strip()
    if not version:
        version = json.loads((ROOT / "manifests" / "chrome.json").read_text(encoding="utf-8"))["version"]
    if not re.match(r"^\d+(\.\d+){0,3}$", version):
        raise SystemExit("Invalid extension version %r (must be 1-4 dot-separated integers)" % version)
    for part in version.split("."):
        if int(part) > 65535:
            raise SystemExit("Invalid extension version %r (each part must be <= 65535)" % version)
    return version


def compile_host():
    csc = find_csc()
    out_exe = BUILD / "bin" / "patt-chrome-host.exe"
    out_exe.parent.mkdir(parents=True, exist_ok=True)
    res = subprocess.run(
        [csc, "-nologo", "-optimize+", "-target:exe", "-out:" + str(out_exe),
         "-r:System.Web.Extensions.dll", str(ROOT / "native" / "host.cs")],
        capture_output=True, text=True,
    )
    if res.returncode != 0 or not out_exe.exists():
        sys.stderr.write(res.stdout + "\n" + res.stderr + "\n")
        raise SystemExit("host compilation failed")
    log("compiled native host: %s (%d bytes)" % (out_exe, out_exe.stat().st_size))
    return out_exe


def find_xray():
    candidates = []
    env_x = os.environ.get("XRAY_EXE")
    if env_x:
        candidates.append(Path(env_x))
    candidates += [
        Path.home() / "Desktop" / "PattN-windows-64" / "bin" / "xray" / "xray.exe",
        BUILD / "bin" / "xray.exe",
    ]
    for c in candidates:
        if c.exists():
            lic = c.parent / "LICENSE"
            if not lic.exists():
                lic = c.parent.parent / "LICENSE"
            return c, lic
    # Fallback: download the latest official Xray-core release for Windows 64-bit
    log("xray.exe not found locally; downloading latest Xray-core release")
    cache = BUILD / "cache"
    cache.mkdir(parents=True, exist_ok=True)
    headers = {"User-Agent": "patt-browser-build"}
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request("https://api.github.com/repos/XTLS/Xray-core/releases/latest",
                                 headers=headers)
    with urllib.request.urlopen(req, timeout=30) as r:
        release = json.load(r)
    asset = None
    for a in release.get("assets", []):
        if a["name"].lower() == "xray-windows-64.zip":
            asset = a
            break
    if not asset:
        raise SystemExit("could not find Xray-windows-64.zip in the latest release")
    zpath = cache / asset["name"]
    if not zpath.exists():
        log("downloading " + asset["browser_download_url"])
        urllib.request.urlretrieve(asset["browser_download_url"], zpath)
    out = cache / "xray"
    out.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zpath) as z:
        z.extract("xray.exe", out)
        try:
            z.extract("LICENSE", out)
        except KeyError:
            pass
    return out / "xray.exe", out / "LICENSE"


def copy_extension(browser, manifest_obj, pub_b64):
    target = DIST / browser
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(ROOT / "extension", target)
    if browser == "chrome":
        manifest_obj = dict(manifest_obj)
        manifest_obj["key"] = pub_b64
    (target / "manifest.json").write_text(
        json.dumps(manifest_obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    log("built extension: %s" % target)
    return target


def render_template(text, chrome_id, firefox_id):
    return (text.replace("__HOST_NAME__", HOST_NAME)
                .replace("__CHROME_EXT_ID__", chrome_id)
                .replace("__FIREFOX_EXT_ID__", firefox_id))


def main():
    os.chdir(ROOT)
    DIST.mkdir(parents=True, exist_ok=True)
    BUILD.mkdir(parents=True, exist_ok=True)

    # 1. icons
    try:
        import PIL  # noqa: F401
        subprocess.run([sys.executable, str(ROOT / "tools" / "make_icons.py")], check=True)
    except ImportError:
        if not (ROOT / "extension" / "icons" / "icon128.png").exists():
            raise SystemExit("Pillow is required to generate icons (or provide extension/icons/icon*.png)")

    # 2. extension key + ID + version
    pub_b64, chrome_id = ensure_keys()
    version = resolve_version()
    log("Chrome extension ID: %s (version %s)" % (chrome_id, version))

    # 3. manifests
    chrome_manifest = json.loads((ROOT / "manifests" / "chrome.json").read_text(encoding="utf-8"))
    chrome_manifest["version"] = version
    firefox_manifest_text = (ROOT / "manifests" / "firefox.json").read_text(encoding="utf-8")
    firefox_manifest_text = firefox_manifest_text.replace("__FIREFOX_EXT_ID__", FIREFOX_EXT_ID)
    firefox_manifest = json.loads(firefox_manifest_text)
    firefox_manifest["version"] = version
    copy_extension("chrome", chrome_manifest, pub_b64)
    copy_extension("firefox", firefox_manifest, pub_b64)

    # 4. native host exe + xray
    host_exe = compile_host()
    xray_exe, xray_license = find_xray()
    log("using xray core: %s" % xray_exe)
    native_dist = DIST / "native"
    if native_dist.exists():
        shutil.rmtree(native_dist)
    native_dist.mkdir(parents=True)
    shutil.copy2(host_exe, native_dist / "patt-chrome-host.exe")
    shutil.copy2(xray_exe, native_dist / "xray.exe")
    if xray_license and Path(xray_license).exists():
        shutil.copy2(xray_license, native_dist / "xray-LICENSE.txt")

    # 5. install / uninstall scripts (rendered with IDs)
    for name in ("install", "uninstall"):
        tmpl = (ROOT / "native" / (name + ".ps1.tmpl")).read_text(encoding="utf-8")
        (DIST / (name + ".ps1")).write_text(render_template(tmpl, chrome_id, FIREFOX_EXT_ID), encoding="utf-8-sig")
        shutil.copy2(ROOT / "native" / (name + ".bat"), DIST / (name + ".bat"))

    # 6. README
    if (ROOT / "README.md").exists():
        shutil.copy2(ROOT / "README.md", DIST / "README.md")

    print()
    print("=" * 62)
    print("Build finished: %s" % DIST)
    print("  Version             : %s" % version)
    print("  Chrome extension ID : %s" % chrome_id)
    print("  Firefox extension ID: %s" % FIREFOX_EXT_ID)
    print("  Native host name    : %s" % HOST_NAME)
    print()
    print("Next:")
    print("  1) Run dist\\install.bat (installs host + xray, registers native messaging)")
    print("  2) Chrome: chrome://extensions -> Developer mode -> Load unpacked -> dist\\chrome")
    print("  3) Firefox: about:debugging -> Load Temporary Add-on -> dist\\firefox\\manifest.json")
    print("=" * 62)


if __name__ == "__main__":
    main()
