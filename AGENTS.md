# AGENTS.md

## Local & Git Hygiene
- Keep root `AGENTS.md` and everything under `docs/` local; never stage, commit, or publish them.
- Preserve upstream Feishin attribution (`LICENSE`, `NOTICE` if present).
- Commit messages must follow Conventional Commits (`commitlint.config.mjs`): `type(scope): description` or `type: description`; mark breaking changes with `!` or a `BREAKING CHANGE:` footer.

## Session Context & Token Discipline
- **Read docs on demand**: Read `docs/Agent-Handoff.md` first only when resuming ongoing work or when task scope is ambiguous. Open `docs/Feishin-Optimization-Plan.md` only for the specific section relevant to the current task.
- **Exclude token traps from search/reads**: Never read lockfiles (`pnpm-lock.yaml`, `Cargo.lock`) or binary/static dirs (`assets/`, `media/`, `resources/`). Exclude `src/i18n/locales/` from broad `rg` searches; inspect only `src/i18n/locales/en.json` and `src/i18n/locales/zh-Hans.json` when adding or editing UI copy.
- **Targeted reads on large files**: Use `rg -n` and read narrow line ranges instead of whole-file reads on inherited monoliths (`src/main/index.ts`, `src/main/menu.ts`, `src/main/features/core/{dlna,remote,player}/index.ts`, `src/renderer/api/{controller,subsonic/subsonic-controller,jellyfin/jellyfin-controller,navidrome/navidrome-controller}.ts`, `src/renderer/components/item-card/item-card.tsx`, `src/remote/store/index.ts`).

## Repository Map
- `crates/audio-engine/`: Native playback & DSP (`engine/`, `worker/`, `decoder.rs`, `media/` incl. `range_media/`, `pcm_buffer.rs` lock-free SPSC ring, `output.rs`, `effects.rs`, `gain.rs`, `replay_gain.rs`, `resample.rs`, `tempo.rs`, `visualizer.rs` SPSC tap, `waveform.rs`, `platform/{macos/{hal,exclusive},other,windows/{cpal_shared,format,pcm,render_schedule}}`).
- `crates/desktop-core/`: Native sidecar daemon (`main.rs`, `frame.rs`, `events.rs`, `protocol.rs`, `protocol_helpers.rs`, `storage.rs`, `furigana.rs`, `power_activity.rs`, `media_session/`).
- `crates/local-store/`: SQLite schema & persistence (`migrations.rs`, `model.rs`, `lyrics_bindings.rs`, `lyrics_cache.rs`).
- `src/main/`: Electron main process. Core owned modules live under `src/main/features/core/`:
  - `backend/`: Framed IPC client/lifecycle for `desktop-core` (`client.ts`, `frame.ts`, `index.ts`, `windows-media-identity.ts`, `trusted-sender.ts`) + `*.integration.ts`.
  - `lyrics/`: Orchestration, cache, furigana, and providers (`netease`, `qq`, `kugou`, `genius`, `lrclib`, `simpmusic`, `krc-decode`, `qrc-decrypt`).
  - `storage/`: `local-store.ts` bridge to `desktop-core`.
  - Cover art cache: `cover-art-cache.ts` (main-process memory/disk LRU cache), `image-cache-headers.ts`.
  - Other core features: `player/`, `dlna/`, `remote/`, `tag-editor/`, `settings/`, `custom-themes/`, `discord-rpc/`, `visualizer/`, `autodiscover/`.
  - OS adapters: `src/main/features/{darwin,linux,win32}/`.
- `src/preload/`: Context-isolated IPC bridges (`ipc.ts`, `host-bridge.ts`, `mpv-player.ts`, `dlna-player.ts`, `lyrics.ts`, `remote.ts`, `local-settings.ts`, `mpris.ts`, `visualizer.ts`).
- `src/shared/`: Shared types, API normalizers, cover cache URL/registry (`components/image/image-cache-registry.ts`, `utils/cover-cache-url.ts`), and backend constants.
- `src/renderer/`: React desktop UI (`app.tsx`, `api/` for Subsonic/Navidrome/Jellyfin, `components/`, `features/`, `store/`).
- `src/remote/`: Standalone mobile/web remote UI (`remote.vite.config.ts`, `components/`, `hooks/`, `pages/`, `store/`).
- `scripts/` & `installer/`: Packaging (`package-backend.mjs`, `package-windows.mjs`, `electron-builder*.yml`, `hibiki.iss`) and agent runners (`test-agent.mjs`, `build-agent.mjs`).

