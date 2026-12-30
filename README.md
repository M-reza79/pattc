<div align="center">

<img src="patt-browser/extension/icons/icon128.png" width="96" alt="Patt Browser" />

# پت کروم — Patt Browser

**پروکسی مرورگر با هستهٔ محلی Xray برای Chrome / Firefox — سازگار با لینک‌ها و کانفیگ‌های PattN / PattNG**

[![Latest release](https://img.shields.io/github/v/release/M-reza79/pattc?color=7c6cff&label=release)](https://github.com/M-reza79/pattc/releases/latest)
[![Release workflow](https://github.com/M-reza79/pattc/actions/workflows/release.yml/badge.svg)](https://github.com/M-reza79/pattc/actions/workflows/release.yml)

**[دانلود آخرین نسخه از Releases](https://github.com/M-reza79/pattc/releases/latest)**

</div>

---

## پت کروم چیست؟

یک افزونهٔ کروم/فایرفاکس که کانفیگ‌های V2Ray (لینک‌های `vless`، `vmess`، `trojan`، `ss` و `socks`) را اضافه می‌کند و **فقط ترافیک همین مرورگر** را از آن‌ها عبور می‌دهد. چون مرورگرها به‌تنهایی پروتکل‌هایی مثل VLESS/Reality را نمی‌فهمند، افزونه یک **هستهٔ محلی `xray.exe`** را روی `127.0.0.1` اجرا می‌کند و پروکسی کروم را به آن وصل می‌کند؛ دقیقاً همان کاری که PattN/PattNG برای کل سیستم انجام می‌دهند، ولی این‌بار فقط داخل مرورگر.

- **بدون نیاز به ادمین** — نصب در `%LOCALAPPDATA%\PattChrome`
- **رابط فارسی و راست‌به‌چپ** با تست تاخیر واقعی، سوییچ کانفیگ حین اتصال و مدیریت آسان لیست
- **هستهٔ Xray 26** (فرمت flat outbound جدید، همان چیزی که PattN استفاده می‌کند)
- **ریلیز خودکار** — هر push روی شاخهٔ `main` یک Release جدید با یک فایل زیپ می‌سازد

<p align="center">
  <img src="docs/screenshots/popup-list.png" width="200" alt="لیست کانفیگ‌ها">
  <img src="docs/screenshots/popup-connected.png" width="200" alt="اتصال برقرارشده">
  <img src="docs/screenshots/popup-add.png" width="200" alt="افزودن کانفیگ">
</p>
<p align="center"><sub>رابط افزونه: لیست کانفیگ‌ها، وضعیت اتصال و تست تاخیر، و پنجرهٔ افزودن لینک با نمایش خطاها</sub></p>

---

## نصب سریع (زیپ تک‌فایلی)

از صفحهٔ [Releases](https://github.com/M-reza79/pattc/releases/latest) فایل زیر را دانلود کن:

```
PattBrowser-Chrome-v<version>.zip
```

این زیپ شامل همه‌چیز است:

| داخل زیپ | کاربرد |
|---|---|
| `PattBrowser-Chrome/` | پوشهٔ افزونه؛ همین را در Chrome با **Load unpacked** اضافه می‌کنی |
| `INSTALL-HOST.bat` + `host/` | نصب یک‌بارهٔ هستهٔ محلی Xray و ثبت Native Messaging (Chrome / Chromium / Edge) |
| `README-FA.txt` | راهنمای کوتاه فارسی |

### مراحل

1. زیپ را دانلود و از حالت فشرده خارج کن.
2. روی **`INSTALL-HOST.bat`** دابل‌کلیک کن (نیاز به ادمین ندارد). اگر Chrome از قبل باز بوده، کامل ببند و باز کن.
3. در Chrome به `chrome://extensions` برو، **Developer mode** را روشن کن، روی **Load unpacked** بزن و پوشهٔ `PattBrowser-Chrome` را انتخاب کن.
4. آیکون «پت کروم» را در نوار افزونه‌ها پین کن، روی آن بزن، لینک کانفیگت را اضافه کن و **اتصال** را بزن.

> نکته: افزونه باید با حالت Developer mode نصب شود چون Chrome نصب افزونهٔ خارج از Web Store را در حالت عادی محدود کرده است. Extension ID ثابت است تا Native Messaging همیشه با آن هم‌خوان باشد.

---

## امکانات

| ویژگی | توضیح |
|---|---|
| لینک‌های پشتیبانی‌شده | `vless://`، `vmess://` (Base64 و استاندارد URI)، `trojan://`، `ss://` (SIP002، قدیمی، 2022)، `socks://` / `socks5://` |
| ترنسپورت‌ها | `tcp`/`raw` (شامل `headerType=http`)، `ws`، `grpc` (gun/multi)، `httpupgrade`، `xhttp` (با `mode` و `extra`) |
| امنیت | `TLS` (sni، alpn، fp، cs، cp، esr، ech، vcn، pcs) و `Reality` (pbk، sid، spx، pqv) |
| سازگاری با فورک PattN | فیلد `fm` (finalmask مثل fragment/merge)، `dialMode`، `tut`، IPv6 بدون براکت |
| Shadowsocks | پلاگین‌های `obfs-local` (obfs=http) و `v2ray-plugin` (websocket، با/بدون TLS) |
| مدیریت کانفیگ | افزودن چندخطی، تشخیص تکراری‌ها، حذف، تست تاخیر تکی و «تست همه» |
| اتصال | سوییچ خودکار کانفیگ حین اتصال، نمایش مدت اتصال، بج ON روی آیکون، ذخیرهٔ وضعیت بین اجراها |
| حریم خصوصی | کانفیگ‌ها فقط در `chrome.storage.local` همین مرورگر؛ هسته فقط روی `127.0.0.1` گوش می‌دهد؛ هیچ تلمتری‌ای وجود ندارد |

**پشتیبانی نمی‌شود:** `aether://` (پروتکل اختصاصی فورک PattN)، Hysteria2، TUIC، Naive، MASQUE، پروفایل‌های Custom JSON و ترنسپورت‌های `kcp`/`quic`/`h2`. این موارد با پیام واضح رد می‌شوند و بقیهٔ لینک‌ها سالم اضافه می‌شوند.

---

## نحوهٔ کار

```
┌──────────────────────┐   runtime message   ┌──────────────────────────┐
│  Popup (popup.html)  │ ──────────────────▶ │  Background worker       │
│  UI فارسی RTL        │                     │  storage + proxy API     │
└──────────────────────┘                     └──────┬───────────┬───────┘
                                                    │           │ chrome.proxy
                                    native messaging│           ▼
                                                    ▼     Chrome → 127.0.0.1:10809
                                        patt-chrome-host.exe
                                                    │  start / stop / status / test
                                                    ▼
                                          xray.exe (فقط loopback)
```

1. `extension/lib/parser.js` لینک اشتراکی را به یک پروفایل نرمال تبدیل می‌کند.
2. `extension/lib/xray.js` کانفیگ کلاینت Xray 26 را می‌سازد (inbound از نوع `mixed` روی پورت `10809`).
3. برنامهٔ واسط (`patt-chrome-host.exe`) کانفیگ را با `xray run -test` اعتبارسنجی می‌کند، `xray.exe` را به‌صورت detached اجرا می‌کند و پورت آزاد را برمی‌گرداند.
4. افزونه با `chrome.proxy.settings` پروکسی مرورگر را روی `127.0.0.1:10809` تنظیم می‌کند و با قطع اتصال، پروکسی را برمی‌گرداند و هسته را می‌بندد.

---

## ریلیز خودکار روی GitHub

ورک‌فلو [`.github/workflows/release.yml`](.github/workflows/release.yml) با هر **push روی شاخهٔ `main`** اجرا می‌شود و:

1. افزونه و برنامهٔ واسط را روی `windows-latest` می‌سازد (Extension ID ثابت از `patt-browser/keys/chrome-extension-pub.b64`).
2. آخرین نسخهٔ رسمی Xray-core را از Releases پروژهٔ XTLS دانلود می‌کند.
3. با `patt-browser/tools/build_zip.py` یک فایل زیپ می‌سازد.
4. یک GitHub Release با تگ `v1.0.<شمارهٔ اجرای ورک‌فلو>` منتشر می‌کند و همان زیپ را ضمیمه می‌کند.

ساخت محلی:

```bash
# فقط زیپ تک‌فایلی (همان دارایی GitHub Release)
python patt-browser/tools/build_zip.py

# خروجی‌های اضافی محلی: Setup.exe گرافیکی، CRX، XPI، زیپ unpacked
python patt-browser/tools/build_release.py
```

نصاب گرافیکی اختیاری ویندوز (خروجی `build_release.py`):

<p align="center">
  <img src="docs/screenshots/installer.png" width="340" alt="نصاب گرافیکی پت کروم">
</p>

---

## ساختار پروژه

```
.
├── .github/workflows/release.yml     # ریلیز خودکار با هر push روی main
├── docs/screenshots/                 # تصاویر README
└── patt-browser/
    ├── extension/                    # کد مشترک افزونه (popup، background، lib، فونت، آیکون)
    ├── manifests/                    # قالب manifest کروم و فایرفاکس
    ├── keys/                         # کلید عمومی ثابت افزونه (برای Extension ID)
    ├── native/                       # سورس host.cs، نصب‌کنندهٔ Setup و قالب‌های اسکریپت
    ├── tools/                        # build.py، build_zip.py، build_release.py، make_icons.py
    ├── tests/                        # تست پارسر، تست هسته و E2E کروم
    └── README.md                     # مستندات کامل‌تر (نصب دستی، عیب‌یابی، حالت‌های خط فرمان)
```

---

## محدودیت‌ها و نکات

- فقط ترافیک **همین مرورگر** (HTTP/HTTPS/WebSocket) از پروکسی رد می‌شود؛ کل ویندوز، برنامه‌های دیگر، WebRTC و UDP تغییر نمی‌کنند.
- پوشهٔ `PattBrowser-Chrome` را بعد از Load unpacked جابه‌جا یا حذف نکن.
- Chrome برای نصب افزونهٔ خارج از فروشگاه به Developer mode نیاز دارد؛ نصب در حالت Incognito به فعال‌کردن دستی افزونه در Incognito نیاز دارد.
- برای فایرفاکس امکان بارگذاری موقت از `about:debugging` وجود دارد (مستندات کامل در [README پروژه](patt-browser/README.md))؛ نصب دائمی نیاز به امضای AMO دارد.
- در Xray نسخهٔ ۲۶ فیلد `allowInsecure` حذف شده؛ کانفیگ‌های ناامن بدون `pcs`/`vcn` مثل PattN رفتار می‌کنند.

---

## عیب‌یابی

| مشکل | راه‌حل |
|---|---|
| «هستهٔ محلی هنوز نصب نشده» | `INSTALL-HOST.bat` را اجرا کن و مرورگر را کامل ببند و باز کن. |
| «Xray کانفیگ را نپذیرفت» | روی «جزئیات خطا» در بنر بزن؛ معمولاً یک فیلد غیرمعمول در لینک است. |
| تست تاخیر «بدون پاسخ» | سرور مقصد در دسترس نیست یا کانفیگ کار نمی‌کند؛ اتصال واقعی را امتحان کن. |
| لاگ‌ها | `%LOCALAPPDATA%\PattChrome\host.log` و `%LOCALAPPDATA%\PattChrome\xray-error.log` |
| حذف کامل هسته | پوشهٔ `%LOCALAPPDATA%\PattChrome` را پاک کن و کلیدهای `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.patt.browser` (و Chromium/Edge) را حذف کن؛ یا از `PattBrowser-Setup.exe` / `uninstall.bat` استفاده کن. |

مستندات کامل‌تر (روش‌های نصب، Build Release با Setup/CRX/XPI، حالت‌های خط فرمان و تست‌ها): [patt-browser/README.md](patt-browser/README.md)

---

## قدردانی

- هستهٔ [Xray-core](https://github.com/XTLS/Xray-core) از پروژهٔ XTLS
- فونت [Vazirmatn](https://github.com/rastikerdar/vazirmatn) (SIL OFL 1.1)
- الهام‌گرفته از [v2rayN](https://github.com/2dust/v2rayN) / [v2rayNG](https://github.com/2dust/v2rayNG) و فورک‌های PattN / PattNG
