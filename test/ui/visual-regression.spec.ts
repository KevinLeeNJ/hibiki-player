import { expect, test } from '@playwright/test';

import {
    closeFullscreenPlayer,
    dismissNotifications,
    loginToMockServer,
    navigateHash,
    openFullscreenPlayer,
    readRuntimeConfig,
    setupDeterministicPage,
    startTrackPlayback,
} from './helpers/app-fixture';

async function prepareAndSnapshot(
    page: Parameters<typeof navigateHash>[0],
    hash: string,
    file: string,
) {
    await navigateHash(page, hash, 750);
    await dismissNotifications(page);
    await page.mouse.move(0, 0);
    await expect(page).toHaveScreenshot(file, {
        animations: 'disabled',
        maxDiffPixelRatio: 0.015,
    });
}

test('visual baselines — defaultDark core views', async ({ page }) => {
    const { appUrl, mockUrl } = readRuntimeConfig();
    await setupDeterministicPage(page, {
        theme: 'defaultDark',
        viewport: { height: 800, width: 1280 },
    });
    await loginToMockServer(page, appUrl, mockUrl);

    await prepareAndSnapshot(page, '#/', 'home-dark.png');
    await prepareAndSnapshot(page, '#/library/albums', 'albums-dark.png');
    await prepareAndSnapshot(page, '#/library/songs', 'songs-1500-dark.png');
    await prepareAndSnapshot(page, '#/playlists/pl-2/songs', 'playlist-500-dark.png');
    await prepareAndSnapshot(page, '#/now-playing', 'now-playing-dark.png');
    await prepareAndSnapshot(page, '#/settings', 'settings-dark.png');
    await prepareAndSnapshot(page, '#/library/albums/al-1', 'album-detail-dark.png');
    await prepareAndSnapshot(page, '#/library/album-artists/ar-1', 'artist-detail-dark.png');

    // Verify album detail external-link SVG icons + aligned headings + pill style
    await navigateHash(page, '#/library/albums/al-1', 600);
    const albumAudit = await page.evaluate(() => {
        const externalImgs = Array.from(
            document.querySelectorAll('[class*="external-link-button"] img'),
        ).length;
        const externalSvgs = Array.from(
            document.querySelectorAll('[class*="external-link-button"] svg'),
        );
        const externalContainerRects = externalSvgs.reduce(
            (sum, svg) => sum + svg.querySelectorAll('rect[width="29"]').length,
            0,
        );
        const titles = Array.from(
            document.querySelectorAll('[class*="metadata-section-title"]'),
        ).map((el) => el.getBoundingClientRect());
        const genreItem = document.querySelector('[class*="genre-tag"]') as HTMLElement | null;
        const firstExtBtn = document.querySelector(
            '[class*="external-link-button"]',
        ) as HTMLElement | null;
        const dividers = document.querySelectorAll(
            '[class*="metadata-section"] [class*="inline-divider"]',
        ).length;
        const genreStyle = genreItem ? window.getComputedStyle(genreItem) : null;
        const genreRect = genreItem?.getBoundingClientRect() ?? null;
        const firstExtRect = firstExtBtn?.getBoundingClientRect() ?? null;
        const firstSvgRect = externalSvgs[0]?.getBoundingClientRect() ?? null;
        return {
            dividers,
            externalContainerRects,
            externalImgs,
            externalSvgs: externalSvgs.length,
            firstExtMidY: firstExtRect ? firstExtRect.top + firstExtRect.height / 2 : null,
            firstSvgLeft: firstSvgRect?.left ?? null,
            genreBg: genreStyle?.backgroundColor ?? '',
            genreBorderBottom: genreStyle?.borderBottomWidth ?? '',
            genreBorderTop: genreStyle?.borderTopWidth ?? '',
            genreLeft: genreRect?.left ?? null,
            genreMidY: genreRect ? genreRect.top + genreRect.height / 2 : null,
            titleLefts: titles.map((r) => r.left),
            titleTops: titles.map((r) => r.top),
        };
    });
    expect(albumAudit.externalImgs).toBe(0);
    expect(albumAudit.externalSvgs).toBeGreaterThan(0);
    expect(albumAudit.externalContainerRects).toBe(0);
    expect(albumAudit.dividers).toBeGreaterThanOrEqual(albumAudit.externalSvgs - 1);
    if (albumAudit.titleTops.length >= 2) {
        expect(Math.abs(albumAudit.titleTops[0] - albumAudit.titleTops[1])).toBeLessThanOrEqual(1);
    }
    if (albumAudit.genreMidY !== null && albumAudit.firstExtMidY !== null) {
        expect(Math.abs(albumAudit.genreMidY - albumAudit.firstExtMidY)).toBeLessThanOrEqual(2);
    }
    if (albumAudit.genreLeft !== null && albumAudit.titleLefts.length >= 1) {
        expect(Math.abs(albumAudit.genreLeft - albumAudit.titleLefts[0])).toBeLessThanOrEqual(2);
    }
    if (albumAudit.firstSvgLeft !== null && albumAudit.titleLefts.length >= 2) {
        expect(Math.abs(albumAudit.firstSvgLeft - albumAudit.titleLefts[1])).toBeLessThanOrEqual(3);
    }
    expect(albumAudit.genreBg).toBe('rgba(0, 0, 0, 0)');
    expect(albumAudit.genreBorderTop).toBe('0px');
    expect(albumAudit.genreBorderBottom).toBe('0px');

    // Verify artist detail action bar hover feedback & biography heading gap
    await navigateHash(page, '#/library/album-artists/ar-1', 600);
    const artistBtn = page.locator('[class*="artist-action-button"]').first();
    const readHoverStyle = (el: Element) => {
        const cs = window.getComputedStyle(el);
        const after = window.getComputedStyle(el, '::after');
        return `${cs.background}|${cs.color}|${after.opacity}|${after.transform}`;
    };
    const styleBefore = await artistBtn.evaluate(readHoverStyle);
    await artistBtn.hover();
    await page.waitForTimeout(250);
    const styleAfter = await artistBtn.evaluate(readHoverStyle);
    expect(styleAfter).not.toBe(styleBefore);
    await page.mouse.move(0, 0);

    const bioGap = await page.evaluate(() => {
        const title = document.querySelector('[class*="biography-title"]');
        const body = document.querySelector('[class*="biography-body"]');
        if (!title || !body) return null;
        return body.getBoundingClientRect().top - title.getBoundingClientRect().bottom;
    });
    if (bioGap !== null) {
        expect(bioGap).toBeGreaterThanOrEqual(8);
    }

    await startTrackPlayback(page, { pauseAfterStart: true });
    await openFullscreenPlayer(page, /lyrics/i);
    await page.waitForTimeout(600);

    const jaFontFamily = await page.evaluate(() => {
        const el = document.querySelector('[lang="ja"]');
        return el ? window.getComputedStyle(el).fontFamily : '';
    });
    expect(jaFontFamily, 'Expected Japanese lyrics container with [lang="ja"]').not.toBe('');
    const yaheiIdx = jaFontFamily.indexOf('Microsoft YaHei UI');
    const notoIdx = jaFontFamily.indexOf('Noto Sans CJK');
    const yuGothicIdx = jaFontFamily.indexOf('Yu Gothic UI');
    const unifiedIdx = [yaheiIdx, notoIdx]
        .filter((i) => i >= 0)
        .reduce((a, b) => Math.min(a, b), Infinity);
    expect(
        unifiedIdx,
        `Expected Microsoft YaHei UI or Noto Sans CJK before Yu Gothic UI: ${jaFontFamily}`,
    ).toBeLessThan(yuGothicIdx === -1 ? Infinity : yuGothicIdx);

    await expect(page).toHaveScreenshot('fullscreen-lyrics-dark.png', {
        animations: 'disabled',
        maxDiffPixelRatio: 0.02,
    });
    await closeFullscreenPlayer(page);
});

