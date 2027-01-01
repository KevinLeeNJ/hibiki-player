import { chromium, defineConfig } from '@playwright/test';
import fs from 'node:fs';

function resolveLaunchOptions() {
    const customExecutable = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
    if (customExecutable && fs.existsSync(customExecutable)) {
        return { executablePath: customExecutable };
    }

    try {
        const bundled = chromium.executablePath();
        if (bundled && fs.existsSync(bundled)) {
            return { executablePath: bundled };
        }
    } catch {
        // Fall through to system browser discovery.
    }

    if (process.platform === 'win32') {
        const winChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
        if (fs.existsSync(winChrome)) {
            return { executablePath: winChrome };
        }
        return { channel: 'msedge' as const };
    }

    if (process.platform === 'darwin') {
        const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
        if (fs.existsSync(macChrome)) {
            return { executablePath: macChrome };
        }
    }

    return { channel: 'chrome' as const };
}

export default defineConfig({
    expect: {
        timeout: 10_000,
        toHaveScreenshot: {
            animations: 'disabled',
            maxDiffPixelRatio: 0.015,
        },
    },
    globalSetup: './test/ui/global-setup.ts',
    outputDir: './tmp/playwright/test-results',
    reporter: [['list'], ['html', { open: 'never', outputFolder: 'tmp/playwright/report' }]],
    snapshotPathTemplate: '{testDir}/__snapshots__/{testFilePath}/{arg}{ext}',
    testDir: './test/ui',
    timeout: 60_000,
    use: {
        deviceScaleFactor: 1,
        headless: true,
        launchOptions: resolveLaunchOptions(),
        screenshot: 'only-on-failure',
        trace: 'retain-on-failure',
        viewport: { height: 800, width: 1280 },
    },
    workers: 1,
});
