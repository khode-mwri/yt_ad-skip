# Edge Add-ons submission — paste-ready copy

Everything Partner Center asks for, in the order the form asks for it.
Build the upload file first:

```bash
npm run store      # -> dist/yt-farsi-helper-v<version>-store.zip
```

> The package already strips the Firefox-only `browser_specific_settings` key and
> carries `name` / `description` as `__MSG_…__` placeholders, so Partner Center
> detects **both** `fa` and `en` store-listing languages.

---

## 1) Properties

| Field | Value |
|---|---|
| Category | **Productivity** |
| Mature content | No |
| Website (optional) | `https://github.com/khode-mwri/yt_ad-skip` |
| Support contact (optional) | `https://github.com/khode-mwri/yt_ad-skip/issues` |

## 2) Privacy — Single purpose

> Persian:
> یک هدف واحد: کمک به تماشای یوتیوب به فارسی. افزونه دکمهٔ Skip تبلیغ را می‌زند، تبلیغ غیرقابل‌اسکیپ را بی‌صدا/سریع می‌کند، بنر پریمیوم را می‌بندد و زیرنویس فارسی را روی ویدیو نشان می‌دهد (به‌همراه دوبلهٔ زندهٔ اختیاری).

> English:
> One narrow purpose: make YouTube usable in Persian. The extension clicks the ad Skip button, mutes/speeds up unskippable ads, dismisses YouTube Premium promos, and renders Persian subtitles over the video, with optional live dubbing.

## 3) Privacy — Permission justification

| Permission | Justification |
|---|---|
| `storage` | Saves the user's own preferences (skip/mute/speed, caption engine and model, subtitle size) and, if the user provides one, their Gemini API key. Nothing is sent to the developer. |
| `tabs` | Needed only for optional live dubbing: the extension must identify the YouTube tab whose audio will be captured, and deliver dubbing status to YouTube tabs. No tab history or URLs are stored. |
| `tabCapture` | Optional live dubbing only: captures the audio of the YouTube tab the user is watching so it can be translated, and only after the user ticks "Gemini Live Translate". Never used for any other tab. |
| `offscreen` | Chrome cannot play audio from the service worker; an offscreen document plays the translated speech and hosts the audio-processing graph. No page content is read there. |
| `host_permissions` — `youtube.com`, `m.youtube.com`, `youtu.be` | Inject the ad-skip and subtitle scripts into YouTube pages only. |
| `host_permissions` — `*.googlevideo.com` | Download the video's own caption track (the `timedtext` file) so Persian subtitles can be shown without any translation service. |
| `host_permissions` — `translate.googleapis.com` | Fallback caption translation engine chosen by the user in the popup. |
| `host_permissions` — `generativelanguage.googleapis.com` (https + wss) | Optional Gemini caption translation and Gemini Live Translate dubbing, both using the user's own API key. |

There is **no** `<all_urls>`, no `scripting`/`declarativeNetRequest`, no background network beacon, and no permission that is unused.

## 4) Privacy — Remote code

> **No, I am not using remote code.**
> All JavaScript is bundled in the package. The only network calls fetch JSON/text
> caption data and stream audio to Google's documented APIs; nothing returned is
> evaluated as code.

## 5) Privacy — Data usage

Recommended selection (honest, minimal):

- **What user data do you plan to collect?** → check **Website content** only.
  (The video's subtitle text is forwarded to Google's translation APIs at the
  user's request. The extension itself stores nothing and the developer never
  receives it.)
- Leave unchecked: personal identification, location, financial, health,
  personal communications, user activity, browsing history, web history.
- **Certifications:** check all — data is not sold, not used for unrelated
  purposes, not used to determine creditworthiness, and not transferred to third
  parties except the Google APIs the user explicitly enables.

## 6) Privacy — Privacy policy URL

```
https://github.com/khode-mwri/yt_ad-skip/blob/main/PRIVACY.md
```

## 7) Store listing — Persian (`fa`)

**Extension name** (from manifest, read-only): یوتیوب فارسی — اسکیپ تبلیغ + مترجم

**Description** (min 250 chars):