## Cross-Layer Contracts (Update Both Sides Together)
- **Native IPC**: `crates/desktop-core/src/{frame,events,protocol}.rs` <-> `src/main/features/core/backend/{frame,client,index}.ts` <-> `src/preload/*` <-> `src/renderer/*`.
- **Local Store**: `crates/local-store/src/*` <-> `crates/desktop-core/src/storage.rs` <-> `src/main/features/core/storage/local-store.ts`.
- **Platform Guards**: Changes in platform-specific modules (`crates/audio-engine/src/platform/{windows,macos}/*`, `crates/desktop-core/src/{media_session,power_activity,furigana}*`) must preserve cross-platform `#[cfg]` stubs (`other.rs`, `media_session.rs`, non-macOS `power_activity` / `furigana`).
- **Real-Time Audio Callbacks**: CoreAudio (`platform/macos.rs`) and WASAPI (`platform/windows/pcm.rs`) render callbacks must remain strictly lock-free, allocation-free, and free of I/O or ObjC/COM calls; keep PCM (`pcm_buffer.rs`), visualizer (`visualizer.rs`), and callback diagnostics (`Clock` atomics) lock-free.
- **i18n**: When adding UI keys, update `src/i18n/locales/en.json` and `src/i18n/locales/zh-Hans.json` only unless explicitly asked to touch other locales.

## Execution & Engineering Discipline
- **End-to-End Autonomy**: Execute `inspect -> design -> implement -> verify -> fix` in one continuous pass. Never ask for intermediate confirmation ("Should I proceed?"). Pause only for irreversible destructive operations (e.g., deleting untracked user data, force-pushing) or missing external credentials.
- **Decisive & Concise**: Pick the most idiomatic solution for the current stack, state key assumptions in one sentence, and implement directly without fluff or hedging.
- **Library-First**: Check `Cargo.toml` and `package.json` before writing utilities or infrastructure. Reuse workspace dependencies and battle-tested crates/packages over hand-rolling DSP, parsers, crypto, retries, or lock-free primitives.
- **Layer Isolation & Fail-Fast**: Keep UI, stores, domain logic, and OS/IO adapters separated behind narrow typed interfaces (Rust traits / TypeScript interfaces). Never leak raw SQL schemas, third-party API payloads, or ring-buffer internals across boundaries. Propagate typed errors explicitly; avoid broad `try/catch` swallowing or silent `.unwrap_or_default()` masking real faults.
- **Scoped Anti-Bloat**:
  - For new or owned modules (`crates/*`, `src/main/features/core/{backend,lyrics,storage}/*`, new feature modules): keep functions < 50 lines and files < 350 lines; refactor abstractions cleanly instead of stacking flags or `if/else` patches.
  - For upstream-inherited monoliths: do not refactor unrelated code to satisfy file-size budgets; extract new logic into cohesive sibling modules and keep diff surface minimal.
  - Zero `// TODO` placeholders, truncated snippets, dead code, or unused imports.

## Mandatory Layered Verification
Run the narrowest check first, then all checks for touched layers before concluding. Always invoke pnpm via `corepack pnpm` (not bare `pnpm`). Prefer the errors-only `test:agent*` (`scripts/test-agent.mjs`) and `build:agent*` (`scripts/build-agent.mjs`) scripts (both silent on pass) over raw `vitest`/`cargo test`/`electron-vite build`/`vite build` to avoid output noise. Fix every failure autonomously until green.
- **Rust changes**:
  - Narrow: `corepack pnpm run test:agent:rust -- -p <music-audio-engine|music-desktop-core|music-local-store> <test_filter>`
  - Layer gate: `cargo fmt --check`, `cargo check --workspace --all-targets --locked`, `cargo clippy --workspace --all-targets --locked -- -D warnings`, `corepack pnpm run test:agent:rust`, and `corepack pnpm run build:agent:backend` (when `desktop-core` is touched)
- **TypeScript / Electron / Renderer / Remote changes**:
  - Narrow: `corepack pnpm run test:agent -- <path/to/file.test.ts(x)>`
  - Backend integration (only when `desktop-core`, IPC protocol, storage bridge, or `audio-engine` behavior is touched): rebuild `cargo build -p music-desktop-core --locked` first (integration tests spawn `target/debug/music-desktop-core`), run `corepack pnpm run test:agent:backend` (headless) first, and run `corepack pnpm run test:backend` only when audio device output behavior is modified (claims the default audio output device).
  - Build verification: `corepack pnpm run build:agent:electron` (Electron main/preload/renderer), `corepack pnpm run build:agent:remote` (remote UI), `corepack pnpm run build:agent:web` (web UI), or `corepack pnpm run build:agent` (electron + remote).
  - Layer gate: `corepack pnpm run lint` (runs `typecheck`, `lint-code`, and `lint-styles` with zero warnings) and `corepack pnpm run test:agent` (or `corepack pnpm run test:agent:all` for unit + Rust + headless backend together)
- **Regression tests required**: Every new feature or bug fix must ship with automated tests exercising the real logic (Rust unit test, Vitest/renderer hook/component test, or backend integration test). Manual test checklists supplement but never replace them.

## Code Navigation & Tool Selection
- **Prefer Semantic Tools for Symbols**: When tracing definitions, references, call graphs, or type diagnostics across workspace source files (`src/`, `crates/`), prefer `lsp` or `codegraph` tools (when available) to pinpoint exact locations before reading files.
- **Use Text Search for Literals & Dependencies**: Use `grep_search` (`rg`) and targeted line-range reads for literal strings, CSS classes, log messages, excluded `node_modules/` internals, or whenever semantic MCP tools are unavailable or return incomplete results.
