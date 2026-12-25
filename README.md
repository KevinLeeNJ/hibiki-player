<div align="center">
  <img src="assets/icons/512x512.png" alt="Hibiki Logo" width="128" height="128" />
  <h1>Hibiki</h1>
  <p>A modern self-hosted music player.</p>
  <p>
    <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
  </p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue.svg" alt="License: GPL-3.0" /></a>
  </p>
</div>

Hibiki is a desktop music player for **Navidrome**, **Subsonic / OpenSubsonic**, and **Jellyfin** servers, forked from [Feishin](https://github.com/jeffvli/feishin).

## Features

- Built-in native audio engine with exclusive mode support on macOS and Windows (plus MPV, Web Audio, and DLNA casting)
- Modern, refined UI with cover-derived ambient backdrops and custom themes
- Full-screen player with word-by-word synced lyrics, multi-source lyrics lookup, and Japanese furigana
- ReplayGain, audio effects, real-time audio visualizer, and waveform seekbar
- Playback scrobbling to your music server and Discord Rich Presence
- Smart playlist editor (Navidrome), Auto DJ, queue management, and built-in tag editor
- Native system media controls (macOS Now Playing, Windows SMTC, Linux MPRIS) and global shortcuts
- Built-in web/mobile remote control

## Previews

### Home

![Home](media/preview_home.png)

### Album Detail

![Album Detail](media/preview_album.png)

### Full-Screen Player

![Full-Screen Player](media/preview_full_screen_player.png)

## Getting Started

Hibiki requires a running **Navidrome**, **Subsonic / OpenSubsonic**, or **Jellyfin** music server. Launch the app and enter your server URL and credentials to start streaming your library.

## Development

### Prerequisites

- Node.js (with Corepack enabled for `pnpm`)
- Rust toolchain (`cargo`)

### Commands

```bash
# Install dependencies
corepack pnpm install

# Start in development mode
corepack pnpm run dev

# Build the desktop frontend, web app, or native desktop app
corepack pnpm run build
corepack pnpm run build:web
corepack pnpm run build:tauri

# Package installers for macOS and Windows
corepack pnpm run package:mac
corepack pnpm run package:mac-x64
corepack pnpm run package:win
corepack pnpm run package:win-arm64
```

## Acknowledgments

Hibiki is forked from and built upon [Feishin](https://github.com/jeffvli/feishin) by [jeffvli](https://github.com/jeffvli) and its contributors.

## License

[GNU General Public License v3.0](LICENSE)
