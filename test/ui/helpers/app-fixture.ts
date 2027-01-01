import type { Page } from '@playwright/test';

import fs from 'node:fs';
import path from 'node:path';

export interface ErrorCollector {
    consoleErrors: string[];
    failedRequests: string[];
    pageErrors: string[];
}

export interface RuntimeConfig {
    appUrl: string;
    mockUrl: string;
}

const APP_VERSION = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'))
    .version as string;

export async function closeFullscreenPlayer(page: Page) {
    const isOpen = await page.evaluate(() =>
        Boolean(document.querySelector('[data-state="open"]')),
    );
    if (isOpen) {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(450);
    }
}

export async function dismissNotifications(page: Page) {
    const closeButtons = page.locator('.mantine-Notification-closeButton');
    const count = await closeButtons.count();
    for (let i = 0; i < count; i += 1) {
        const btn = closeButtons.nth(i);
        if (await btn.isVisible().catch(() => false)) {
            await btn.click({ force: true }).catch(() => {});
        }
    }
    await page.waitForTimeout(150);
}

export async function loginToMockServer(page: Page, appUrl: string, mockUrl: string) {
    await page.goto(appUrl, { waitUntil: 'domcontentloaded' });
    const form = page.locator('form').first();
    await form.waitFor({ state: 'visible', timeout: 20_000 });

    const openSubsonicLabel = page.locator('label', { hasText: /OpenSubsonic/i }).first();
    if (await openSubsonicLabel.isVisible()) {
        await openSubsonicLabel.click();
        await page.waitForTimeout(150);
    }

    await form.getByLabel(/Server Name/i).fill('Mock Stress');
    await form.getByLabel(/^URL\b/i).fill(mockUrl);
    await form.getByLabel(/^Username\b/i).fill('parity');
    await form.getByLabel(/^Password\b/i).fill('parity');
    await form.locator('button[type="submit"]').first().click();

    await page.waitForFunction(
        () =>
            !window.location.hash.includes('action-required') &&
            Boolean(document.getElementById('left-sidebar')),
        null,
        { timeout: 20_000 },
    );
    await waitForDoubleRaf(page);
    await page.waitForTimeout(500);
}

export async function navigateHash(page: Page, hashPath: string, settleMs = 450) {
    await page.evaluate((target) => {
        window.location.hash = target;
    }, hashPath);
    await waitForDoubleRaf(page);
    if (settleMs > 0) {
        await page.waitForTimeout(settleMs);
    }
}

export async function openFullscreenPlayer(
    page: Page,
    tabLabelPattern?: RegExp,
    options?: { settleMs?: number },
) {
    const settleMs = options?.settleMs ?? 450;
    const isOpen = await page.evaluate(() =>
        Boolean(document.querySelector('[data-state="open"]')),
    );
    if (!isOpen) {
        const trigger = page.locator('#player-bar .player-cover-art, #player-bar img').first();
        await trigger.waitFor({ state: 'visible', timeout: 10_000 });
        if (settleMs > 0) {
            await page.waitForTimeout(settleMs);
        }
        await trigger.click({ force: true, position: { x: 12, y: 44 } });
        await page.waitForFunction(
            () => Boolean(document.querySelector('[data-state="open"]')),
            null,
            {
                timeout: 10_000,
            },
        );
        if (settleMs > 0) {
            await page.waitForTimeout(settleMs);
        }
    }

    if (!tabLabelPattern) {
        await page.mouse.move(0, 0);
        return true;
    }

    // Fullscreen tabs accept pointer input only while the player is hovered or focused.
    await page.locator('[data-state="open"]:has([data-tour="fullscreen-tabs"])').first().hover();
    const buttons = page.locator('[data-tour="fullscreen-tabs"] button[aria-label]');
    const count = await buttons.count();
    for (let i = 0; i < count; i += 1) {
        const btn = buttons.nth(i);
        const label = (await btn.getAttribute('aria-label')) || '';
        if (tabLabelPattern.test(label)) {
            await btn.click();
            await page.mouse.move(0, 0);
            if (settleMs > 0) {
                await page.waitForTimeout(settleMs);
            }
            return true;
        }
    }

    await page.mouse.move(0, 0);
    return false;
}

export function readRuntimeConfig(): RuntimeConfig {
    const runtimePath = path.resolve(process.cwd(), 'tmp', 'playwright', 'runtime.json');
    return JSON.parse(fs.readFileSync(runtimePath, 'utf8')) as RuntimeConfig;
}

