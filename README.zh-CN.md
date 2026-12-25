<div align="center">
  <img src="assets/icons/512x512.png" alt="Hibiki 图标" width="128" height="128" />
  <h1>Hibiki</h1>
  <p>现代化的自托管音乐播放器。</p>
  <p>
    <a href="README.md">English</a> · <strong>简体中文</strong>
  </p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue.svg" alt="License: GPL-3.0" /></a>
  </p>
</div>

Hibiki 是一款面向 **Navidrome**、**Subsonic / OpenSubsonic** 与 **Jellyfin** 服务器的桌面音乐播放器，基于 [Feishin](https://github.com/jeffvli/feishin) 二次开发。

## 核心特性

- 内置原生音频引擎，支持 macOS 与 Windows 独占模式输出（同时支持 MPV、Web Audio 与 DLNA 投屏）
- 现代化的视觉界面，支持基于专辑封面的动态氛围背景与自定义主题
- 全屏播放器支持逐字同步歌词、多源歌词获取与日语假名注音
- 支持 ReplayGain、音效调节、实时音频可视化与波形进度条
- 支持播放记录同步（Scrobble）至音乐服务器与 Discord 状态显示
- 支持智能播放列表编辑（Navidrome）、自动 DJ、队列管理与内置标签编辑器
- 支持系统级媒体控制（macOS 播放中、Windows SMTC、Linux MPRIS）与全局快捷键
- 内置局域网移动端 / Web 远程控制

## 界面预览

### 主页

![主页](media/preview_home.png)

### 专辑详情

![专辑详情](media/preview_album.png)

### 全屏播放器

![全屏播放器](media/preview_full_screen_player.png)

## 快速开始

使用 Hibiki 前需要准备一个正在运行的 **Navidrome**、**Subsonic / OpenSubsonic** 或 **Jellyfin** 音乐服务器。启动应用后输入服务器地址与账号信息即可开始播放。

## 开发与构建

### 环境要求

- Node.js（启用 Corepack 以使用 `pnpm`）
- Rust 工具链（`cargo`）

### 常用命令

```bash
# 安装依赖
corepack pnpm install

# 启动开发模式
corepack pnpm run dev

# 分别构建桌面前端、Web 版和桌面应用
corepack pnpm run build
corepack pnpm run build:web
corepack pnpm run build:tauri

# 打包 macOS 和 Windows 安装包
corepack pnpm run package:mac
corepack pnpm run package:mac-x64
corepack pnpm run package:win
corepack pnpm run package:win-arm64
```

## 致谢

Hibiki 基于 [jeffvli](https://github.com/jeffvli) 与社区贡献者开发的 [Feishin](https://github.com/jeffvli/feishin) 项目进行二次开发。

## 开源协议

[GNU General Public License v3.0](LICENSE)
