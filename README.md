<div align="center">
  <img src="assets/icons/512x512.png" alt="Hibiki Logo" width="128" height="128" />
  <h1>Hibiki</h1>
  <p>A modern native desktop music player for self-hosted servers and local libraries.</p>
  <p>
    <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
  </p>
  <p>
    <a href="https://github.com/KevinLeeNJ/hibiki-player/releases"><img src="https://img.shields.io/github/v/release/KevinLeeNJ/hibiki-player?include_prereleases&style=flat-square" alt="Latest Release" /></a>
    <a href="https://github.com/KevinLeeNJ/hibiki-player/releases"><img src="https://img.shields.io/github/downloads/KevinLeeNJ/hibiki-player/total?style=flat-square" alt="Total Downloads" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue.svg?style=flat-square" alt="License: GPL-3.0" /></a>
    <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey?style=flat-square" alt="Platforms: macOS, Windows, Linux" />
  </p>
</div>

Hibiki is a fast, lightweight desktop music player built with **Tauri v2** and **Rust**, forked from and inspired by [Feishin](https://github.com/jeffvli/feishin). It pairs a native Rust audio engine and local SQLite cache with a Liquid Glass interface, Apple Music-style word-by-word lyrics, and unified local + online discovery.

## Supported Sources

| Source | Support | Notes |
| :--- | :--- | :--- |
| **Navidrome** | Full | Smart playlists, server scrobbling, OpenSubsonic extensions |
| **Subsonic / OpenSubsonic** | Full | Compatible with Gonic, LMS, Airsonic-Advanced, and more |
| **Jellyfin** | Full | Password & Quick Connect authentication |
| **Local Music Library** | Full | Native folder indexing, file watcher, embedded tags & covers — no server required |
| **Online Search** | Optional | Search NetEase Cloud Music, QQ Music, Kugou, and Bilibili. Playback depends on track availability and account access. |

## Features

- **Native Rust Audio Engine & Smart Transitions**: Low-overhead playback with **macOS CoreAudio** and **Windows WASAPI** exclusive mode, live EBU R128 loudness normalization, learned quiet-outro smart transitions, full-track waveform seekbars, and **DLNA casting**
- **Liquid Glass UI & Cover-Adaptive Color**: Cover-derived Material You accent colors, dynamic fluid ambient backdrops, and tailored China / Global regional presets
- **Word-by-Word Lyrics & Bilibili Alignment**: Apple Music-style synced lyrics powered by `@applemusic-like-lyrics/core`, multi-source automatic word-level upgrade (QQ Music, NetEase, Kugou, LrcLib, SimpMusic, Genius), Japanese furigana/romaji, Bilibili audio-onset & drift alignment, and CC/AI subtitle fallback
- **Local Hybrid Recommendation & Smart Genre (`genre-v2`)**: On-device CLAP audio embeddings + Item2Vec playback behavior vectors with MMR diversity reranking and rediscovery highlights, paired with zero-shot two-tier genre taxonomy classification and background backfill
- **Unified Search**: Search your current local or server library alongside enabled online platforms. Find tracks by their original or translated titles.
- **Cover-Reactive Full-Screen Visualizer**: Real-time spectrum presets (Dual-channel Mist Envelope, Fine Line, Wide LED Bars, Cover Bars, Radial Spectrum) driven by cover artwork colors

## Previews

### Home

![Home](media/preview_home.png)

### Album Detail

![Album Detail](media/preview_album.png)

### Full-Screen Player & Word-by-Word Lyrics

![Full-Screen Player](media/preview_full_screen_player.png)

### Full-Screen Audio Visualizer

![Full-Screen Audio Visualizer](media/preview_visualizer.png)

### Unified Global & Online Search

![Unified Search](media/preview_search.png)

### Settings & Appearance

![Settings](media/preview_settings.png)

## Getting Started

Download the latest desktop build for your platform from [GitHub Releases](https://github.com/KevinLeeNJ/hibiki-player/releases).

On first launch, the onboarding wizard lets you pick your display language and regional preset, then either add a **Local Music Folder** directly or connect to a **Navidrome**, **Subsonic / OpenSubsonic**, or **Jellyfin** server.

### macOS Notes

Hibiki uses an ad-hoc signature and is not notarized by Apple.

1. Download the DMG for your Mac from [Releases](https://github.com/KevinLeeNJ/hibiki-player/releases), then drag `Hibiki.app` into **Applications** and open it once.
2. If macOS cannot verify the developer or check the app for malware, confirm you trust the download. Go to **System Settings → Privacy & Security**, click **Open Anyway** for Hibiki, then confirm. On macOS 11–12, use **System Preferences → Security & Privacy → General**.

If macOS says the app is damaged, stop and compare the DMG’s SHA-256 checksum with `SHA256SUMS.txt` in the same release. Download a fresh copy if they differ. If the warning persists, report the release version and your macOS version. See [Apple’s guidance](https://support.apple.com/en-us/102445).

- **Global Media Keys**: To enable global shortcuts, grant Hibiki permission under **System Settings → Privacy & Security → Accessibility**, then restart the app.

### Windows Notes

- Pre-built installers are provided for both `x64` and `arm64` (`*-setup.exe`).
- Exclusive WASAPI output can be toggled anytime from **Settings → Playback & Audio** or the quick playback settings popover.

### Linux Notes

- Pre-built `.AppImage` and `.deb` packages are available for `x64` on [GitHub Releases](https://github.com/KevinLeeNJ/hibiki-player/releases), with native MPRIS media control integration.

## Roadmap

- [x] **Smart Genre Recognition & Taxonomy (`genre-v2`)**: CLAP zero-shot genre classification, unified two-tier genre taxonomy, and background library backfill
- [x] **Local Recommendation Engine & Auto DJ v2**: Hybrid CLAP audio embeddings + Item2Vec playback behavior vectors with MMR diversity reranking and rediscovery highlights
- [x] **Bilibili Lyric Alignment & Subtitle Fallback**: Audio-onset offset / drift alignment with human CC and AI subtitle fallback

### Goals for 0.2.0

- [ ] **Source selection** — Group matching recordings in search results and let listeners choose and remember a preferred source
- [ ] **Personalized listening** — Explain recommendations, collect feedback, add daily picks and rediscoveries, and offer three Auto DJ modes
- [ ] **Queue and listening history** — Undo queue edits and view listening statistics stored on your device
- [ ] **Playback reliability** — Limit background work during playback and verify device changes and upgrades across macOS, Windows, and Linux

### Longer-term plans

- [ ] **Enhanced Matching for Untitled / No-Subtitle Videos**: Explore acoustic fingerprinting or lightweight local ASR fallback for Bilibili uploads lacking metadata and subtitles
- [ ] **Custom Themes & Ecosystem**: Richer community theme presets and customization options
- [ ] **Linux Desktop Polish**: Continued packaging, audio backend, and desktop integration refinements

Have a feature request or bug report? Feel free to open an issue on [GitHub Issues](https://github.com/KevinLeeNJ/hibiki-player/issues).

## Development

### Prerequisites

- **Node.js** (v22+ recommended, with Corepack enabled for `pnpm`)
- **Rust** toolchain (`rustup` / `cargo`)
- **Linux only**: `libasound2-dev`, `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `patchelf`, `pkg-config`

### Commands

```bash
# Install dependencies
corepack pnpm install

# Start in desktop development mode (Vite + Tauri)
corepack pnpm run dev

# Build frontend bundle or full release desktop binary
corepack pnpm run build
corepack pnpm run build:tauri

# Package installers for macOS and Windows
corepack pnpm run package:mac
corepack pnpm run package:mac-x64
corepack pnpm run package:win
corepack pnpm run package:win-arm64

# Regenerate frontend/backend RPC bindings after protocol changes
corepack pnpm run rpc:generate

# Run typecheck, lint, and tests
corepack pnpm run lint
corepack pnpm run test
```

## Acknowledgments

- Forked from and built upon [Feishin](https://github.com/jeffvli/feishin) by [jeffvli](https://github.com/jeffvli) and its contributors.
- Word-by-word lyrics rendering powered by [Apple Music-like Lyrics (AMLL)](https://github.com/Steve-xmh/applemusic-like-lyrics).
- Desktop shell powered by [Tauri](https://tauri.app/).

## License

[GNU General Public License v3.0](LICENSE)
