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
    for (const label of ['Discord', 'Tag Editor', 'Internet Radio', 'Visualizer']) {
        expect(settingsText, `Deleted feature "${label}" leaked into settings`).not.toMatch(
            new RegExp(`\\b${label}\\b`, 'i'),
        );
    }

    // Playback + Fullscreen Player (Queue & Lyrics tabs)
    await startTrackPlayback(page);
    await openFullscreenPlayer(page, /queue|up next/i);
    await expect(page.locator('[data-state="open"]')).toBeVisible();

    const openedLyrics = await openFullscreenPlayer(page, /lyrics/i);
    expect(openedLyrics).toBe(true);
    await expect(page.locator('[data-state="open"]')).toContainText(/星|静か|遠い/, {
        timeout: 10_000,
    });

    // Dead-feature guard in fullscreen controls
    const fullscreenControlsText = await page
        .locator('.full-screen-player-controls-container button[aria-label]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') || '').join(' | '));
    expect(fullscreenControlsText).not.toMatch(/visualizer/i);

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
