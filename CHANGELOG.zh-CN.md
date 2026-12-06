# 更新日志

[English](CHANGELOG.md) · **简体中文**

本文件记录 **Hibiki** 的所有重要变更。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.1.0-beta.4] - 2026-12-06

### 变更
- 将全屏歌词与动态背景渲染精简收敛至原生 `@applemusic-like-lyrics/core`，并结合约 60Hz 播放时钟、精简预渲染边距、暂停态弹簧收敛及 Windows WAAPI 帧率节流以降低 CPU/GPU 开销
- 优化歌词字体排印，为歌词主行、副行与信息行采用更粗壮的 Apple Music 风格无衬线字重

### 修复
- 修复 Windows 逐字歌词点击跳转时上一句残留高亮进度且目标句高亮偏暗的问题，在 Windows WAAPI 步进器中拆分曲目进度动画与 UI/复位过渡动画，并在 seek 重同步时保留进行中的过渡动画

## [0.1.0-beta.3] - 2026-12-04

### 修复
- 对齐 macOS 播放中（Now Playing）媒体会话实现标准，使控制中心与刘海栏工具（如 Atoll）能够稳定识别播放状态：在 `music-desktop-core` 中初始化 `NSApplication` Accessory 生命周期与自动释放池，补全 `MPNowPlayingInfoCenter` 标准属性及停止态清理，在 macOS/Windows 上禁用冲突的 Chromium `MediaSessionService`，并允许在 macOS 原生本地播放模式下开启“媒体会话”开关
- 延迟至真正开始播放时再启动 macOS CoreAudio 音频输出流，并在暂停或播放结束后自动挂起输出流，避免待机持续唤醒音频设备并消除启动或暂停时刘海栏工具（如 Atoll）误报麦克风图标的问题

## [0.1.0-beta.2] - 2026-12-03

### 修复
- 修复在 Windows 独占模式及 macOS 原生采集下，可视化开启时进入全屏播放器触发 `AudioNode.disconnect` `InvalidAccessError` 崩溃的问题

## [0.1.0-beta.1] - 2026-12-03

### 新增
- 内置原生音频引擎，支持 macOS CoreAudio 与 Windows WASAPI 独占模式输出
- 现代化视觉界面，支持基于专辑封面的动态氛围背景、流畅全屏过渡与全新 Hibiki 图标
- 全屏播放器支持类 Apple Music 逐字同步歌词、多源歌词获取与日语假名注音
- 实时音频可视化与波形进度条
- 系统级媒体控制（macOS 播放中、Windows SMTC、Linux MPRIS）
- 内置局域网移动端 / Web 远程控制

[Unreleased]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0-beta.4...HEAD
[0.1.0-beta.4]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0-beta.3...v0.1.0-beta.4
[0.1.0-beta.3]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0-beta.2...v0.1.0-beta.3
[0.1.0-beta.2]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0-beta.1...v0.1.0-beta.2
[0.1.0-beta.1]: https://github.com/KevinLeeNJ/hibiki-player/releases/tag/v0.1.0-beta.1
