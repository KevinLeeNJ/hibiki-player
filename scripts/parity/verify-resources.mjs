/* eslint-disable @typescript-eslint/explicit-function-return-type */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

import { startMockSubsonicServer } from './mock-subsonic-server.mjs';
import {
    findFreePort,
    launchDesktopRuntime,
    sampleResourceMetrics,
    terminateProcessTree,
    waitForCdpEndpoint,
} from './parity-helpers.mjs';
import {
    closeFullscreenPlayer,
    configureOfflineDeterministicSettings,
    navigateHash,
    openFullscreenTab,
    runLoginScenario,
} from './parity-scenarios.mjs';

const INSTALLER_EXTENSIONS = new Set(['.appimage', '.deb', '.dmg', '.exe', '.msi']);

async function collectLiveResources(opts, cwd) {
    process.env.NO_PROXY = '127.0.0.1,localhost';
    delete process.env.HTTP_PROXY;
    delete process.env.HTTPS_PROXY;
    const profileDir = path.join(cwd, 'tmp', 'parity', `profile-resources-${Date.now()}`);
    const mockServer = await startMockSubsonicServer();
    const cdpPort = await findFreePort();
    let appChild = null;
    let browser = null;

    try {
        appChild = launchDesktopRuntime({
            cdpPort,
            cwd,
            runtime: 'tauri',
            tauriBin: opts.tauriBin,
            userDataDir: profileDir,
        });
        await waitForCdpEndpoint(cdpPort, 30000);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);

        const deadline = Date.now() + 20000;
        let page = null;
        while (!page && Date.now() < deadline) {
            for (const ctx of browser.contexts()) {
                page = ctx.pages().find((p) => {
                    const u = p.url();
                    return Boolean(u) && !u.startsWith('devtools://') && u !== 'about:blank';
                });
                if (page) break;
            }
            if (!page) await new Promise((r) => setTimeout(r, 250));
        }
        if (!page) {
            throw new Error('Could not locate main Tauri page over CDP');
        }

        await page.setViewportSize({ height: 800, width: 1280 });
        await page.waitForLoadState('domcontentloaded');
        await configureOfflineDeterministicSettings(page);

        const login = await runLoginScenario(page, mockServer.url);
        if (!login.passed) {
            throw new Error(`Login failed: ${login.detail}`);
        }

        // 1. Idle on Home
        await closeFullscreenPlayer(page);
        await navigateHash(page, '#/');
        await page.waitForTimeout(1500);
        const idle = sampleResourceMetrics({
            cwd,
            durationSec: opts.durationSec,
            installerDir: opts.installerDir,
            pid: appChild.pid,
        });

        // 2. Playing on Album Detail
        await navigateHash(page, '#/library/albums/al-1');
        await page.waitForTimeout(600);
        await page.getByText('星降る夜の歌').first().dblclick();
        await page.waitForTimeout(1200);
        const playing = sampleResourceMetrics({
            cwd,
            durationSec: opts.durationSec,
            installerDir: opts.installerDir,
            pid: appChild.pid,
        });

        // 3. Fullscreen AMLL
        await openFullscreenTab(page, 'lyrics', /lyrics/i);
        await page.waitForTimeout(1500);
        const fullscreenAmll = sampleResourceMetrics({
            cwd,
            durationSec: opts.durationSec,
            installerDir: opts.installerDir,
            pid: appChild.pid,
        });

        // 4. Optional soak test (minimized playback)
        let soak = null;
        if (opts.soakSeconds > 0) {
            await closeFullscreenPlayer(page);
            await page.evaluate(() => {
                window.api?.browser?.minimize?.();
            });
            const stepSec = Math.min(10, Math.max(2, Math.floor(opts.soakSeconds / 6)));
            const samples = [];
            const start = Date.now();
            while ((Date.now() - start) / 1000 < opts.soakSeconds) {
                const metric = sampleResourceMetrics({
                    cwd,
                    durationSec: stepSec,
                    installerDir: opts.installerDir,
                    pid: appChild.pid,
                });
                samples.push({
                    avgPrivateWorkingSetMb: metric.avgPrivateWorkingSetMb,
                    elapsedSec: Math.round((Date.now() - start) / 1000),
                });
            }
            const slopeMbPerMin = computeLinearSlopeMbPerMin(samples);
            soak = {
                durationSec: opts.soakSeconds,
                passed: slopeMbPerMin <= 2.0,
                samples,
                slopeMbPerMin,
            };
        }

        return { fullscreenAmll, idle, playing, soak };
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
}

function computeLinearSlopeMbPerMin(samples) {
    if (samples.length < 2) {
        return 0;
    }
    const n = samples.length;
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;
    for (const s of samples) {
        const x = s.elapsedSec / 60;
        const y = s.avgPrivateWorkingSetMb;
        sumX += x;
        sumY += y;
        sumXY += x * y;
        sumXX += x * x;
    }
    const denom = n * sumXX - sumX * sumX;
    if (Math.abs(denom) < 1e-9) {
        return 0;
    }
    return Number(((n * sumXY - sumX * sumY) / denom).toFixed(2));
}

