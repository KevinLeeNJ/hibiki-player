/* eslint-disable @typescript-eslint/explicit-function-return-type */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

import { startMockSubsonicServer } from './mock-subsonic-server.mjs';
import {
    comparePngFiles,
    findFreePort,
    launchDesktopRuntime,
    terminateProcessTree,
    waitForCdpEndpoint,
} from './parity-helpers.mjs';
import {
    closeFullscreenPlayer,
    configureOfflineDeterministicSettings,
    navigateHash,
    openFullscreenTab,
    runAnimationAndResourceProbes,
    runCustomCssScenario,
    runFullscreenLyricsScenario,
    runLibraryLoadScenario,
    runLoginScenario,
    runPlaybackAndSeekScenario,
    runQueueScenario,
    runSearchScenario,
    runSettingsPersistenceScenario,
} from './parity-scenarios.mjs';

async function captureSevenViews(page, screenshotDir, compareDir, diffDir) {
    fs.mkdirSync(screenshotDir, { recursive: true });
    const views = [
        {
            name: '01-home.png',
            prepare: async () => {
                await closeFullscreenPlayer(page);
                await navigateHash(page, '#/');
                await page.waitForTimeout(700);
            },
        },
        {
            name: '02-album-detail.png',
            prepare: async () => {
                await navigateHash(page, '#/library/albums/al-1');
                await page.waitForTimeout(700);
            },
        },
        {
            name: '03-library-table.png',
            prepare: async () => {
                await navigateHash(page, '#/library/songs');
                await page.waitForTimeout(700);
            },
        },
        {
            name: '04-queue.png',
            prepare: async () => {
                await navigateHash(page, '#/now-playing');
                await page.waitForTimeout(700);
            },
        },
        {
            name: '05-settings.png',
            prepare: async () => {
                await navigateHash(page, '#/settings');
                await page.waitForTimeout(700);
            },
        },
        {
            name: '06-fullscreen-lyrics.png',
            prepare: async () => {
                await openFullscreenTab(page, 'lyrics', /lyrics/i);
                await page.waitForTimeout(800);
                // Pause so static cover + lyrics screenshot is stable
                const playing = await page.evaluate(() =>
                    Boolean(document.querySelector('.player-state-playing')),
                );
                if (playing) {
                    await page.keyboard.press('Space');
                    await page.waitForTimeout(300);
                }
            },
        },
        {
            name: '07-visualizer.png',
            prepare: async () => {
                await openFullscreenTab(page, 'visualizer', /visualizer/i);
                await page.waitForTimeout(900);
            },
        },
    ];

    const screenshots = [];
    for (const view of views) {
        await view.prepare();
        const filePath = path.join(screenshotDir, view.name);
        await page.screenshot({ animations: 'disabled', path: filePath });

        const entry = { name: view.name, path: filePath };
        if (compareDir) {
            const baselinePath = path.join(compareDir, view.name);
            if (fs.existsSync(baselinePath)) {
                entry.comparison = comparePngFiles(
                    baselinePath,
                    filePath,
                    path.join(diffDir, view.name),
                );
            } else {
                entry.comparison = { diffPercent: 100, passed: false, reason: 'Missing baseline' };
            }
        }
        screenshots.push(entry);
    }

    await closeFullscreenPlayer(page);
    return screenshots;
}

