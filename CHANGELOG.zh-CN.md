# 更新日志

[English](CHANGELOG.md) · **简体中文**

本文件记录 **Hibiki** 的所有重要变更。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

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

[Unreleased]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0-beta.2...HEAD
[0.1.0-beta.2]: https://github.com/KevinLeeNJ/hibiki-player/compare/v0.1.0-beta.1...v0.1.0-beta.2
[0.1.0-beta.1]: https://github.com/KevinLeeNJ/hibiki-player/releases/tag/v0.1.0-beta.1
