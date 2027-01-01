import { expect, test } from '@playwright/test';

import {
    closeFullscreenPlayer,
    loginToMockServer,
    navigateHash,
    openFullscreenPlayer,
    readRuntimeConfig,
    setupDeterministicPage,
    startTrackPlayback,
} from './helpers/app-fixture';

const DELETED_SIDEBAR_LABELS = [
    'Radio',
    'Internet Radio',
    'Visualizer',
    'Discord',
    'Remote',
    'Tag Editor',
];

test('smoke navigation, dead-feature guard, playback, and fullscreen lyrics', async ({ page }) => {
    const { appUrl, mockUrl } = readRuntimeConfig();
    const errors = await setupDeterministicPage(page, {
        theme: 'defaultDark',
        viewport: { height: 800, width: 1280 },
    });

    await loginToMockServer(page, appUrl, mockUrl);

    // Dead-feature guard in sidebar
    const sidebarText = (await page.locator('#left-sidebar').innerText()).trim();
    for (const label of DELETED_SIDEBAR_LABELS) {
        expect(sidebarText, `Deleted feature "${label}" leaked into sidebar`).not.toMatch(
            new RegExp(`\\b${label}\\b`, 'i'),
        );
    }

    // Core route navigation tour
    const routes: Array<{ expectedText: RegExp; hash: string }> = [
        { expectedText: /Starlight Resonance|Albums/i, hash: '#/' },
        { expectedText: /Starlight Resonance/i, hash: '#/library/albums' },
        { expectedText: /Signal Track|星降る夜の歌/i, hash: '#/library/songs' },
        { expectedText: /Haru Sakurai/i, hash: '#/library/album-artists' },
        { expectedText: /星降る夜の歌/, hash: '#/library/album-artists/ar-1' },
        { expectedText: /星降る夜の歌/, hash: '#/library/album-artists/ar-1/top-songs' },
        { expectedText: /星降る夜の歌/, hash: '#/library/album-artists/ar-1/favorite-songs' },
        { expectedText: /Electronic/i, hash: '#/library/genres' },
        { expectedText: /星降る夜の歌/, hash: '#/favorites' },
        { expectedText: /Large Mix 500/i, hash: '#/playlists' },
        { expectedText: /Large Mix 500/i, hash: '#/playlists/pl-2/songs' },
        { expectedText: /TITLE|ALBUM/i, hash: '#/now-playing' },
        { expectedText: /General|Playback|Theme/i, hash: '#/settings' },
    ];

    for (const route of routes) {
        await navigateHash(page, route.hash, 550);
        await expect(page.locator('#main-content')).toContainText(route.expectedText, {
            timeout: 10_000,
        });
    }

    // Dead-feature guard in settings
    const settingsText = (await page.locator('#main-content').innerText()).trim();
    for (const label of ['Discord', 'Tag Editor', 'Internet Radio']) {
        expect(settingsText, `Deleted feature "${label}" leaked into settings`).not.toMatch(
            new RegExp(`\\b${label}\\b`, 'i'),
        );
    }

    await expect(page.getByRole('switch', { name: 'Show visualizer in sidebar' })).toBeVisible();

    // Playback + Fullscreen Player (Queue & Lyrics tabs)
    await startTrackPlayback(page);
    await openFullscreenPlayer(page, /queue|up next/i);
    await expect(page.locator('[data-state="open"]')).toBeVisible();

    const openedLyrics = await openFullscreenPlayer(page, /lyrics/i);
    expect(openedLyrics).toBe(true);
    await expect(page.locator('[data-state="open"]')).toContainText(/星|静か|遠い/, {
        timeout: 10_000,
    });

    await expect(
        page.locator('[data-tour="fullscreen-tabs"]').getByRole('button', { name: 'Visualizer' }),
    ).toBeEnabled();

    await closeFullscreenPlayer(page);

    expect(errors.pageErrors, `Unexpected pageerrors:\n${errors.pageErrors.join('\n')}`).toEqual(
        [],
    );
    expect(
        errors.failedRequests,
        `Unexpected HTTP >= 400:\n${errors.failedRequests.join('\n')}`,
    ).toEqual([]);
    expect(
        errors.consoleErrors,
        `Unexpected console.error:\n${errors.consoleErrors.join('\n')}`,
    ).toEqual([]);
});

test('the playing audio changes speed before the slider is released', async ({ page }) => {
    const { appUrl, mockUrl } = readRuntimeConfig();
    await setupDeterministicPage(page, { viewport: { height: 800, width: 1280 } });
    await loginToMockServer(page, appUrl, mockUrl);
    await startTrackPlayback(page);
    await page.locator('[data-tour="playerbar-config"]').click();
    const thumb = page.locator('[role="slider"][aria-valuemin="0.5"][aria-valuemax="2"]');
    await thumb.hover();
    // Wait for the popover to settle before reading pointer coordinates.
    await thumb.evaluate(async (el) => {
        const panel = el.closest('.mantine-Popover-dropdown');
        await Promise.allSettled(panel?.getAnimations().map((a) => a.finished) ?? []);
    });
    const position = await thumb.boundingBox();
    if (!position) throw new Error('Missing speed slider');
    const y = position.y + position.height / 2;
    await page.mouse.move(position.x + position.width / 2, y);
    await page.mouse.down();
    try {
        for (const offset of [40, -30]) {
            await page.mouse.move(position.x + offset, y, { steps: 5 });
            await expect
                .poll(
                    async () => {
                        const rate = await page.evaluate(() => {
                            const audio = Array.from(document.querySelectorAll('audio')).find(
                                (el) => !el.paused,
                            );
                            if (audio) return audio.playbackRate;
                            const win = window as unknown as {
                                __pwAudioPaused?: boolean;
                                __pwAudioPlaybackRate?: number;
                            };
                            return win.__pwAudioPaused === false
                                ? (win.__pwAudioPlaybackRate ?? null)
                                : null;
                        });
                        return (
                            rate !== null &&
                            (offset > 0 ? rate > 1 : rate < 1) &&
                            rate === Number(await thumb.getAttribute('aria-valuenow'))
                        );
                    },
                    { timeout: 1500 },
                )
                .toBe(true);
        }
    } finally {
        await page.mouse.up();
    }
});
