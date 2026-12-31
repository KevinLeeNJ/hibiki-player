# Changelog

**English** · [简体中文](CHANGELOG.zh-CN.md)

All notable changes to **Hibiki** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2027-01-01

### Added
- Added the last five searches per library to sidebar search, with individual removal, clearing and private mode support
- Added smart track transitions, automatic loudness normalization, and a waveform seek bar
- Added checkboxes that appear when you hover over covers with grid multi-select enabled
- Implemented Linux MPRIS D-Bus service (`org.mpris.MediaPlayer2` and `org.mpris.MediaPlayer2.Player`) with metadata sync and media key controls
- Added rotating on-disk diagnostic logging (`hibiki.log`) in the application logs directory
- Added non-UTF-8 ID3 tag mojibake recovery (GB18030, Shift-JIS, Big5) for local library scanning

### Changed
- Moved the desktop player to Tauri v2 and a native Rust audio engine with WASAPI on Windows and CoreAudio on macOS
- Moved system media controls to Playback & Audio and simplified the messages about global media key conflicts
- Removed the initial gain setting. With loudness normalization enabled, tracks without tags or a usable measurement start at −9.7 dB. Automatic estimates can attenuate audio but cannot boost it above unity gain.
- Hardened Tauri security: restricted host-only RPCs from Webview, gated `devtools` behind an optional feature, tightened CSP and capabilities, removed unused `tauri-plugin-updater`, and added symlink/size guards for custom themes and local fonts
- Improved keyboard accessibility, visible `:focus-visible` indicators, WCAG 2.2 AA contrast and 24×24px touch targets, and WebKit scrolling performance

### Fixed
- Fixed incorrect matches between albums with the same title by different artists, stale background covers after switching libraries, and missing local genres
- Fixed brief freezes on Windows when playing, pausing or switching tracks
- Fixed the progress bar staying at zero and sidebar or full-screen lyrics freezing at the previous track's position after a track change
- Fixed an empty queue on startup when playback settings were restored before the saved queue finished loading
- Preserved compressor knee precision when adjusting the value with the keyboard
- Dispatched playback controls immediately on status changes. Preview notices now wait for active playback and no longer stack during prefetch.
- Prevented a quiet intro from amplifying the first loud passage, shortened the playback pause and resume fades, and moved loudness cache writes off the playback control thread
- Fixed Navidrome cover art staleness and thumbnail/large-cover mismatches by adding `updatedAt` cache-busting, unifying `useLibraryCover` across player/sidebar/fullscreen views, and immediately refreshing same-track artwork updates
- Fixed empty-queue navigation bounds, `clearSelected` / shuffle index drift, seek jump-back races, DLNA async race/timer leaks, Subsonic HTTP 401 handling, and the `ActionRequiredRoute` server manager button

## [0.1.0-beta.4] - 2026-12-06

### Changed
- Streamlined full-screen lyrics and dynamic background rendering onto native `@applemusic-like-lyrics/core` with a ~60Hz playback clock, reduced overscan, paused spring settling, and Windows WAAPI frame pacing to reduce CPU/GPU overhead
- Updated lyrics typography to bolder Apple Music-style sans-serif weights across main lines, sub-lines, and credits

### Fixed
- Fixed Windows word-by-word lyrics leaving stale highlight progress on previous lines and dimming the target line when clicking to seek, by separating forward playback animations from UI/settle transitions in the Windows WAAPI stepper and preserving active transitions across seek resyncs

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

[Unreleased]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0-beta.4...HEAD
[0.1.0-beta.4]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0-beta.3...v0.1.0-beta.4
[0.1.0-beta.3]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0-beta.2...v0.1.0-beta.3
[0.1.0-beta.2]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0-beta.1...v0.1.0-beta.2
[0.1.0-beta.1]: https://github.com/KevinLeeNJ/hibiki-player/releases/tag/v0.1.0-beta.1