async function main() {
    process.env.NO_PROXY = '127.0.0.1,localhost';
    delete process.env.HTTP_PROXY;
    delete process.env.HTTPS_PROXY;
    const opts = parseArgs(process.argv.slice(2));
    const cwd = process.cwd();
    const parityRoot = path.join(cwd, 'tmp', 'parity');
    const baselineDir = opts.baselineDir
        ? path.resolve(cwd, opts.baselineDir)
        : path.join(cwd, 'docs', 'parity-baseline');
    const currentDir = path.join(parityRoot, 'current');
    const outDir = opts.recordBaseline ? baselineDir : currentDir;
    const profileDir = path.join(parityRoot, `profile-${opts.runtime}-${Date.now()}`);

    const mockServer = await startMockSubsonicServer();
    const cdpPort = opts.port || (await findFreePort());
    let appChild = null;
    let browser = null;

    const consoleErrorEntries = [];
    const cspViolationEntries = [];

    try {
        appChild = launchDesktopRuntime({
            cdpPort,
            cwd,
            runtime: opts.runtime,
            tauriBin: opts.tauriBin,
            userDataDir: profileDir,
        });

        await waitForCdpEndpoint(cdpPort, 30000);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);

        const deadline = Date.now() + 20000;
        let page = null;
        while (!page && Date.now() < deadline) {
            for (const ctx of browser.contexts()) {
                const candidate = ctx.pages().find((p) => {
                    const u = p.url();
                    return Boolean(u) && !u.startsWith('devtools://') && u !== 'about:blank';
                });
                if (candidate) {
                    page = candidate;
                    break;
                }
            }
            if (!page) await new Promise((r) => setTimeout(r, 250));
        }

        if (!page) {
            throw new Error('Could not locate main application page over CDP');
        }

        await page.setViewportSize({ height: 800, width: 1280 });
        await page.waitForLoadState('domcontentloaded');

        if (opts.compareBaseline) {
            const baselineReportPath = path.join(baselineDir, 'report.json');
            if (fs.existsSync(baselineReportPath)) {
                const baseline = JSON.parse(fs.readFileSync(baselineReportPath, 'utf8'));
                if (baseline.recordedAt) {
                    const targetTime = new Date(baseline.recordedAt);
                    if (!Number.isNaN(targetTime.getTime())) {
                        const targetHour = targetTime.getHours();
                        // Align only time-of-day greeting hour to baseline without replacing rAF/timers.
                        await page.addInitScript((hour) => {
                            Date.prototype.getHours = () => hour;
                        }, targetHour);
                        await page.evaluate((hour) => {
                            Date.prototype.getHours = () => hour;
                        }, targetHour);
                    }
                }
            }
        }

        // Keep parity verification 100% deterministic with zero external network dependencies.
        const appVersion = JSON.parse(
            fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'),
        ).version;
        await page.route('https://api.github.com/**', async (route) => {
            await route.fulfill({
                body: JSON.stringify({
                    body: '',
                    html_url: 'https://github.com/KevinLeeNJ/hibiki-player/releases',
                    name: `v${appVersion}`,
                    published_at: '2026-01-01T00:00:00Z',
                    tag_name: `v${appVersion}`,
                }),
                contentType: 'application/json',
                status: 200,
            });
        });

        await configureOfflineDeterministicSettings(page);

        page.on('console', (msg) => {
            if (msg.type() === 'error') {
                consoleErrorEntries.push(msg.text());
            }
        });
        page.on('response', (response) => {
            if (response.status() >= 400) {
                console.error(`[parity] HTTP ${response.status()} ${response.url()}`);
            }
        });
        page.on('pageerror', (err) => {
            consoleErrorEntries.push(String(err));
        });
        await page.evaluate(() => {
            window.__parityCspViolations = [];
            document.addEventListener('securitypolicyviolation', (ev) => {
                window.__parityCspViolations.push({
                    blockedURI: ev.blockedURI,
                    violatedDirective: ev.violatedDirective,
                });
            });
        });

        const functionalResults = [];
        functionalResults.push(
            await runScenario('login_mock_server', () => runLoginScenario(page, mockServer.url)),
        );
        functionalResults.push(
            await runScenario('library_load', () => runLibraryLoadScenario(page)),
        );
        functionalResults.push(await runScenario('search', () => runSearchScenario(page)));
        functionalResults.push(
            await runScenario('playback_play_pause_seek', () => runPlaybackAndSeekScenario(page)),
        );
        functionalResults.push(
            await runScenario('queue_add_remove_reorder', () => runQueueScenario(page)),
        );
        functionalResults.push(
            await runScenario('fullscreen_lyrics_and_overlays', () =>
                runFullscreenLyricsScenario(page),
            ),
        );
        functionalResults.push(
            await runScenario('settings_persistence', () => runSettingsPersistenceScenario(page)),
        );
        functionalResults.push(
            await runScenario('custom_css_effective', () => runCustomCssScenario(page)),
        );

        const probes = await runAnimationAndResourceProbes(page, appChild.pid, cwd);

        const screenshots = await captureSevenViews(
            page,
            path.join(outDir, 'screenshots'),
            opts.compareBaseline ? path.join(baselineDir, 'screenshots') : null,
            path.join(currentDir, 'diffs'),
        );

        const pageCsp = await page.evaluate(() => window.__parityCspViolations || []);
        cspViolationEntries.push(...pageCsp);

        const functionalPassed = functionalResults.filter((r) => r.passed).length;
        const functionalTotal = functionalResults.length;

        const report = {
            amllBackgroundNonBlank: probes.amllBackgroundNonBlank,
            amllWaapiActive: probes.amllWaapiActive,
            butterchurnNonBlank: probes.butterchurnNonBlank,
            consoleErrorEntries,
            consoleErrors: consoleErrorEntries.length,
            cspViolationEntries,
            cspViolations: cspViolationEntries.length,
            functionalPassed,
            functionalResults,
            functionalTotal,
            measuredFps: probes.measuredFps,
            probes,
            recordedAt: new Date().toISOString(),
            runtime: opts.runtime,
            screenshots,
            webglNonBlank: probes.webglNonBlank,
        };

        fs.mkdirSync(outDir, { recursive: true });
        fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
        fs.writeFileSync(path.join(parityRoot, 'report.json'), JSON.stringify(report, null, 2));

        const failures = [];
        if (functionalPassed !== functionalTotal) {
            failures.push(`Functional tests failed: ${functionalPassed}/${functionalTotal}`);
        }
        if (report.consoleErrors !== 0) {
            failures.push(`Console errors detected: ${report.consoleErrors}`);
        }
        if (report.cspViolations !== 0) {
            failures.push(`CSP violations detected: ${report.cspViolations}`);
        }
        if (!report.amllWaapiActive) {
            failures.push('AMLL WAAPI animations were not active');
        }
        if (!report.webglNonBlank) {
            failures.push('WebGL2 canvas rendering appeared blank');
        }
        if (screenshots.length !== 7) {
            failures.push(`Expected 7 screenshots, got ${screenshots.length}`);
        }

        if (opts.compareBaseline) {
            const baselineReportPath = path.join(baselineDir, 'report.json');
            if (!fs.existsSync(baselineReportPath)) {
                failures.push('Baseline report.json not found for --compare-baseline');
            } else {
                const baseline = JSON.parse(fs.readFileSync(baselineReportPath, 'utf8'));
                if (report.measuredFps < baseline.measuredFps * 0.95) {
                    failures.push(
                        `FPS regression: ${report.measuredFps} < 95% of baseline ${baseline.measuredFps}`,
                    );
                }
            }

            for (const shot of screenshots) {
                if (!shot.comparison?.passed) {
                    failures.push(
                        `Screenshot diff exceeded threshold for ${shot.name}: ${shot.comparison?.diffPercent}%`,
                    );
                }
            }
        }

        console.log(
            JSON.stringify(
                {
                    amllWaapiActive: report.amllWaapiActive,
                    consoleErrors: report.consoleErrors,
                    cspViolations: report.cspViolations,
                    failures,
                    functionalPassed,
                    functionalTotal,
                    measuredFps: report.measuredFps,
                    runtime: opts.runtime,
                    screenshots: screenshots.length,
                    webglNonBlank: report.webglNonBlank,
                },
                null,
                2,
            ),
        );

        if (failures.length > 0) {
            process.exitCode = 1;
        }
    } finally {
        if (browser) {
            await browser.close().catch(() => {});
        }
        await terminateProcessTree(appChild);
        await mockServer.close();
        try {
            fs.rmSync(profileDir, { force: true, maxRetries: 5, recursive: true, retryDelay: 200 });
        } catch {
            // Ignore transient Windows file-lock cleanup errors
        }
    }
    process.exit(process.exitCode ?? 0);
}

