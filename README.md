# Velora

A 0.5 MB All-in-One Windows Media Hub built on native Microsoft Edge WebView2 and React 19.

Stream Apple Music, YouTube Music, Spotify, Deezer, self-hosted Navidrome, local FLAC/MP3 libraries, global internet radio, and ad-clutter-free YouTube with dual/AI subtitles, SponsorBlock, podcast DSP, and Picture-in-Picture — without bundling Chromium.

**[Download Velora 3.1.4 for Windows x64](https://github.com/NekSaSA/velora/releases/latest)**

## Highlights

![Velora Home](docs/screenshots/home.png)

### Every source in one calm window
- **Apple Music** with signed WebView2 Widevine DRM, synced TTML lyrics, storefront switching, and full-track playback with Apple ID.
- **YouTube Music** with 10-band equalizer, vocal reduction, music video toggle, and browser-session cookie import.
- **Local Files** scanner for MP3, FLAC, WAV, OGG, and M4A with binary ID3v2 and FLAC Vorbis tag parsing, sorting, filtering, and real dual-deck gapless crossfade.
- **Navidrome / Subsonic** client with RFC 1321 MD5 salted authentication, Random Mix, Albums, Playlists, and search.
- **Spotify & Deezer Web Players** docked inside a lazy signed Edge WebView2 container with automatic modal-safe hiding.
- **Global Internet Radio** powered by the Radio Browser directory alongside Apple Music and mood stations.

### Karaoke & lyrics built for clarity

![Velora Karaoke](docs/screenshots/karaoke.png)

- Word-by-word synced karaoke stage with ambient backdrop or solid minimal styling.
- **Romanization** toggle transliterating Cyrillic, Korean Hangul, Japanese Hiragana, and Katakana inline beneath lyrics.
- Inline translation, lyric timing offset controls, vinyl disc mode, and PNG quote card export.

### YouTube without distractions

![Velora YouTube](docs/screenshots/youtube.png)

- **SponsorBlock** auto-skip with colored scrubber segments and one-click Undo.
- **Dual & Whisper AI subtitles** with automatic fallback for videos lacking captions, custom `.SRT`/`.VTT` import, and **Export .SRT**.
- **Podcast DSP** with Voice Boost and RMS Silence Skipper (`2.2x` fast-forward over dead air).
- **Video Queue** with autoplay next, **timestamped Bookmarks** persisted locally, and one-click **Translate** on descriptions and comments.
- Persistent resume history, audio-only mode, native Picture-in-Picture, and fullscreen HUD.

### Designed to stay fast and quiet

![Velora Light Theme](docs/screenshots/light-theme.png)

- **0.57 MB portable archive** and **0.60 MB silent installer** (`--silent --dir=... --no-shortcuts`).
- Switchable **Studio Top** and **Deck Bottom** layouts across **Dark**, **OLED**, and **Light** surfaces.
- Optional adaptive artwork accent colors, custom wallpaper support, and switchable **Thin / Regular / Bold** icon stroke weights.
- Global **`Ctrl+K` Command Palette**, multilingual **English / Русский / Deutsch** interface, Sleep Timer fade-out, Discord Rich Presence, and **Velora Wrapped** `1080×1350` PNG export.
- Local-only data storage and built-in GitHub Releases update check.

## Velora on iPhone (Free, No PC Required)

Open **[neksasa.github.io/velora](https://neksasa.github.io/velora/)** in Safari to run Velora as a standalone web app with no desktop server required:

1. Tap the **Share** button in Safari.
2. Choose **Add to Home Screen** and confirm to install the full-bleed crimson Velora icon.

Standalone mode includes the Apple iTunes catalog, clickable artist pages, global internet radio, offline audio files stored locally via IndexedDB, optional Navidrome server login, and synced LRCLIB karaoke lyrics with romanization.

## Install & Run

Download either artifact from the [latest release](https://github.com/NekSaSA/velora/releases/latest):

- `Velora-Setup-3.1.4.exe` (0.60 MB) — standalone Windows installer with optional desktop shortcut and silent mode.
- `Velora-3.1.4-Portable.zip` (0.57 MB) — unzip and launch `Velora.exe` anywhere.

Verify downloads against `SHA256SUMS.txt` attached to every release.

**System requirement**: Windows 10 or Windows 11 x64 with Microsoft Edge WebView2 Runtime (preinstalled on modern Windows).

## Build From Source

```powershell
pnpm install --frozen-lockfile
npm run typecheck
npm test
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-webview2.ps1 -OutDir release-v1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-installer.ps1 -OutDir release-v1
```

## Privacy & Security

Velora has no backend server and collects zero telemetry. Sessions live exclusively inside Microsoft Edge WebView2 at `%LOCALAPPDATA%\Velora\WebView2Data`, and local settings, bookmarks, and stats live in `%APPDATA%\Velora`. Read [SECURITY.md](SECURITY.md) for the full list of optional external requests.

## Acknowledgments

Velora supersedes our archived `NekSaSA/sonora` repository to avoid naming overlap with [sonorahq/sonora](https://github.com/sonorahq/sonora). Velora is an independent MIT-licensed WebView2 + React + C# desktop application.

## License

MIT License — see [LICENSE](LICENSE).