function findLatestInstaller(installerDir) {
    if (!installerDir || !fs.existsSync(installerDir)) {
        return null;
    }
    const entries = [];
    const stack = [installerDir];
    while (stack.length > 0) {
        const dir = stack.pop();
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, item.name);
            if (item.isDirectory()) {
                stack.push(full);
            } else if (INSTALLER_EXTENSIONS.has(path.extname(item.name).toLowerCase())) {
                const stat = fs.statSync(full);
                entries.push({ file: full, mtimeMs: stat.mtimeMs, sizeBytes: stat.size });
            }
        }
    }
    if (entries.length === 0) {
        return null;
    }
    entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const latest = entries[0];
    return {
        file: path.relative(process.cwd(), latest.file),
        sizeBytes: latest.sizeBytes,
        sizeMb: Number((latest.sizeBytes / (1024 * 1024)).toFixed(2)),
    };
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    const cwd = process.cwd();
    const installer = findLatestInstaller(path.resolve(cwd, opts.installerDir));

    let measured;
    if (opts.fromParityReport) {
        const raw = JSON.parse(fs.readFileSync(path.resolve(cwd, opts.fromParityReport), 'utf8'));
        measured = {
            fullscreenAmll: raw.probes?.resources?.fullscreenAmll,
            idle: raw.probes?.resources?.idle,
            playing: raw.probes?.resources?.playing,
            soak: null,
        };
    } else {
        measured = await collectLiveResources(opts, cwd);
    }

    const failures = [];
    const comparison = { installer: null, memory: {} };

    if (!installer) {
        failures.push(`No installer artifact found in ${opts.installerDir}`);
    } else if (installer.sizeMb > opts.maxInstallerMb) {
        failures.push(`Installer ${installer.sizeMb} MB exceeds limit ${opts.maxInstallerMb} MB`);
    }

    if (opts.compareBaseline) {
        const baselinePath = path.resolve(cwd, opts.baselineDir, 'report.json');
        if (!fs.existsSync(baselinePath)) {
            failures.push(`Baseline report missing: ${baselinePath}`);
        } else {
            const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
            const baseRes = baseline.probes?.resources ?? {};

            if (installer && baseRes.installer?.sizeMb) {
                const reductionPct = Number(
                    (
                        ((baseRes.installer.sizeMb - installer.sizeMb) / baseRes.installer.sizeMb) *
                        100
                    ).toFixed(2),
                );
                comparison.installer = {
                    baselineMb: baseRes.installer.sizeMb,
                    currentMb: installer.sizeMb,
                    limitMb: opts.maxInstallerMb,
                    passed: installer.sizeMb <= opts.maxInstallerMb,
                    reductionPct,
                };
            }

            for (const tier of ['idle', 'playing', 'fullscreenAmll']) {
                const baseMb = baseRes[tier]?.avgPrivateWorkingSetMb;
                const currMb = measured[tier]?.avgPrivateWorkingSetMb;
                if (typeof baseMb === 'number' && typeof currMb === 'number') {
                    const reductionPct = Number((((baseMb - currMb) / baseMb) * 100).toFixed(2));
                    const passed = reductionPct >= opts.minMemReductionPct;
                    comparison.memory[tier] = {
                        baselineMb: baseMb,
                        currentMb: currMb,
                        passed,
                        reductionPct,
                        targetReductionPct: opts.minMemReductionPct,
                    };
                    if (!passed) {
                        failures.push(
                            `Memory tier ${tier}: ${currMb} MB vs baseline ${baseMb} MB (${reductionPct}% reduction < ${opts.minMemReductionPct}%)`,
                        );
                    }
                }
            }
        }
    }

    if (measured.soak && !measured.soak.passed) {
        failures.push(
            `Soak test detected upward memory trend: ${measured.soak.slopeMbPerMin} MB/min (> 2.0 MB/min)`,
        );
    }

    const report = {
        comparison,
        failures,
        installer,
        measured,
        recordedAt: new Date().toISOString(),
    };

    const outPath = path.join(cwd, 'tmp', 'parity', 'resources-report.json');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2));

    console.log(
        JSON.stringify(
            {
                comparison,
                failures,
                installer,
                soak: measured.soak
                    ? {
                          durationSec: measured.soak.durationSec,
                          passed: measured.soak.passed,
                          slopeMbPerMin: measured.soak.slopeMbPerMin,
                      }
                    : null,
            },
            null,
            2,
        ),
    );

    process.exit(failures.length > 0 ? 1 : 0);
}

function parseArgs(argv) {
    const opts = {
        baselineDir: 'docs/parity-baseline',
        compareBaseline: false,
        durationSec: 4,
        fromParityReport: '',
        installerDir: 'dist/windows',
        maxInstallerMb: 20,
        minMemReductionPct: 30,
        soakSeconds: 0,
        tauriBin: '',
    };
    for (const arg of argv) {
        if (arg === '--compare-baseline') opts.compareBaseline = true;
        else if (arg === '--allow-bundled-cjk') opts.maxInstallerMb = 35;
        else if (arg.startsWith('--baseline-dir=')) opts.baselineDir = arg.split('=')[1];
        else if (arg.startsWith('--installer-dir=')) opts.installerDir = arg.split('=')[1];
        else if (arg.startsWith('--max-installer-mb='))
            opts.maxInstallerMb = Number(arg.split('=')[1]) || 20;
        else if (arg.startsWith('--min-mem-reduction-pct='))
            opts.minMemReductionPct = Number(arg.split('=')[1]) || 30;
        else if (arg.startsWith('--duration=')) opts.durationSec = Number(arg.split('=')[1]) || 4;
        else if (arg.startsWith('--soak-seconds='))
            opts.soakSeconds = Number(arg.split('=')[1]) || 0;
        else if (arg.startsWith('--tauri-bin=')) opts.tauriBin = arg.split('=')[1];
        else if (arg.startsWith('--from-parity-report=')) opts.fromParityReport = arg.split('=')[1];
    }
    return opts;
}

main().catch((error) => {
    console.error('[verify-resources] Fatal error:', error);
    process.exit(1);
});
