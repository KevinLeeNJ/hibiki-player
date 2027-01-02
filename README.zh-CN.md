<div align="center">
  <img src="assets/icons/512x512.png" alt="Hibiki 图标" width="128" height="128" />
  <h1>Hibiki</h1>
  <p>面向自托管音乐服务器与本地曲库的现代化原生桌面音乐播放器。</p>
  <p>
    <a href="README.md">English</a> · <strong>简体中文</strong>
  </p>
  <p>
    <a href="https://github.com/KevinLeeNJ/hibiki-player/releases"><img src="https://img.shields.io/github/v/release/KevinLeeNJ/hibiki-player?include_prereleases&style=flat-square" alt="最新版本" /></a>
    <a href="https://github.com/KevinLeeNJ/hibiki-player/releases"><img src="https://img.shields.io/github/downloads/KevinLeeNJ/hibiki-player/total?style=flat-square" alt="总下载量" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue.svg?style=flat-square" alt="开源协议: GPL-3.0" /></a>
    <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey?style=flat-square" alt="支持平台: macOS, Windows, Linux" />
  </p>
</div>

Hibiki 是一款基于 **Tauri v2** 与 **Rust** 构建的轻量级原生桌面音乐播放器，基于 [Feishin](https://github.com/jeffvli/feishin) 二次开发。项目结合了原生 Rust 音频引擎、本地 SQLite 缓存体系、Liquid Glass 现代界面、Apple Music 风格逐字歌词以及本地与在线一体化检索体验。

## 支持的音乐源

| 音乐源 | 支持程度 | 说明 |
| :--- | :--- | :--- |
| **Navidrome** | 完整支持 | 智能播放列表、播放记录同步（Scrobble）、OpenSubsonic 扩展 |
| **Subsonic / OpenSubsonic** | 完整支持 | 兼容 Gonic、LMS、Airsonic-Advanced 等服务器 |
| **Jellyfin** | 完整支持 | 支持账号密码登录与 Quick Connect 快捷登录 |
| **本地音乐库（Local）** | 完整支持 | 原生本地文件夹扫描、文件变更监听、内嵌标签与封面解析，无需搭建服务器 |
| **在线流媒体搜索** | 可选开启 | 支持网易云音乐、QQ 音乐、酷狗音乐和 B 站。能否播放取决于曲目可用性与账号权益。 |

## 核心特性

- **原生 Rust 音频引擎与智能过渡**：内置低开销原生播放引擎，支持 **macOS CoreAudio** 与 **Windows WASAPI** 独占输出、实时 EBU R128 响度归一化、尾奏静音学习过渡、完整波形进度条与 **DLNA 投屏**
- **Liquid Glass 界面与自适应配色**：基于专辑封面提取 Material You 主题强调色与动态流光背景，内置中国 / 国际地区预设
- **逐字歌词与 B 站音频对齐**：基于 `@applemusic-like-lyrics/core` 渲染 Apple Music 风格逐字同步歌词，支持多源匹配与自动升级至逐字歌词（QQ 音乐、网易云、酷狗、LrcLib、SimpMusic、Genius）、日语振假名 / 罗马音、B 站音频起音及漂移校准与 CC / AI 字幕兜底
- **本地混合推荐与智能流派（`genre-v2`）**：端侧融合 CLAP 音频内容向量与 Item2Vec 播放行为向量，配合 MMR 多样性重排与久未听重温；同时支持零样本两层标准化流派识别与后台曲库增量回填
- **统一搜索**：同时搜索当前本地或服务器曲库和已启用的在线平台，支持用原名或译名查找歌曲。
- **封面联动全屏频谱（Visualizer）**：内置双声道柔雾包络、精细线条包络、宽距 LED 律动柱、封面律动柱、环形频谱等预设，自动联动封面主色

## 界面预览

### 主页

![主页](media/preview_home.png)

### 专辑详情

![专辑详情](media/preview_album.png)

### 全屏播放器与逐字歌词

![全屏播放器与逐字歌词](media/preview_full_screen_player.png)

### 全屏音频频谱（Visualizer）

![全屏音频频谱](media/preview_visualizer.png)

### 全局与在线流媒体搜索

![全局搜索](media/preview_search.png)

### 设置与外观配置

![设置与外观](media/preview_settings.png)

## 快速开始

前往 [GitHub Releases](https://github.com/KevinLeeNJ/hibiki-player/releases) 下载对应系统的桌面客户端安装包。

首次启动时，开箱引导会帮助你快速选择界面语言与地区预设，随后即可直接添加 **本地音乐文件夹**，或连接 **Navidrome**、**Subsonic / OpenSubsonic**、**Jellyfin** 服务器开始聆听。

### macOS 说明

Hibiki 使用临时签名（Ad-hoc），尚未经过 Apple 公证。

1. 从 [发布页](https://github.com/KevinLeeNJ/hibiki-player/releases) 下载适合你 Mac 的 DMG，将 `Hibiki.app` 拖入「应用程序」，然后尝试打开一次。
2. 如果 macOS 提示无法验证开发者或无法检查恶意软件，请先确认下载来源可信。进入「系统设置 → 隐私与安全性」，找到 Hibiki，点击「仍要打开」并确认。macOS 11–12 的入口为「系统偏好设置 → 安全性与隐私 → 通用」。

如果提示「应用已损坏」，请停止安装，核对 DMG 的 SHA-256 值与同一版本的 `SHA256SUMS.txt` 是否一致。如不一致，请重新下载。若仍有提示，请反馈 Hibiki 和 macOS 版本。详见 [Apple 官方说明](https://support.apple.com/zh-cn/102445)。

- **全局媒体快捷键**：如需使用全局快捷键，请在 **系统设置 → 隐私与安全性 → 辅助功能** 中勾选 Hibiki，随后重启应用生效。

### Windows 说明

- 提供 `x64` 与 `arm64` 架构安装程序（`*-setup.exe`）。
- 可随时在 **设置 → 播放与音频** 或底部播放栏快捷设置中切换 WASAPI 独占模式。

### Linux 说明

- [GitHub Releases](https://github.com/KevinLeeNJ/hibiki-player/releases) 提供 `x64` 架构的 `.AppImage` 与 `.deb` 安装包，原生集成 MPRIS 系统媒体控制。

## 路线图（Roadmap）

- [x] **智能流派识别与归类（`genre-v2`）**：基于 CLAP 的零样本流派识别、两层标准化流派词表与后台曲库增量回填
- [x] **本地智能推荐引擎与自动 DJ v2**：融合 CLAP 音频内容向量与 Item2Vec 播放行为向量，支持 MMR 多样性打散与久未听重温推荐
- [x] **B 站歌词音频对齐与字幕兜底**：音频起音偏移 / 漂移自动校准，以及人工 CC / AI 字幕兜底

### 0.2.0 开发目标

- [ ] **多音源选择**：在搜索结果中聚合同一录音的不同音源，支持手动切换并记住偏好
- [ ] **个性化聆听**：展示推荐理由，支持主动反馈、每日精选、久未重温和三种自动 DJ 模式
- [ ] **队列与听歌记录**：支持撤销队列操作，查看保存在本机的听歌统计
- [ ] **播放可靠性**：限制播放期间的后台负载，验证 macOS、Windows 和 Linux 的设备切换与版本升级

### 后续方向

- [ ] **无元数据 / 无字幕视频认歌增强**：针对缺乏 `bgm_info` 与字幕的 B 站搬运或二创视频，探索声学指纹或本地轻量 ASR 兜底
- [ ] **自定义主题与扩展生态**：提供更丰富的主题预设与个性化定制能力
- [ ] **Linux 桌面端体验完善**：持续优化打包分发、音频输出与桌面环境集成

欢迎在 [GitHub Issues](https://github.com/KevinLeeNJ/hibiki-player/issues) 提交功能建议或问题反馈。

## 开发与构建

### 环境要求

- **Node.js**（推荐 v22+，启用 Corepack 以使用 `pnpm`）
- **Rust** 工具链（`rustup` / `cargo`）
- **Linux 构建额外依赖**：`libasound2-dev`、`libwebkit2gtk-4.1-dev`、`libayatana-appindicator3-dev`、`librsvg2-dev`、`patchelf`、`pkg-config`

### 常用命令

```bash
# 安装依赖
corepack pnpm install

# 启动桌面端开发模式（Vite + Tauri）
corepack pnpm run dev

# 构建前端产物或发布版桌面程序
corepack pnpm run build
corepack pnpm run build:tauri

# 打包 macOS / Windows 安装包
corepack pnpm run package:mac
corepack pnpm run package:mac-x64
corepack pnpm run package:win
corepack pnpm run package:win-arm64

# 协议变更后重新生成前后端 RPC 绑定
corepack pnpm run rpc:generate

# 类型检查、代码规范检查与单元测试
corepack pnpm run lint
corepack pnpm run test
```

## 致谢

- 基于 [jeffvli](https://github.com/jeffvli) 与社区贡献者开发的 [Feishin](https://github.com/jeffvli/feishin) 项目进行二次开发。
- 逐字歌词渲染由 [Apple Music-like Lyrics (AMLL)](https://github.com/Steve-xmh/applemusic-like-lyrics) 提供核心支持。
- 桌面端跨平台框架基于 [Tauri](https://tauri.app/)。

## 开源协议

[GNU General Public License v3.0](LICENSE)
