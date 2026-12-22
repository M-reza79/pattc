"""Release builder for Patt Browser (like `flutter build apk --release`).

Usage (from patt-browser/):
    python tools/build_release.py
or double-click build-release.bat

Outputs (release/):
    PattBrowser-Setup-<ver>.exe            single-file Windows GUI installer
    PattBrowser-Chrome-<ver>.crx           packed Chrome extension (signed with our key)
    PattBrowser-Chrome-<ver>-unpacked.zip  unpacked Chrome extension folder
    PattBrowser-Firefox-<ver>.xpi          Firefox extension package (unsigned)
    README.md, SHA256SUMS.txt
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
RELEASE = ROOT / "release"
WORK = ROOT / "build" / "release-work"
sys.path.insert(0, str(ROOT / "tools"))
import build as builder  # noqa: E402

CHROME_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    str(Path.home() / r"AppData\Local\Google\Chrome\Application\chrome.exe"),
]


def log(msg):
    print("[release]", msg)


def find_chrome():
    for c in CHROME_CANDIDATES:
        if os.path.exists(c):
            return c
    return None


def zip_dir(src_dir, zip_path, prefix=""):
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        src = Path(src_dir)
        for path in sorted(src.rglob("*")):
            if path.is_file():
                arc = (Path(prefix) / path.relative_to(src)).as_posix() if prefix else path.relative_to(src).as_posix()
                z.write(path, arc)


def copy_tree(src, dst):
    if Path(dst).exists():
        shutil.rmtree(dst)
    shutil.copytree(src, dst)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    os.chdir(ROOT)
    log("step 1/6: building extension + native host")
    subprocess.run([sys.executable, str(ROOT / "tools" / "build.py")], check=True)

    version = json.loads((ROOT / "manifests" / "chrome.json").read_text(encoding="utf-8"))["version"]
    pub_b64, chrome_id = builder.ensure_keys()
    firefox_id = builder.FIREFOX_EXT_ID

    if RELEASE.exists():
        shutil.rmtree(RELEASE)
    RELEASE.mkdir(parents=True)
    if WORK.exists():
        shutil.rmtree(WORK)
    WORK.mkdir(parents=True)

    artifacts = []

    # 2. Chrome CRX (packed with our key, same ID as the unpacked manifest)
    log("step 2/6: packing Chrome CRX")
    chrome = find_chrome()
    if not chrome:
        raise SystemExit("Chrome was not found; needed for --pack-extension to create the CRX")
    crx_src = WORK / "crx-src"
    copy_tree(DIST / "chrome", crx_src)
    key_pem = ROOT / "build" / "keys" / "chrome-extension-key.pem"
    res = subprocess.run([chrome, "--pack-extension=" + str(crx_src),
                          "--pack-extension-key=" + str(key_pem), "--no-message-box"],
                         capture_output=True, text=True, timeout=120)
    crx_file = Path(str(crx_src) + ".crx")
    if not crx_file.exists():
        sys.stderr.write(res.stdout + "\n" + res.stderr + "\n")
        raise SystemExit("Chrome did not produce a CRX file")
    crx_out = RELEASE / ("PattBrowser-Chrome-%s.crx" % version)
    shutil.copy2(crx_file, crx_out)
    artifacts.append(crx_out)
    log("CRX: %s (%d bytes)" % (crx_out.name, crx_out.stat().st_size))

    # 3. unpacked zip + Firefox XPI
    log("step 3/6: zipping unpacked Chrome folder and Firefox XPI")
    unpacked_zip = RELEASE / ("PattBrowser-Chrome-%s-unpacked.zip" % version)
    zip_dir(DIST / "chrome", unpacked_zip)
    artifacts.append(unpacked_zip)

    xpi_out = RELEASE / ("PattBrowser-Firefox-%s.xpi" % version)
    zip_dir(DIST / "firefox", xpi_out)
    artifacts.append(xpi_out)
    log("Firefox XPI: %s (unsigned; for Firefox Developer Edition / temporary load)" % xpi_out.name)

    # 4. payload for the Windows installer
    log("step 4/6: assembling installer payload")
    payload_dir = WORK / "payload"
    payload_dir.mkdir(parents=True)
    shutil.copy2(DIST / "native" / "patt-chrome-host.exe", payload_dir / "patt-chrome-host.exe")
    shutil.copy2(DIST / "native" / "xray.exe", payload_dir / "xray.exe")
    if (DIST / "native" / "xray-LICENSE.txt").exists():
        shutil.copy2(DIST / "native" / "xray-LICENSE.txt", payload_dir / "xray-LICENSE.txt")
    copy_tree(DIST / "chrome", payload_dir / "extension" / "chrome")
    copy_tree(DIST / "firefox", payload_dir / "extension" / "firefox")
    if (ROOT / "README.md").exists():
        shutil.copy2(ROOT / "README.md", payload_dir / "README.md")
    payload_zip = WORK / "payload.zip"
    zip_dir(payload_dir, payload_zip)
    log("payload: %d bytes (xray + host + extensions)" % payload_zip.stat().st_size)

    # 5. compile setup executable
    log("step 5/6: compiling Windows installer (PattBrowser-Setup)")
    csc = builder.find_csc()
    ico = ROOT / "build" / "installer.ico"
    if not ico.exists():
        raise SystemExit("installer.ico is missing; run tools/make_icons.py")
    setup_src = (ROOT / "native" / "setup.cs").read_text(encoding="utf-8")
    setup_src = (setup_src.replace("__HOST_NAME__", builder.HOST_NAME)
                         .replace("__CHROME_EXT_ID__", chrome_id)
                         .replace("__FIREFOX_EXT_ID__", firefox_id)
                         .replace("__VERSION__", version))
    setup_cs = WORK / "setup.cs"
    setup_cs.write_text(setup_src, encoding="utf-8")
    setup_exe = RELEASE / ("PattBrowser-Setup-%s.exe" % version)
    framework_dir = os.path.dirname(csc)
    cmd = [
        csc, "-nologo", "-optimize+", "-target:winexe",
        "-out:" + str(setup_exe),
        "-win32icon:" + str(ico),
        "-lib:" + framework_dir,
        "-r:System.dll", "-r:System.Core.dll", "-r:System.Drawing.dll",
        "-r:System.Windows.Forms.dll", "-r:System.IO.Compression.dll",
        "-r:System.IO.Compression.FileSystem.dll",
        "-resource:%s,payload.zip" % payload_zip,
        str(setup_cs),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0 or not setup_exe.exists():
        sys.stderr.write(res.stdout + "\n" + res.stderr + "\n")
        raise SystemExit("installer compilation failed")
    artifacts.append(setup_exe)
    log("Setup EXE: %s (%0.2f MB)" % (setup_exe.name, setup_exe.stat().st_size / 1024 / 1024))

    # 6. docs + checksums
    log("step 6/6: writing docs and checksums")
    if (ROOT / "README.md").exists():
        shutil.copy2(ROOT / "README.md", RELEASE / "README.md")
    install_txt = (
        "Patt Browser %s — release artifacts\r\n"
        "=====================================\r\n\r\n"
        "1) PattBrowser-Setup-%s.exe\r\n"
        "   Windows installer (no admin needed). Installs xray + native host and\r\n"
        "   registers Native Messaging for Chrome/Chromium/Edge/Firefox.\r\n"
        "   After install it opens chrome://extensions and the extension folder.\r\n"
        "   In Chrome: enable Developer mode -> Load unpacked -> choose:\r\n"
        "   %%LOCALAPPDATA%%\\PattChrome\\extension\\chrome\r\n"
        "   Silent: PattBrowser-Setup-%s.exe --silent --no-open\r\n"
        "   Uninstall: run it with --uninstall (or Apps & Features).\r\n\r\n"
        "2) PattBrowser-Chrome-%s.crx\r\n"
        "   Signed package of the Chrome extension (same extension ID).\r\n"
        "   Chrome blocks off-store CRX in normal mode; use Load unpacked from the\r\n"
        "   installer, or use this CRX for developer-mode / enterprise policy flows.\r\n\r\n"
        "3) PattBrowser-Chrome-%s-unpacked.zip\r\n"
        "   The unpacked Chrome extension folder (extract and Load unpacked).\r\n\r\n"
        "4) PattBrowser-Firefox-%s.xpi\r\n"
        "   Firefox package. Release Firefox requires AMO signing for permanent\r\n"
        "   install; Developer Edition/Nightly can load unsigned with\r\n"
        "   xpinstall.signatures.required=false, or use about:debugging.\r\n"
    ) % (version, version, version, version, version, version)
    (RELEASE / "INSTALL.txt").write_text(install_txt, encoding="utf-8")

    lines = []
    for p in sorted(artifacts):
        lines.append("%s  %s" % (sha256_file(p), p.name))
    (RELEASE / "SHA256SUMS.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")

    print()
    print("=" * 64)
    print("Release build finished: %s" % RELEASE)
    for p in artifacts:
        print("  %-42s %8.2f MB" % (p.name, p.stat().st_size / 1024 / 1024))
    print("  Extension ID (Chrome): %s" % chrome_id)
    print("  Extension ID (Firefox): %s" % firefox_id)
    print("=" * 64)


if __name__ == "__main__":
    main()
