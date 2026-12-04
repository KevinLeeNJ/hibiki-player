# Changelog

**English** · [简体中文](CHANGELOG.zh-CN.md)

All notable changes to **Hibiki** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0-beta.3] - 2026-12-04

### Fixed
- Aligned macOS Now Playing media session with macOS standards so Control Center and notch utilities (such as Atoll) reliably detect playback: initialized `NSApplication` Accessory lifecycle and autorelease pool in `music-desktop-core`, populated standard `MPNowPlayingInfoCenter` properties and stopped-state cleanup, disabled conflicting Chromium `MediaSessionService` on macOS/Windows, and enabled the Media Session toggle for native local playback on macOS
- Deferred starting the macOS CoreAudio output stream until playback begins and suspended it once paused or ended, preventing idle audio device wakeups and eliminating false-positive microphone indicators in notch utilities (such as Atoll) on launch

## [0.1.0-beta.2] - 2026-12-03

### Fixed
- Fixed a crash (`InvalidAccessError` on `AudioNode.disconnect`) when entering the full-screen player while a visualizer is active in Windows exclusive mode or macOS native capture

## [0.1.0-beta.1] - 2026-12-03

### Added
- Built-in native audio engine with macOS CoreAudio and Windows WASAPI exclusive mode support
- Modernized UI with cover-derived ambient backdrops, smooth full-screen transitions, and new Hibiki icon
- Full-screen player with Apple Music-style word-by-word synced lyrics, multi-source lyrics lookup, and Japanese furigana
- Real-time audio visualizer and waveform seekbar
- Native system media controls (macOS Now Playing, Windows SMTC, Linux MPRIS)
- Built-in web/mobile remote control

[Unreleased]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0-beta.3...HEAD
[0.1.0-beta.3]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0-beta.2...v0.1.0-beta.3
[0.1.0-beta.2]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0-beta.1...v0.1.0-beta.2
[0.1.0-beta.1]: https://github.com/KevinLeeNJ/hibiki-player/releases/tag/v0.1.0-beta.1