> یوتیوب فارسی یک افزونهٔ سبک برای تماشای راحت‌تر یوتیوب است و سه کار می‌کند.
> ۱) تبلیغ: دکمهٔ Skip را به‌محض آماده‌شدن می‌زند، و تبلیغ غیرقابل‌اسکیپ را بی‌صدا و تا ۱۶ برابر سریع می‌کند تا زودتر تمام شود. بنر و پاپ‌آپ های YouTube Premium هم بسته می‌شوند و اگر خودت ویدیو را Pause کنی، افزونه هرگز خودش Play نمی‌کند.
> ۲) زیرنویس: اگر ویدیو ترک فارسی داشته باشد، همهٔ خط‌ها از پیش دانلود و هم‌زمان با پخش روی خود ویدیو نشان داده می‌شوند؛ در غیر این صورت Google Translate یا مدل انتخابی Gemini (Hydrogen/Flash/Flash-Lite/Carbon) خط‌به‌خط ترجمه می‌کند.
> ۳) دوبلهٔ زنده (اختیاری، فقط کروم/ادج): با مدل Gemini Live Translate صدای تب به فارسی گفتاری تبدیل می‌شود.
> این افزونه بلاکر تبلیغ نیست؛ تبلیغ همچنان پخش می‌شود و فقط سریع رد می‌شود. کلید Gemini (اختیاری) فقط در مرورگر خودت ذخیره می‌شود و هیچ داده‌ای به توسعه‌دهنده نمی‌رود.

**Search terms:** `youtube ad skip` · `persian subtitles` · `farsi` · `زیرنویس فارسی` · `تبلیغ یوتیوب` · `ترجمه زیرنویس` · `دوبله`

## 8) Store listing — English (`en`)

**Extension name** (from manifest): YouTube Farsi — Ad Skip + Translator

**Description** (min 250 chars):

> YouTube Farsi is a lightweight YouTube helper that does three things.
> 1) Ads: it clicks Skip the moment the button becomes usable, and mutes + speeds up unskippable ads up to 16x so they end sooner. YouTube Premium banners and popups are dismissed, and if you pause the video yourself the extension never force-plays it.
> 2) Subtitles: when a video has a Persian (or any) caption track, every line is prefetched and rendered over the player in sync with playback; otherwise the text is translated line by line with Google Translate or a Gemini model of your choice.
> 3) Live dubbing (optional, Chrome/Edge only): Gemini Live Translate turns the tab audio into spoken Persian.
> This is not an ad blocker - the ad still loads, it is just skipped faster. An optional Gemini API key stays in your own browser and no data is sent to the developer.

**Search terms:** `youtube ad skip` · `persian subtitles` · `farsi` · `live translate` · `dubbing` · `captions`

## 9) Notes for certification

```
No test account, sign-in or API key is required to verify the main features.

Ad skipping
1. Install the extension, then close and reopen any youtube.com tab (content scripts
   do not attach to already-open tabs).
2. Open a video whose pre-roll ad has a Skip button. After the countdown, the button
   is clicked automatically. Unskippable 6s/15s ads are muted and played at 16x.
   If no ad is served in your region, any YouTube video confirms the rest of the
   behaviour; ads are region- and account-dependent.

Subtitles
3. On a video with captions, the extension prefetches the track and shows a Persian
   line over the player while playing. Turning CC on/off in YouTube does not break it.
   Videos without a caption track show the message "CC را روشن کن".

Optional features (not required for review)
4. Popup -> choose caption engine Google Translate / Gemini. Gemini needs a user API
   key (AI Studio) and is off by default.
5. Live dubbing requires a Gemini API key plus the "Gemini Live Translate" checkbox,
   and only runs on Chromium browsers (tabCapture/offscreen).

The extension does not block or strip ads, does not modify YouTube requests, and
performs no network activity on pages other than youtube.com.
```

---

## Checklist before you hit Publish

- [ ] `npm test` passes (15 scenarios)
- [ ] `npm run store` produces the zip from the version you want to submit
- [ ] Logo: `store/logo-300.png` (required) — optional tiles/screenshots also in `store/`
- [ ] Privacy policy URL opens in a logged-out browser
- [ ] Accessibility of the listing page: at least `fa` name + description + logo