export async function setupDeterministicPage(
    page: Page,
    options?: {
        accent?: string;
        theme?: string;
        viewport?: { height: number; width: number };
        waveform?: boolean;
    },
): Promise<ErrorCollector> {
    const theme = options?.theme ?? 'defaultDark';
    if (options?.viewport) {
        await page.setViewportSize(options.viewport);
    }

    const collector: ErrorCollector = {
        consoleErrors: [],
        failedRequests: [],
        pageErrors: [],
    };

    page.on('console', (msg) => {
        if (msg.type() === 'error') {
            collector.consoleErrors.push(msg.text());
        }
    });
    page.on('pageerror', (err) => {
        collector.pageErrors.push(String(err));
    });
    page.on('response', (res) => {
        if (res.status() >= 400 && !res.url().includes('favicon')) {
            collector.failedRequests.push(`HTTP ${res.status()} ${res.url()}`);
        }
    });

    await page.route('**/*', async (route) => {
        const url = route.request().url();
        if (url.endsWith('/settings.js')) {
            await route.fulfill({
                body: '',
                contentType: 'text/javascript; charset=utf-8',
                status: 200,
            });
            return;
        }
        if (url.startsWith('https://api.github.com/')) {
            await route.fulfill({
                body: JSON.stringify({
                    body: '',
                    html_url: 'https://github.com/KevinLeeNJ/hibiki-player/releases',
                    name: `v${APP_VERSION}`,
                    published_at: '2026-01-01T00:00:00Z',
                    tag_name: `v${APP_VERSION}`,
                }),
                contentType: 'application/json',
                status: 200,
            });
            return;
        }
        if (url.startsWith('http://hibiki-cover.localhost/cache/')) {
            const target = new URL(url).searchParams.get('u');
            if (
                target &&
                (target.startsWith('http://127.0.0.1') || target.startsWith('http://localhost'))
            ) {
                const upstream = await page.request.get(target);
                await route.fulfill({
                    body: await upstream.body(),
                    headers: {
                        'access-control-allow-origin': '*',
                        'content-type': upstream.headers()['content-type'] || 'image/png',
                    },
                    status: upstream.status(),
                });
                return;
            }
        }
        if (
            url.startsWith('http://127.0.0.1') ||
            url.startsWith('http://localhost') ||
            url.startsWith('data:') ||
            url.startsWith('blob:')
        ) {
            await route.continue();
            return;
        }
        await route.abort();
    });

    await page.addInitScript(
        ({ accent, appVersion, selectedTheme, waveform }) => {
            Date.prototype.getHours = () => 14;
            localStorage.setItem('version', JSON.stringify(appVersion));
            localStorage.setItem('i18nextLng', 'en');

            // Provide a deterministic desktop bridge stub so out/renderer runs cleanly in Playwright.
            const noop = () => {};
            const unsub = () => () => {};
            const listenerProxy = () =>
                new Proxy(
                    {},
                    {
                        get(_, prop) {
                            if (typeof prop === 'symbol' || prop === 'then') return undefined;
                            return unsub;
                        },
                    },
                );
            const makeProxy = (overrides: Record<string, unknown> = {}) =>
                new Proxy(overrides, {
                    get(target, prop) {
                        if (prop in target) return target[prop as string];
                        if (typeof prop === 'symbol' || prop === 'then') return undefined;
                        const key = String(prop);
                        if (
                            key.startsWith('on') ||
                            key.startsWith('subscribe') ||
                            key.endsWith('Listener')
                        ) {
                            return unsub;
                        }
                        return (...args: unknown[]) =>
                            args.some((a) => typeof a === 'function') ? noop : Promise.resolve({});
                    },
                });
            let audioState = {
                buffered: 30,
                duration: 30,
                epoch: 1,
                instanceId: undefined as string | undefined,
                paused: true,
                position: 0,
                queueRevision: 0,
                speed: 1,
            };
            const audioListeners = new Set<(event: unknown) => void>();
            const emitAudio = () => {
                const snapshot = {
                    buffered: audioState.buffered,
                    duration: audioState.duration,
                    epoch: audioState.epoch,
                    instanceId: audioState.instanceId,
                    paused: audioState.paused,
                    position: audioState.position,
                    queueRevision: audioState.queueRevision,
                };
                for (const cb of audioListeners) {
                    cb({ snapshot, type: 'state' });
                }
            };
            const pwWin = window as unknown as {
                __pwAudioPaused?: boolean;
                __pwAudioPlaybackRate?: number;
                api?: unknown;
            };
            pwWin.__pwAudioPlaybackRate = 1;
            pwWin.__pwAudioPaused = true;
            const mockGenres = [
                { albumCount: 6, id: 'electronic', name: 'Electronic', songCount: 220 },
                { albumCount: 5, id: 'classical', name: 'Classical', songCount: 180 },
                { albumCount: 5, id: 'jazz', name: 'Jazz', songCount: 180 },
                { albumCount: 5, id: 'j-pop', name: 'J-Pop', songCount: 180 },
                { albumCount: 5, id: 'rock', name: 'Rock', songCount: 180 },
                { albumCount: 5, id: 'ambient', name: 'Ambient', songCount: 180 },
                { albumCount: 5, id: 'lo-fi', name: 'Lo-Fi', songCount: 180 },
            ];
            const storeMap = new Map<string, unknown>();
            pwWin.api = {
                autodiscover: makeProxy({ discover: async () => [] }),
                browser: makeProxy({ exit: noop }),
                customThemes: makeProxy({ list: async () => [], onChange: unsub }),
                dlnaPlayer: makeProxy({}),
                dlnaPlayerListener: listenerProxy(),
                fileDrop: makeProxy({ onFileDrop: unsub }),
                getPathForFile: () => '',
                hostBridge: {
                    audio: makeProxy({
                        command: async (cmd: Record<string, unknown>) => {
                            const method = cmd.method as string | undefined;
                            const params = (cmd.params ?? {}) as Record<string, unknown>;
                            if (method === 'configure') {
                                if (typeof params.speed === 'number') {
                                    audioState.speed = params.speed;
                                    pwWin.__pwAudioPlaybackRate = params.speed;
                                }
                            } else if (method === 'load' && params.track) {
                                const t = params.track as {
                                    duration?: number;
                                    instanceId?: string;
                                    queueRevision?: number;
                                };
                                const settings = (params.settings ?? {}) as { speed?: number };
                                if (typeof settings.speed === 'number') {
                                    audioState.speed = settings.speed;
                                    pwWin.__pwAudioPlaybackRate = settings.speed;
                                }
                                audioState = {
                                    ...audioState,
                                    duration: t.duration ?? 30,
                                    instanceId: t.instanceId,
                                    paused: Boolean(params.paused),
                                    position: 0,
                                    queueRevision: t.queueRevision ?? 0,
                                };
                                pwWin.__pwAudioPaused = audioState.paused;
                                emitAudio();
                            } else if (method === 'setPaused') {
                                audioState.paused = Boolean(params.paused);
                                pwWin.__pwAudioPaused = audioState.paused;
                                emitAudio();
                            } else if (method === 'stop') {
                                audioState.paused = true;
                                pwWin.__pwAudioPaused = true;
                                emitAudio();
                            }
                        },
                        onEvent: (cb: (event: unknown) => void) => {
                            audioListeners.add(cb);
                            return () => audioListeners.delete(cb);
                        },
                        snapshot: async () => ({
                            buffered: audioState.buffered,
                            duration: audioState.duration,
                            epoch: audioState.epoch,
                            instanceId: audioState.instanceId,
                            paused: audioState.paused,
                            position: audioState.position,
                            queueRevision: audioState.queueRevision,
                        }),
                    }),
                    backend: makeProxy({
                        listOutputDevices: async () => ({ devices: [] }),
                        onMemoryPressure: unsub,
                    }),
                    coverCache: makeProxy({
                        getStats: async () => ({
                            diskBytes: 0,
                            diskEntries: 0,
                            maxBytes: 512 * 1024 * 1024,
                            metadataBytes: 0,
                            metadataEntries: 0,
                        }),
                    }),
                    localLibrary: makeProxy({
                        list: async () => [],
                        status: async () => ({ isScanning: false, isWatching: false }),
                    }),
                    mediaSession: makeProxy({ onAction: unsub, sync: async () => [] }),
                    metadata: makeProxy({}),
                    recommendation: makeProxy({
                        genreBackfillStatus: async () => ({
                            processed: 0,
                            running: false,
                            total: 0,
                        }),
                        genres: async () => ({ items: mockGenres }),
                        getClassifications: async () => ({ items: [] }),
                        modelStatus: async () => ({
                            clap: { processed: 0, state: 'idle', total: 0 },
                            model: {
                                downloadedBytes: 0,
                                state: 'missing',
                                totalBytes: 34_301_667,
                                version: '1',
                            },
                        }),
                        startGenreBackfill: async () => ({ started: false }),
                    }),
                    streaming: makeProxy({
                        accountPlaylists: async () => [],
                        authStatus: async () => ({}),
                        biliPages: async () => [],
                        dailyRecommend: async () => ({ errors: [], items: [] }),
                        scrobble: async () => [],
                        search: async () => ({ albums: [], artists: [], songs: [] }),
                    }),
                    waveform: makeProxy({ get: async () => null }),
                },
                ipc: makeProxy({ on: unsub, removeAllListeners: noop, send: noop }),
                localSettings: makeProxy({
                    env: {},
                    fontError: unsub,
                    get: async (k: string) => storeMap.get(k),
                    passwordGet: async () => null,
                    passwordRemove: async () => true,
                    passwordSet: async () => true,
                    restart: noop,
                    set: async (k: string, v: unknown) => {
                        storeMap.set(k, v);
                    },
                    themeGet: async () => null,
                    themeSet: noop,
                }),
                mpris: makeProxy({}),
                playerListener: listenerProxy(),
                runtimeInfo: {
                    disableAutoUpdates: true,
                    env: {},
                    host: 'tauri',
                    isLinux: false,
                    isMacOS: false,
                    isWindows: true,
                    locale: 'en',
                    platform: 'web',
                    separator: '/',
                },
                utils: makeProxy({
                    customCssUpdatedListener: unsub,
                    download: noop,
                    getCustomCss: async () => ({ content: '' }),
                    isLinux: () => false,
                    isMacOS: () => false,
                    isWindows: () => false,
                    logger: noop,
                    mainMessageListener: unsub,
                    rendererSaveSettings: noop,
                }),
                visualizer: makeProxy({ setLocalSurfaceVisible: noop }),
            };

            const raw = localStorage.getItem('store_settings');
            const parsed = raw ? JSON.parse(raw) : { state: {}, version: 40 };
            const state = parsed.state ?? {};
            state.general = {
                ...(state.general ?? {}),
                ...(accent && { accent, useThemeAccentColor: false }),
                ...(waveform && {
                    playerbarSlider: {
                        barAlign: 'center',
                        barGap: 1,
                        barRadius: 4,
                        barWidth: 2,
                        loadingDelay: 0,
                        stretched: false,
                        type: 'waveform',
                    },
                }),
                albumBackground: true,
                artistBackground: true,
                confirmQueueChanges: false,
                followSystemTheme: false,
                language: 'en',
                theme: selectedTheme,
            };
            state.lyrics = {
                ...(state.lyrics ?? {}),
                enableFurigana: false,
                fetch: false,
                fetchTranslation: false,
                preferLocalLyrics: true,
            };
            parsed.state = state;
            parsed.version = 40;
            localStorage.setItem('store_settings', JSON.stringify(parsed));

            const fspRaw = localStorage.getItem('store_full_screen_player');
            const fsp = fspRaw ? JSON.parse(fspRaw) : { state: {}, version: 5 };
            fsp.state = {
                ...(fsp.state ?? {}),
                dynamicBackground: true,
                dynamicIsImage: false,
                expanded: false,
            };
            localStorage.setItem('store_full_screen_player', JSON.stringify(fsp));
        },
        {
            accent: options?.accent,
            appVersion: APP_VERSION,
            selectedTheme: theme,
            waveform: options?.waveform,
        },
    );

    return collector;
}

export async function startTrackPlayback(page: Page, options?: { pauseAfterStart?: boolean }) {
    await closeFullscreenPlayer(page);
    await navigateHash(page, '#/library/albums/al-1', 600);
    const trackRow = page.getByText('星降る夜の歌').first();
    await trackRow.waitFor({ state: 'visible', timeout: 10_000 });
    await trackRow.dblclick();

    await page.waitForFunction(
        () => {
            const bar = document.getElementById('player-bar');
            return Boolean(bar && bar.textContent?.includes('星降る夜の歌'));
        },
        null,
        { timeout: 10_000 },
    );
    await page.waitForTimeout(450);

    if (options?.pauseAfterStart) {
        const isPlaying = await page.evaluate(() =>
            Boolean(document.querySelector('.player-state-playing')),
        );
        if (isPlaying) {
            await page.keyboard.press('Space');
            await page.waitForTimeout(250);
        }
    }
}

export async function waitForDoubleRaf(page: Page) {
    await page.evaluate(
        () =>
            new Promise<void>((resolve) => {
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
            }),
    );
}
