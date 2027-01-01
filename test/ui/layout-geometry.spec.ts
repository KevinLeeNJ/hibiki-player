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
import { auditLayoutGeometry, formatGeometryReport } from './helpers/geometry-audit';

interface MatrixCase {
    height: number;
    theme: string;
    width: number;
}

const LAYOUT_MATRIX: MatrixCase[] = [
    { height: 640, theme: 'defaultDark', width: 960 },
    { height: 800, theme: 'defaultDark', width: 1280 },
    { height: 960, theme: 'defaultDark', width: 1600 },
    { height: 640, theme: 'defaultLight', width: 960 },
    { height: 800, theme: 'defaultLight', width: 1280 },
    { height: 960, theme: 'defaultLight', width: 1600 },
];

const VIEWS = [
    { hash: '#/', name: 'home' },
    { hash: '#/library/albums', name: 'albums' },
    { hash: '#/library/songs', name: 'songs-1500' },
    { hash: '#/playlists/pl-2/songs', name: 'playlist-500' },
    { hash: '#/now-playing', name: 'now-playing' },
    { hash: '#/settings', name: 'settings' },
];

for (const entry of LAYOUT_MATRIX) {
    test(`layout geometry ${entry.width}x${entry.height} (${entry.theme})`, async ({ page }) => {
        const { appUrl, mockUrl } = readRuntimeConfig();
        await setupDeterministicPage(page, {
            theme: entry.theme,
            viewport: { height: entry.height, width: entry.width },
        });

        await loginToMockServer(page, appUrl, mockUrl);
        const allViolations: string[] = [];

        for (const view of VIEWS) {
            await navigateHash(page, view.hash, 550);
            const report = await auditLayoutGeometry(
                page,
                `${entry.width}x${entry.height}/${entry.theme}/${view.name}`,
            );
            if (report.violations.length > 0) {
                allViolations.push(formatGeometryReport(report));
            }
        }

        // Audit fullscreen player geometry with an active track
        await startTrackPlayback(page, { pauseAfterStart: true });
        await openFullscreenPlayer(page, /lyrics/i);
        const fsReport = await auditLayoutGeometry(
            page,
            `${entry.width}x${entry.height}/${entry.theme}/fullscreen-lyrics`,
        );
        if (fsReport.violations.length > 0) {
            allViolations.push(formatGeometryReport(fsReport));
        }
        await closeFullscreenPlayer(page);

        expect(allViolations, `Layout geometry violations:\n${allViolations.join('\n')}`).toEqual(
            [],
        );
    });
}