test('visual baselines — home, album & artist light theme', async ({ browser }) => {
    const { appUrl, mockUrl } = readRuntimeConfig();

    for (const themeCase of [{ file: 'home-light.png', theme: 'defaultLight' }]) {
        const context = await browser.newContext({
            deviceScaleFactor: 1,
            viewport: { height: 800, width: 1280 },
        });
        const page = await context.newPage();
        await setupDeterministicPage(page, {
            theme: themeCase.theme,
            viewport: { height: 800, width: 1280 },
        });
        await loginToMockServer(page, appUrl, mockUrl);
        await prepareAndSnapshot(page, '#/', themeCase.file);
        if (themeCase.theme === 'defaultLight') {
            await prepareAndSnapshot(page, '#/library/albums/al-1', 'album-detail-light.png');
            await prepareAndSnapshot(
                page,
                '#/library/album-artists/ar-1',
                'artist-detail-light.png',
            );
            await navigateHash(page, '#/', 600);
        }

        if (themeCase.theme === 'defaultLight') {
            const metrics = await page.evaluate(() => {
                const canvas = document.querySelector(
                    'canvas[class*="backdrop-canvas"]',
                ) as HTMLCanvasElement | null;
                if (!canvas) return null;
                const ctx = canvas.getContext('2d');
                if (!ctx) return null;
                const { data, height, width } = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const total = width * height;
                let lumSum = 0;
                let chromaSum = 0;
                for (let i = 0; i < data.length; i += 4) {
                    const r = data[i];
                    const g = data[i + 1];
                    const b = data[i + 2];
                    lumSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
                    chromaSum += Math.max(r, g, b) - Math.min(r, g, b);
                }
                return {
                    avgChroma: Number((chromaSum / Math.max(1, total)).toFixed(2)),
                    avgLuminance: Number((lumSum / Math.max(1, total)).toFixed(2)),
                };
            });
            expect(metrics, 'Expected light-mode backdrop canvas pixel metrics').not.toBeNull();
            console.log('[light-backdrop-metrics]', JSON.stringify(metrics));
            expect(
                metrics!.avgLuminance,
                `Light backdrop too dark (avgLuminance=${metrics!.avgLuminance})`,
            ).toBeGreaterThanOrEqual(165);
            expect(
                metrics!.avgChroma,
                `Light backdrop cover chroma too faint (avgChroma=${metrics!.avgChroma})`,
            ).toBeGreaterThanOrEqual(18);
        }

        await context.close();
    }
});
