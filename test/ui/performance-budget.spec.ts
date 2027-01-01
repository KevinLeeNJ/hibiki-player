import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

import {
    closeFullscreenPlayer,
    loginToMockServer,
    navigateHash,
    openFullscreenPlayer,
    readRuntimeConfig,
    setupDeterministicPage,
    startTrackPlayback,
    waitForDoubleRaf,
} from './helpers/app-fixture';

interface LongTaskEntry {
    duration: number;
    startTime: number;
}

interface SwitchMetric {
    domRowCount: number;
    maxLongTaskMs: number;
    paintLatencyMs: number;
    target: string;
    totalBlockingMs: number;
}

async function countVisibleListRows(page: Parameters<typeof navigateHash>[0]): Promise<number> {
    return page.evaluate(() => {
        const main = document.getElementById('main-content');
        if (!main) return 0;
        const ariaRows = main.querySelectorAll('[role="row"], [data-index]');
        if (ariaRows.length > 0) return ariaRows.length;
        return main.querySelectorAll('.table-row, [class*="itemRow"]').length;
    });
}

async function installLongTaskObserver(page: Parameters<typeof navigateHash>[0]) {
    await page.evaluate(() => {
        const win = window as unknown as {
            __pwLongTaskObserver?: PerformanceObserver;
            __pwLongTasks?: LongTaskEntry[];
        };
        win.__pwLongTasks = [];
        win.__pwLongTaskObserver?.disconnect();
        try {
            const observer = new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) {
                    win.__pwLongTasks?.push({
                        duration: entry.duration,
                        startTime: entry.startTime,
                    });
                }
            });
            observer.observe({ buffered: true, type: 'longtask' });
            win.__pwLongTaskObserver = observer;
        } catch {
            // Ignore if longtask entry type is unsupported.
        }
    });
}

async function readAndResetLongTasks(
    page: Parameters<typeof navigateHash>[0],
): Promise<LongTaskEntry[]> {
    return page.evaluate(() => {
        const win = window as unknown as { __pwLongTasks?: LongTaskEntry[] };
        const tasks = win.__pwLongTasks ? [...win.__pwLongTasks] : [];
        win.__pwLongTasks = [];
        return tasks;
    });
}

