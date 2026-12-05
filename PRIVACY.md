# Privacy Policy — YouTube Farsi (یوتیوب فارسی)

Last updated: 2026-12-05 · Version 1.4.6

<div dir="rtl">

## خلاصه

این افزونه هیچ داده‌ای را جمع‌آوری، ذخیره یا به سرور خودش نمی‌فرستد. توسعه‌دهنده هیچ Analytics، تلمتری یا ردیاب ندارد و هیچ داده‌ای را نمی‌فروشد. همهٔ ارتباط‌ها فقط به سرورهای Google/YouTube می‌روند و فقط وقتی تو یکی از قابلیت‌های ترجمه یا دوبله را روشن کرده باشی.

## چه چیزی در مرورگر خودت ذخیره می‌شود

| داده | کجا | چرا |
|---|---|---|
| تنظیمات افزونه (اسکیپ تبلیغ، اندازه زیرنویس، موتور و مدل ترجمه) | `chrome.storage.sync` | یادآوری تنظیمات |
| کلید Gemini API | `chrome.storage.local` | استفاده در درخواست‌های خودت به Google |

کلید API فقط در پروفایل مرورگر خودت می‌ماند؛ نه در کد افزونه است، نه برای توسعه‌دهنده فرستاده می‌شود.

## چه چیزی از مرورگر بیرون می‌رود

| داده | مقصد | چه زمانی |
|---|---|---|
| متن زیرنویس ویدیو (چند خط) | `translate.googleapis.com` یا `generativelanguage.googleapis.com` | فقط اگر موتور ترجمه را روی Google Translate یا Gemini گذاشته باشی |
| صدای تب | `generativelanguage.googleapis.com` (Gemini Live) | فقط اگر دوبلهٔ زنده را روشن کرده باشی |
| فایل زیرنویس ویدیو (`timedtext`) | `youtube.com` / `googlevideo.com` | برای نمایش زیرنویس فارسی |

این درخواست‌ها با کلید و حساب خودت به Google می‌روند و تابع سیاست حریم خصوصی Google هستند. افزونه هیچ‌کدام را ذخیره یا آرشیو نمی‌کند.

## مجوزهای مرورگر

- `storage` — ذخیرهٔ تنظیمات و کلید API
- `tabs` — پیدا کردن تب یوتیوب برای شروع دوبله
- `tabCapture` / `offscreen` — گرفتن صدای تب و پخش ترجمه (فقط دوبلهٔ زنده؛ روی فایرفاکس استفاده نمی‌شود)

## کودکان و داده‌های حساس

افزونه برای استفادهٔ شخصی ساخته شده، داده‌های شخصی، مالی یا سلامت جمع نمی‌کند و مخاطبش عموم کاربران یوتیوب است.

## حذف داده

حذف افزونه (یا پاک‌کردن داده‌های آن در `chrome://extensions`) همهٔ تنظیمات و کلید ذخیره‌شده را پاک می‌کند.

## تماس

مسائل و پرسش‌ها: [issues در مخزن](https://github.com/khode-mwri/yt_ad-skip/issues)

</div>

---

## English

**Summary.** The extension collects nothing and has no server, analytics, telemetry or tracking of any kind. It does not sell or share data with third parties.

**Stored locally (in your browser):** extension settings in `chrome.storage.sync`; your Gemini API key in `chrome.storage.local`. The key never leaves your browser profile and is never sent to the developer.

**Sent off-device, only when you enable the matching feature:**

- video subtitle text → `translate.googleapis.com` or `generativelanguage.googleapis.com` (only if you pick Google Translate or Gemini as the caption engine);
- tab audio → `generativelanguage.googleapis.com` (only if you enable Gemini Live Translate dubbing);
- the video's caption track download → `youtube.com` / `googlevideo.com` (to render Persian subtitles).

Those requests go to Google with your own credentials and are governed by Google's privacy policy. Nothing is retained or archived by the extension.

**Permissions:** `storage` (settings + API key), `tabs` (find the YouTube tab for dubbing), `tabCapture` + `offscreen` (capture tab audio and play the translated speech — dubbing only; unused on Firefox).

**Deleting data:** removing the extension, or clearing its data from `chrome://extensions`, deletes every stored setting and the key.

**Contact:** [open an issue](https://github.com/khode-mwri/yt_ad-skip/issues)
