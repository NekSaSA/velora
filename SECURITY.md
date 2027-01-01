# Security & Privacy

Velora is designed to run entirely locally on your Windows machine with zero backend servers and zero telemetry.

## Local-Only Data Handling
- **Browser Sessions & Cookies**: Stored exclusively inside your local Microsoft Edge WebView2 profile at `%LOCALAPPDATA%\Velora\WebView2Data`. Velora never transmits credentials or cookies anywhere outside the official services you choose to sign into (`music.apple.com`, `music.youtube.com`, `www.youtube.com`, `open.spotify.com`, `www.deezer.com`).
- **Settings, Bookmarks, History & Stats**: Stored as plain JSON files under `%APPDATA%\Velora`.
- **Optional External Requests**:
  - Lyrics lookup via `lrclib.net` (track title, artist, duration only).
  - Optional SponsorBlock skip segments via `sponsor.ajay.app` (YouTube video ID only).
  - Optional subtitle, lyrics, description, and comment translation via `translate.googleapis.com`.
  - Optional global internet radio directory lookup via `de1.api.radio-browser.info`.
  - Optional local speech-to-text subtitles download `Xenova/whisper-tiny` from `cdn.jsdelivr.net` once into your local WebView2 cache when you enable AI subtitles.
  - Optional update check against GitHub Releases API (`api.github.com/repos/NekSaSA/velora/releases/latest`).
  - Self-hosted Navidrome / Subsonic requests go solely to the server URL you configure.
- **No Telemetry**: Velora contains zero analytics, crash reporting, tracking beacons, or remote configuration endpoints.

## Reporting a Vulnerability
Please report security issues privately through GitHub Security Advisories on this repository rather than opening a public issue. Include reproduction steps, your Velora version, and Windows version.
