# پت کروم (Patt Browser) — پروکسی مرورگر با هستهٔ Xray

افزونهٔ Chrome / Firefox (Manifest V3) برای اضافه‌کردن کانفیگ‌های V2Ray و عبور دادن **فقط ترافیک همین مرورگر** از آن‌ها — با همان هستهٔ `xray.exe` و همان فرمت کانفیگی که PattN/PattNG استفاده می‌کنند.

برخلاف افزونه‌های عادی، این افزونه پروتکل‌هایی مثل VLESS/Reality، VMess، Trojan و Shadowsocks را خودش پیاده نکرده (مرورگر چنین امکانی ندارد)؛ به‌جای آن یک **هستهٔ محلی Xray** را روی `127.0.0.1` اجرا می‌کند و پروکسی کروم/فایرفاکس را به آن وصل می‌کند. بنابراین همهٔ ترنسپورت‌ها و تنظیمات کانفیگ‌های PattN پشتیبانی می‌شوند.

---

## نصب سریع (ویندوز)

### روش ۰ — دانلود زیپ از GitHub Releases (ساده‌ترین)

در صفحهٔ [Releases مخزن](https://github.com/M-reza79/pattc/releases) آخرین فایل زیر را دانلود کن:

```
PattBrowser-Chrome-v<version>.zip
```

این زیپ تک‌فایلی شامل همه‌چیز است:
- پوشهٔ `PattBrowser-Chrome/` → همین را در Chrome با **Load unpacked** اضافه می‌کنی
- `INSTALL-HOST.bat` و پوشهٔ `host/` → نصب هستهٔ محلی Xray و ثبت Native Messaging (بدون نیاز به ادمین)
- `README-FA.txt` → راهنمای کوتاه فارسی

مراحل:
1. زیپ را از حالت فشرده خارج کن.
2. روی `INSTALL-HOST.bat` دابل‌کلیک کن (فقط بار اول؛ اگر Chrome باز بود بعدش ببند و باز کن).
3. در Chrome به `chrome://extensions` برو، **Developer mode** را روشن کن، **Load unpacked** را بزن و پوشهٔ `PattBrowser-Chrome` را انتخاب کن.
4. آیکون «پت کروم» را پین کن، کانفیگ اضافه کن و **اتصال** را بزن.

> این زیپ به‌صورت خودکار با هر push روی شاخهٔ `main` توسط GitHub Actions ساخته و به‌عنوان Release جدید منتشر می‌شود (فایل `.github/workflows/release.yml`).

### روش ۱ — فایل نصبی (پیشنهادی)

فایل زیر را دابل‌کلیک کن:

```
release\PattBrowser-Setup-1.0.0.exe
```

نصاب گرافیکی (بدون نیاز به دسترسی ادمین):
- `xray.exe` و برنامهٔ واسط را در `%LOCALAPPDATA%\PattChrome` نصب می‌کند.
- فایل‌های افزونه را در `%LOCALAPPDATA%\PattChrome\extension\chrome` و `...\firefox` کپی می‌کند.
- Native Messaging را برای **Chrome، Chromium، Edge و Firefox** در رجیستری کاربر جاری (`HKCU`) ثبت می‌کند.
- در «برنامه‌ها و ویژگی‌های» ویندوز (`Apps & Features`) یک ردیف «پت کروم (Patt Browser)» با حذف‌کنندهٔ کامل اضافه می‌کند.
- در پایان صفحهٔ `chrome://extensions` و پوشهٔ افزونه را باز می‌کند.

حالت‌های خط فرمان:

```
PattBrowser-Setup-1.0.0.exe --silent --no-open      نصب بی‌صدا
PattBrowser-Setup-1.0.0.exe --uninstall              حذف نصب (یا از Apps & Features)
PattBrowser-Setup-1.0.0.exe --uninstall --silent     حذف بی‌صدا
```

> نکتهٔ مهم: کروم نصب خودکار افزونهٔ خارج از Chrome Web Store را محدود کرده؛ به همین دلیل بعد از نصب، یک‌بار باید در `chrome://extensions` حالت **Developer mode** را روشن کنی و با **Load unpacked** پوشهٔ `%LOCALAPPDATA%\PattChrome\extension\chrome` را انتخاب کنی. این تنها قدم دستی است و بعد از آن همه‌چیز مثل یک افزونهٔ عادی کار می‌کند.

### روش ۲ — نصب دستی هسته از پوشهٔ dist

فایل زیر را اجرا کن (نیازی به Run as administrator نیست):

```
dist\install.bat
```

این اسکریپت:
- `patt-chrome-host.exe` و `xray.exe` را در `%LOCALAPPDATA%\PattChrome` کپی می‌کند.
- Native Messaging را برای **Chrome، Chromium، Edge و Firefox** در رجیستری کاربر جاری (`HKCU`) ثبت می‌کند.
- بعد از نصب، اگر مرورگر باز بود آن را کامل ببند و دوباره باز کن.

### بارگذاری افزونه در Chrome

1. به `chrome://extensions` برو.
2. کلید **Developer mode** (بالا سمت راست) را روشن کن.
3. روی **Load unpacked** بزن و پوشهٔ `dist\chrome` (یا بعد از نصب با Setup، پوشهٔ `%LOCALAPPDATA%\PattChrome\extension\chrome`) را انتخاب کن.
4. آیکون «پت کروم» را در نوار افزونه‌ها (کنار آیکون پازل) پین کن.

> نکته: از Chrome 137 به بعد سوییچ خط فرمان `--load-extension` حذف شده؛ روش «Load unpacked» از صفحهٔ `chrome://extensions` همچنان کار می‌کند.

### بارگذاری افزونه در Firefox (اختیاری)

1. به `about:debugging#/runtime/this-firefox` برو.
2. روی **Load Temporary Add-on** بزن و فایل `dist\firefox\manifest.json` (یا بعد از نصب با Setup، `%LOCALAPPDATA%\PattChrome\extension\firefox\manifest.json`) را انتخاب کن.
3. نصب موقت با هر بار بستن فایرفاکس پاک می‌شود؛ برای نصب دائمی افزونه باید امضا (signed) شود.
4. Firefox برای تغییر پروکسی ممکن است نیاز به اجازهٔ «Run in Private Windows» داشته باشد؛ اگر خطای دسترسی گرفتی، این اجازه را به افزونه بده.

### ۴) استفاده

1. روی آیکون افزونه بزن.
2. **افزودن** → لینک کانفیگ را پیست کن (هر خط یک کانفیگ) → **افزودن**.
3. کانفیگ موردنظر را از لیست انتخاب کن (اگر اتصال برقرار باشد، با انتخاب کانفیگ دیگر خودکار سوییچ می‌شود).
4. **اتصال** را بزن. از این لحظه ترافیک HTTP/HTTPS/WebSocket کروم از کانفیگ رد می‌شود.
5. با **قطع اتصال** پروکسی مرورگر به حالت عادی برمی‌گردد و هستهٔ Xray متوقف می‌شود.

دکمهٔ ⚡ روی هر کانفیگ (و دکمهٔ «تست همه») تاخیر واقعی اتصال را از طریق همان کانفیگ اندازه می‌گیرد.

---

## ساخت خروجی ریلیز (مثل `flutter build release`)

### زیپ تک‌فایلی برای Chrome (همان دارایی GitHub Release)

```bash
python tools/build_zip.py
# یا با نسخهٔ دلخواه:
# PowerShell:  $env:PATT_VERSION="1.0.5"; python tools/build_zip.py
# bash:        PATT_VERSION=1.0.5 python tools/build_zip.py
```

خروجی: `release/PattBrowser-Chrome-v<version>.zip` — یک فایل زیپ شامل پوشهٔ `PattBrowser-Chrome`، نصب‌کنندهٔ هسته (`INSTALL-HOST.bat` + `host/`)، و `README-FA.txt`.

در GitHub، ورک‌فلو [`.github/workflows/release.yml`](../.github/workflows/release.yml) با هر push روی `main`:
1. نسخه را به‌صورت `1.0.<شمارهٔ اجرای ورک‌فلو>` تنظیم می‌کند (Extension ID ثابت از `keys/chrome-extension-pub.b64`).
2. `tools/build_zip.py` را اجرا می‌کند (Pillow، csc ویندوز و Xray-core از Releases رسمی XTLS).
3. یک GitHub Release با تگ `v1.0.<شماره>` می‌سازد و همان یک زیپ را ضمیمه می‌کند.

### خروجی‌های اضافی محلی (Setup / CRX / XPI)

برای ساخت یک‌جای همهٔ خروجی‌های محلی:

```bash
# ویندوز: دابل‌کلیک روی build-release.bat  یا:
python tools/build_release.py
```

خروجی‌ها در پوشهٔ `release/` ساخته می‌شوند:

| فایل | توضیح |
|---|---|
| `PattBrowser-Setup-1.0.0.exe` | فایل نصبی گرافیکی ویندوز (تک‌فایل، ۱۳.۵ مگابایت) شامل هستهٔ Xray، برنامهٔ واسط و هر دو افزونه؛ + حذف‌کننده در Apps & Features |
| `PattBrowser-Chrome-1.0.0.crx` | بستهٔ امضاشدهٔ افزونهٔ کروم با همان Extension ID |
| `PattBrowser-Chrome-1.0.0-unpacked.zip` | پوشهٔ افزونهٔ کروم برای Load unpacked |
| `PattBrowser-Firefox-1.0.0.xpi` | بستهٔ فایرفاکس (بدون امضای AMO؛ برای Developer Edition/Nightly یا بارگذاری موقت) |
| `SHA256SUMS.txt` و `INSTALL.txt` | چک‌سام و راهنمای کوتاه |

دربارهٔ نصب خودکار:
- **Chrome** اجازهٔ نصب خودکار افزونهٔ خارج از Web Store را نمی‌دهد؛ مسیر تضمینی همان فایل Setup + یک‌بار Load unpacked است. فایل `.crx` برای توزیع سازمانی/سیاست‌های Chrome یا نصب در حالت Developer mode است.
- برای نصب کاملاً بدون کلیک در کروم، تنها راه رسمی انتشار در Chrome Web Store یا استفاده از سیاست‌های سازمانی (ExtensionInstallForcelist) است.
- **Firefox** برای نصب دائمی نیاز به امضای AMO دارد؛ فایل `.xpi` بدون امضا فقط در Developer Edition/Nightly (با `xpinstall.signatures.required=false`) یا به‌صورت موقت در `about:debugging` نصب می‌شود.

---

## پروتکل‌ها و قابلیت‌ها

| مورد | پشتیبانی |
|---|---|
| لینک‌ها | `vless://`، `vmess://` (هر دو فرم Base64 و استاندارد URI)، `trojan://`، `ss://` (SIP002 و قدیمی/Base64، متدهای 2022)، `socks://` / `socks5://` |
| ترنسپورت‌ها | `tcp`/`raw` (شامل `headerType=http`)‌، `ws`، `grpc` (gun/multi)، `httpupgrade`، `xhttp` (شامل `mode` و `extra`) |
| امنیت | `tls` (sni، alpn، fp، cs، cp، esr، ech، vcn، pcs)، `reality` (pbk، sid، spx، pqv، fp) |
| افزونه‌های Shadowsocks | `obfs-local` با `obfs=http` و `v2ray-plugin` در حالت websocket (با/بدون tls) |
| سازگاری با فورک PattN | فیلد `fm` (finalmask مانند fragment/merge) به `streamSettings.finalmask` منتقل می‌شود؛ `dialMode` و `tut` هم پاس داده می‌شوند |
| ذخیره‌سازی | کانفیگ‌ها فقط به‌صورت محلی در `chrome.storage.local` همین مرورگر ذخیره می‌شوند |

**پشتیبانی نمی‌شود:** `aether://` (پروتکل اختصاصی فورک PattN)، Hysteria2، TUIC، Naive، MASQUE، پروفایل‌های Custom JSON، ترنسپورت‌های `kcp`/`quic`/`h2`، پلاگین‌های ناشناختهٔ Shadowsocks. این‌ها با پیام واضح رد می‌شوند و لیست کانفیگ را خراب نمی‌کنند.

> نکتهٔ TLS: در Xray نسخهٔ ۲۶ فیلد `allowInsecure` حذف شده است (مثل خود PattN). کانفیگ‌هایی که `allowInsecure=1` دارند بدون `pcs`/`vcn` ممکن است خطای گواهی بگیرند؛ این رفتار دقیقاً همان رفتار PattN است.

---

## معماری

```
┌────────────────────────────┐
│  Popup (popup.html/js/css) │  افزودن/انتخاب/حذف کانفیگ، تست تاخیر، اتصال
└─────────────┬──────────────┘
              │ chrome.runtime.sendMessage
┌─────────────▼──────────────┐
│ Background (background.js) │  chrome.storage.local + chrome.proxy.settings
└──────┬──────────────┬──────┘
       │              │ chrome.proxy → fixed_servers
       │ sendNativeMessage: 127.0.0.1:10809 (HTTP+ SOCKS5 mixed)
┌──────▼──────────────────────┐
│ com.patt.browser (host.exe) │  %LOCALAPPDATA%\PattChrome\patt-chrome-host.exe
│  - start/stop/status/test   │  xray-config.json / xray-error.log / host.log
└──────┬──────────────────────┘
       │ CreateProcess (detached, stdio=NUL)
┌──────▼──────────────────────┐
│ xray.exe run -c <config>    │  outbound: VLESS/VMess/Trojan/SS/SOCKS
└─────────────────────────────┘
```

- افزونه با `lib/parser.js` لینک اشتراکی را به یک پروفایل نرمال تبدیل می‌کند و `lib/xray.js` کانفیگ کلاینت Xray (فرمت flat outbound نسخهٔ ۲۶، همان چیزی که PattN تولید می‌کند) را می‌سازد.
- برنامهٔ واسط (Native Host) کانفیگ را با `xray run -test` اعتبارسنجی می‌کند، سپس `xray.exe` را به‌صورت detached اجرا می‌کند تا با idle شدن سرویس‌ورکر کروم یا بسته‌شدن popup قطع نشود. هسته فقط به `127.0.0.1` گوش می‌دهد.
- پورت پیش‌فرض `10809` است؛ اگر اشغال باشد برنامهٔ واسط خودش یک پورت آزاد انتخاب می‌کند و به افزونه برمی‌گرداند.
- هنگام بسته‌شدن کامل مرورگر، اتصال برای اجرای بعدی حفظ می‌شود (هسته detached می‌ماند)؛ با باز شدن مرورگر وضعیت پروکسی دوباره اعمال می‌شود. برای خاموش‌کردن هسته، «قطع اتصال» را بزن.

---

## محدودیت‌ها

- فقط ترافیک **همین مرورگر** از پروکسی عبور می‌کند؛ کل سیستم، برنامه‌های دیگر، WebRTC و UDP تغییر نمی‌کند.
- WebRTC/QUIC ممکن است مستقیماً ترافیک بفرستند چون `chrome.proxy` آن‌ها را پوشش نمی‌دهد (HTTP/3 روی درخواست‌های پروکسی‌شده غیرفعال است).
- رزولوشن DNS مقصد توسط خود Xray/سرور انجام می‌شود (چون از HTTP proxy استفاده می‌کنیم و نام دامنه به Xray داده می‌شود)، اما آدرس دامنهٔ خود سرور کانفیگ به‌صورت محلی resolve می‌شود.
- در Firefox نصب دائمی افزونهٔ بدون امضا ممکن نیست و ممکن است نیاز به اجازهٔ private windows باشد.
- کروم در حالت Incognito فقط اگر افزونه برای Incognito فعال باشد از تنظیم پروکسی استفاده می‌کند (افزونه‌های unpacked به‌طور پیش‌فرض در Incognito غیرفعال‌اند).

---

## عیب‌یابی

| مشکل | راه‌حل |
|---|---|
| «هستهٔ محلی هنوز نصب نشده» | `dist\install.bat` را اجرا کن و مرورگر را کامل ببند و باز کن. |
| «برنامهٔ واسط نصب یا ثبت نشده» | بررسی کن کلید `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.patt.browser` وجود دارد و به `%LOCALAPPDATA%\PattChrome\manifest-chrome.json` اشاره می‌کند. |
| «Xray کانفیگ را نپذیرفت» | روی «جزئیات خطا» در بنر بزن؛ معمولاً مشکل از فیلد غیرمعمول در لینک است. |
| تست تاخیر «بدون پاسخ» | سرور مقصد در دسترس نیست یا کانفیگ کار نمی‌کند؛ اتصال را امتحان کن. |
| لاگ‌ها | `%LOCALAPPDATA%\PattChrome\host.log` و `%LOCALAPPDATA%\PattChrome\xray-error.log` |
| حذف کامل هسته | `uninstall.bat` را از پوشهٔ `dist` اجرا کن (رجیستری و `%LOCALAPPDATA%\PattChrome` را پاک می‌کند). |

اگر پورت 10809 توسط برنامهٔ دیگری اشغال باشد، مشکلی نیست؛ هسته پورت آزاد دیگری انتخاب می‌کند.

---

## ساخت از سورس

پیش‌نیازها: Python 3 + Pillow (`pip install pillow`)، .NET Framework 4.x (کامپایلر `csc.exe` در ویندوز)، OpenSSL (فقط یک‌بار برای ساخت کلید افزونه)، و `xray.exe` (به‌صورت پیش‌فرض از `Desktop\PattN-windows-64\bin\xray\xray.exe` برداشته می‌شود؛ در نبود آن از آخرین نسخهٔ رسمی Xray-core دانلود می‌شود).

```bash
cd patt-browser
python tools/build.py
```

خروجی‌ها:

```
dist/
  chrome/          ← Load unpacked در Chrome/Chromium/Edge
  firefox/         ← Load Temporary Add-on در Firefox
  native/          ← host exe، xray.exe، لایسنس
  install.bat / install.ps1
  uninstall.bat / uninstall.ps1
```

تست‌ها:

```bash
# تست خود هسته و تونل واقعی (Shadowsocks محلی)
python tests/e2e_host.py

# تست کامل افزونه در Chrome واقعی (headless) + اسکرین‌شات‌ها
pip install websocket-client
python tests/chrome_e2e.py
```

`tests/test.html` هم ماتریس پارسر/ساخت کانفیگ را در مرورگر اجرا می‌کند (خروجی JSON برای `xray run -test`).

ساختار پروژه:

```
patt-browser/
  extension/        کد مشترک افزونه (popup، background، lib، فونت، آیکون)
  manifests/        قالب manifest کروم و فایرفاکس
  native/           سورس host.cs و قالب اسکریپت‌های نصب
  tools/            build.py و make_icons.py
  tests/            تست‌های پارسر، هسته و Chrome E2E
```

---

## حریم خصوصی و لایسنس

- هیچ داده‌ای به بیرون ارسال نمی‌شود؛ کانفیگ‌ها و تنظیمات فقط در حافظهٔ محلی مرورگر و لاگ‌ها در `%LOCALAPPDATA%\PattChrome` می‌مانند.
- `xray.exe` از هستهٔ Xray-core (طبق لایسنس موجود در `xray-LICENSE.txt`) و `Vazirmatn` (SIL OFL 1.1، در `extension/fonts/OFL.txt`) استفاده می‌کند.
- این پروژه برای استفادهٔ شخصی و سازگاری با کانفیگ‌های PattN/PattNG ساخته شده است.