test('performance budget — large playlist switch, 1500-song scroll, fullscreen cycles', async ({
    page,
}) => {
    const { appUrl, mockUrl } = readRuntimeConfig();
    await setupDeterministicPage(page, {
        theme: 'defaultDark',
        viewport: { height: 800, width: 1280 },
    });
    await loginToMockServer(page, appUrl, mockUrl);
    await installLongTaskObserver(page);

    let playlistRequests = 0;
    page.on('request', (request) => {
        if (/\/getPlaylist(?:\.view)?$/i.test(new URL(request.url()).pathname)) playlistRequests++;
    });

    // Warm up playlist view first
    await navigateHash(page, '#/playlists/pl-5/songs', 500);
    await expect(page.locator('#main-content')).toContainText('Quick Mix 50');
    await readAndResetLongTasks(page);

    // 1. Large playlist switching benchmark (500 tracks each)
    const switchTargets = [
        { expected: 'Large Mix 500', hash: '#/playlists/pl-2/songs' },
        { expected: 'Night Drive 500', hash: '#/playlists/pl-3/songs' },
        { expected: 'Deep Archive 500', hash: '#/playlists/pl-4/songs' },
        { expected: 'Large Mix 500', hash: '#/playlists/pl-2/songs' },
    ];

    const playlistSwitches: SwitchMetric[] = [];
    for (const target of switchTargets) {
        await readAndResetLongTasks(page);
        const start = Date.now();
        await page.evaluate((h) => {
            window.location.hash = h;
        }, target.hash);
        await page.waitForFunction(
            (expectedText) => {
                // The sidebar also contains every playlist name. Wait for the new page and its rows.
                const main = document.querySelector('#main-content main');
                return Boolean(
                    main?.textContent?.includes(expectedText) &&
                    main.querySelector('[role="row"], [data-index]'),
                );
            },
            target.expected,
            { timeout: 10_000 },
        );
        await waitForDoubleRaf(page);
        const paintLatencyMs = Date.now() - start;
        const longTasks = await readAndResetLongTasks(page);
        const maxLongTaskMs = longTasks.reduce((max, t) => Math.max(max, t.duration), 0);
        const totalBlockingMs = longTasks.reduce((sum, t) => sum + Math.max(0, t.duration - 50), 0);
        const domRowCount = await countVisibleListRows(page);

        playlistSwitches.push({
            domRowCount,
            maxLongTaskMs: Number(maxLongTaskMs.toFixed(1)),
            paintLatencyMs,
            target: target.expected,
            totalBlockingMs: Number(totalBlockingMs.toFixed(1)),
        });
    }

    // Four distinct playlists including warmup. Each response includes its songs.
    expect(playlistRequests).toBe(4);

    // 2. 1,500-song list scroll benchmark
    await navigateHash(page, '#/library/songs', 700);
    await expect(page.locator('#main-content')).toContainText(/Signal Track|星降る夜の歌/);
    await readAndResetLongTasks(page);

    let maxScrollDomRows = 0;
    for (let step = 0; step < 10; step += 1) {
        await page.mouse.move(720, 420);
        await page.mouse.wheel(0, 650);
        await waitForDoubleRaf(page);
        await page.waitForTimeout(80);
        maxScrollDomRows = Math.max(maxScrollDomRows, await countVisibleListRows(page));
    }
    const scrollTasks = await readAndResetLongTasks(page);
    const scrollMaxLongTaskMs = Number(
        scrollTasks.reduce((max, t) => Math.max(max, t.duration), 0).toFixed(1),
    );

    // 3. Fullscreen open/close cycle benchmark & canvas leak check
    await startTrackPlayback(page, { pauseAfterStart: true });
    const initialCanvasCount = await page.evaluate(
        () => document.querySelectorAll('canvas').length,
    );
    const fullscreenOpenLatenciesMs: number[] = [];

    for (let cycle = 0; cycle < 5; cycle += 1) {
        const openStart = Date.now();
        await openFullscreenPlayer(page, /lyrics/i, { settleMs: 0 });
        await waitForDoubleRaf(page);
        fullscreenOpenLatenciesMs.push(Date.now() - openStart);
        await closeFullscreenPlayer(page);
    }
    const finalCanvasCount = await page.evaluate(() => document.querySelectorAll('canvas').length);
    const maxFullscreenOpenMs = Math.max(...fullscreenOpenLatenciesMs);

    const report = {
        fullscreen: {
            finalCanvasCount,
            initialCanvasCount,
            maxOpenMs: maxFullscreenOpenMs,
            openLatenciesMs: fullscreenOpenLatenciesMs,
        },
        playlistSwitches,
        songsScroll: {
            maxDomRowCount: maxScrollDomRows,
            maxLongTaskMs: scrollMaxLongTaskMs,
        },
    };

    const reportPath = path.resolve(process.cwd(), 'tmp', 'playwright', 'perf-report.json');
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
    console.log('[perf-report]', JSON.stringify(report));

    // Budgets
    for (const metric of playlistSwitches) {
        expect(
            metric.paintLatencyMs,
            `Playlist switch to "${metric.target}" exceeded 1000ms (${metric.paintLatencyMs}ms)`,
        ).toBeLessThan(1000);
        expect(
            metric.maxLongTaskMs,
            `Playlist switch to "${metric.target}" longtask exceeded 400ms (${metric.maxLongTaskMs}ms)`,
        ).toBeLessThan(400);
        expect(
            metric.domRowCount,
            `Playlist "${metric.target}" mounted too many rows (${metric.domRowCount}), virtualization may be broken`,
        ).toBeLessThan(120);
    }

    expect(
        maxScrollDomRows,
        `Songs scroll mounted too many rows (${maxScrollDomRows})`,
    ).toBeLessThan(120);
    expect(
        scrollMaxLongTaskMs,
        `Songs scroll longtask exceeded 400ms (${scrollMaxLongTaskMs}ms)`,
    ).toBeLessThan(400);
    expect(finalCanvasCount, 'Canvas count leaked across fullscreen cycles').toBeLessThanOrEqual(
        initialCanvasCount,
    );
});
