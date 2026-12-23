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
        theme?: string;
        viewport?: { height: number; width: number };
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
        ({ appVersion, selectedTheme }) => {
            Date.prototype.getHours = () => 14;
            localStorage.setItem('version', JSON.stringify(appVersion));
            localStorage.setItem('i18nextLng', 'en');

            const raw = localStorage.getItem('store_settings');
            const parsed = raw ? JSON.parse(raw) : { state: {}, version: 40 };
            const state = parsed.state ?? {};
            state.general = {
                ...(state.general ?? {}),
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
        { appVersion: APP_VERSION, selectedTheme: theme },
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