function parseArgs(argv) {
    const opts = {
        baselineDir: '',
        compareBaseline: false,
        port: 0,
        recordBaseline: false,
        runtime: 'tauri',
        tauriBin: '',
    };

    for (const arg of argv) {
        if (arg.startsWith('--runtime=')) opts.runtime = arg.split('=')[1];
        else if (arg === '--record-baseline') opts.recordBaseline = true;
        else if (arg === '--compare-baseline') opts.compareBaseline = true;
        else if (arg.startsWith('--baseline-dir=')) opts.baselineDir = arg.split('=')[1];
        else if (arg.startsWith('--port=')) opts.port = Number.parseInt(arg.split('=')[1], 10) || 0;
        else if (arg.startsWith('--tauri-bin=')) opts.tauriBin = arg.split('=')[1];
    }

    return opts;
}

async function runScenario(name, fn) {
    const start = Date.now();
    try {
        const res = await fn();
        const out = {
            detail: res.detail || '',
            durationMs: Date.now() - start,
            name,
            passed: Boolean(res.passed),
        };
        console.error(
            `[parity] ${out.passed ? 'PASS' : 'FAIL'} ${name} (${out.durationMs}ms): ${out.detail}`,
        );
        return out;
    } catch (error) {
        const out = {
            detail: error instanceof Error ? error.message : String(error),
            durationMs: Date.now() - start,
            name,
            passed: false,
        };
        console.error(`[parity] FAIL ${name} (${out.durationMs}ms): ${out.detail}`);
        return out;
    }
}

main().catch((error) => {
    console.error('[verify-parity] Fatal error:', error);
    process.exit(1);
});
