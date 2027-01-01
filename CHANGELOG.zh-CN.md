# 更新日志

[English](CHANGELOG.md) · **简体中文**

本文件记录 **Hibiki** 的所有重要变更。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.1.0] - 2027-01-01

### 新增
- 侧栏搜索框按曲库显示最近 5 条搜索，支持逐条删除和清空，隐私模式下隐藏且不记录
- 新增智能切歌、自动响度均衡与波形进度条
- 启用网格多选后，将鼠标移到封面上即可勾选多个项目
- 完整实现 Linux MPRIS D-Bus 接口（`org.mpris.MediaPlayer2` 与 `org.mpris.MediaPlayer2.Player`），支持元数据同步与系统媒体键控制
- 新增落盘轮转诊断日志（`hibiki.log`），便于问题排查与诊断导出
- 本地曲库扫描新增非 UTF-8 ID3 标签（GB18030 / Shift-JIS / Big5）乱码自动修复

### 变更
- 桌面端迁移到 Tauri v2 和 Rust 原生音频引擎，在 Windows 上使用 WASAPI，在 macOS 上使用 CoreAudio
- 将系统媒体控制移至「播放与音频」，精简与全局媒体快捷键互斥的重复提示
- 移除「估算前增益」设置。开启响度均衡后，缺少标签和可用测量值的曲目以 −9.7 dB 起播，自动估算最多恢复到原始音量
- 全面加固 Tauri 安全与发布配置：禁止 Webview 调用宿主初始化 RPC、Release 默认关闭 `devtools`、收紧 CSP 与 capabilities、移除未启用的自动更新插件、为自定义主题与本地字体协议补齐符号链接及体积校验
- 优化键盘无障碍体验：恢复全局 `:focus-visible` 焦点轮廓、升级 WCAG 2.2 AA 对比度与 24×24px 点击热区、移除高频滚动列表 `backdrop-filter` 提升 WebKit 流畅度

### 修复
- 修复同名专辑混入其他歌手的曲目、切换曲库后沿用旧背景封面，以及本地流派列表误报为空的问题
- 修复 Windows 播放、暂停和切歌时窗口短暂卡住、拖动和声音响应延迟的问题
- 修复切歌后进度条停在 0:00、侧边栏和全屏歌词卡在上一首播放位置的问题
- 修复启动时播放设置先于队列加载，导致已保存的队列显示为空的问题
- 修复用键盘调整压缩器拐点时丢失小数精度的问题
- 暂停与恢复指令在状态变化时即时发送。试听提示在实际播放后显示，预加载不再重复弹出
- 避免安静前奏导致后续强音被过度放大，缩短暂停和恢复播放时的淡化时间，并将响度缓存写入移至后台
- 修复 Navidrome 封面拉取后不及时更新及列表小图/侧边栏大图不一致问题：为歌曲与专辑封面追加 `updatedAt` 缓存版本号，统一侧边栏/底栏/全屏播放器封面解析链路，并修复同曲目封面 URL 更新不刷新问题
- 修复空队列切歌越界、`clearSelected` 与随机播放索引漂移、进度条拖拽回跳竞态、DLNA 切歌竞态与定时器泄漏、Subsonic HTTP 401 鉴权拦截及「管理服务器」按钮不渲染问题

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
