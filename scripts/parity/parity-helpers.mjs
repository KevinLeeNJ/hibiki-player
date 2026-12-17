/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

const require = createRequire(import.meta.url);

export function analyzePngNonBlank(pngBuffer) {
    const png = PNG.sync.read(pngBuffer);
    const totalPixels = png.width * png.height;
    let nonBlackPixels = 0;
    let colorVarianceSum = 0;
    const sampleStep = Math.max(1, Math.floor(totalPixels / 12000));
    let sampled = 0;

    for (let i = 0; i < totalPixels; i += sampleStep) {
        const idx = i * 4;
        const r = png.data[idx];
        const g = png.data[idx + 1];
        const b = png.data[idx + 2];
        const a = png.data[idx + 3];
        sampled += 1;
        if (a > 10 && r + g + b > 24) {
            nonBlackPixels += 1;
        }
        colorVarianceSum += Math.abs(r - g) + Math.abs(g - b) + Math.abs(r - b);
    }

    const nonBlackRatio = sampled > 0 ? nonBlackPixels / sampled : 0;
    return {
        avgColorSpread: sampled > 0 ? Number((colorVarianceSum / sampled).toFixed(2)) : 0,
        height: png.height,
        nonBlackRatio: Number(nonBlackRatio.toFixed(4)),
        width: png.width,
    };
}

export function comparePngBuffers(bufA, bufB) {
    const imgA = PNG.sync.read(bufA);
    const imgB = PNG.sync.read(bufB);
    if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
        return {
            diffPercent: 100,
            diffPixels: imgA.width * imgA.height,
            totalPixels: imgA.width * imgA.height,
        };
    }
    const totalPixels = imgA.width * imgA.height;
    const diffPixels = pixelmatch(imgA.data, imgB.data, null, imgA.width, imgA.height, {
        threshold: 0.1,
    });
    return {
        diffPercent: Number(((diffPixels / Math.max(1, totalPixels)) * 100).toFixed(4)),
        diffPixels,
        totalPixels,
    };
}

export function comparePngFiles(baselinePath, currentPath, diffPath) {
    const imgA = PNG.sync.read(fs.readFileSync(baselinePath));
    const imgB = PNG.sync.read(fs.readFileSync(currentPath));

    if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
        return {
            diffPercent: 100,
            diffPixels: imgA.width * imgA.height,
            height: imgB.height,
            passed: false,
            reason: `Dimension mismatch: baseline ${imgA.width}x${imgA.height} vs current ${imgB.width}x${imgB.height}`,
            totalPixels: imgA.width * imgA.height,
            width: imgB.width,
        };
    }

    const diff = new PNG({ height: imgA.height, width: imgA.width });
    const totalPixels = imgA.width * imgA.height;
    const diffPixels = pixelmatch(imgA.data, imgB.data, diff.data, imgA.width, imgA.height, {
        threshold: 0.12,
    });
    const diffPercent = Number(((diffPixels / Math.max(1, totalPixels)) * 100).toFixed(4));
    if (diffPath && diffPixels > 0) {
        fs.mkdirSync(path.dirname(diffPath), { recursive: true });
        fs.writeFileSync(diffPath, PNG.sync.write(diff));
    }

    return {
        diffPercent,
        diffPixels,
        height: imgA.height,
        passed: diffPercent < 1.5,
        totalPixels,
        width: imgA.width,
    };
}

export function findFreePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.unref();
        srv.on('error', reject);
        srv.listen(0, '127.0.0.1', () => {
            const addr = srv.address();
            const port = typeof addr === 'object' && addr ? addr.port : 0;
            srv.close(() => resolve(port));
        });
    });
}

export function launchDesktopRuntime({ cdpPort, cwd, runtime, tauriBin, userDataDir }) {
    fs.mkdirSync(userDataDir, { recursive: true });

    if (runtime === 'electron') {
        const electronBinary = require('electron');
        const env = { ...process.env, NODE_ENV: 'production' };
        delete env.ELECTRON_RENDERER_URL;
        delete env.ELECTRON_RUN_AS_NODE;

        const args = [
            '.',
            `--remote-debugging-port=${cdpPort}`,
            `--user-data-dir=${userDataDir}`,
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding',
            '--autoplay-policy=no-user-gesture-required',
        ];

        const child = spawn(electronBinary, args, {
            cwd,
            env,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        return child;
    }

    if (runtime === 'tauri') {
        const binPath = tauriBin || path.join(cwd, 'target', 'release', 'hibiki.exe');
        if (!fs.existsSync(binPath)) {
            throw new Error(`Tauri binary not found at ${binPath}. Pass --tauri-bin=<path>.`);
        }

        const env = {
            ...process.env,
            HIBIKI_USER_DATA_DIR: userDataDir,
            WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdpPort} --autoplay-policy=no-user-gesture-required`,
            WEBVIEW2_USER_DATA_FOLDER: path.join(userDataDir, 'webview2'),
        };

        const child = spawn(binPath, [], {
            cwd,
            env,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        return child;
    }

    throw new Error(`Unsupported runtime: ${runtime}`);
}

export async function measureRafFps(page, durationMs = 5000) {
    return page.evaluate(
        (ms) =>
            new Promise((resolve) => {
                let frames = 0;
                const start = performance.now();
                function step(now) {
                    frames += 1;
                    if (now - start >= ms) {
                        const elapsed = now - start;
                        resolve({
                            durationMs: Math.round(elapsed),
                            fps: Number(((frames * 1000) / Math.max(1, elapsed)).toFixed(2)),
                            frames,
                        });
                        return;
                    }
                    requestAnimationFrame(step);
                }
                requestAnimationFrame(step);
            }),
        durationMs,
    );
}

export async function probeAmllWaapi(page, sampleDelayMs = 700) {
    const collect = () =>
        page.evaluate(() => {
            const anims = document.getAnimations({ subtree: true });
            const matched = [];
            let sumCurrentTime = 0;
            for (const anim of anims) {
                const id = anim.id || '';
                if (
                    id.startsWith('fade-word-') ||
                    id === 'float-word' ||
                    id.startsWith('emphasize-word-')
                ) {
                    const ct = Number(anim.currentTime ?? 0);
                    if (Number.isFinite(ct)) sumCurrentTime += ct;
                    matched.push({
                        currentTime: ct,
                        id,
                        playState: anim.playState,
                    });
                }
            }
            return {
                matchedCount: matched.length,
                samples: matched.slice(0, 80),
                sumCurrentTime: Number(sumCurrentTime.toFixed(2)),
                totalAnimations: anims.length,
            };
        });

    const first = await collect();
    await page.waitForTimeout(sampleDelayMs);
    const second = await collect();

    let advancedCount = 0;
    const minLen = Math.min(first.samples.length, second.samples.length);
    for (let i = 0; i < minLen; i += 1) {
        if (second.samples[i].currentTime > first.samples[i].currentTime) {
            advancedCount += 1;
        }
    }

    const timelineAdvanced = advancedCount > 0 || second.sumCurrentTime > first.sumCurrentTime;
    const anyNonZero = second.samples.some((s) => s.currentTime > 0);
    const active = second.matchedCount > 0 && (timelineAdvanced || anyNonZero);

    return {
        active,
        advancedCount,
        firstMatchedCount: first.matchedCount,
        firstSumCurrentTime: first.sumCurrentTime,
        secondMatchedCount: second.matchedCount,
        secondSumCurrentTime: second.sumCurrentTime,
        totalAnimations: second.totalAnimations,
    };
}

export async function probeCanvasRendering(page, selector, waitBetweenMs = 450) {
    const locator = page.locator(selector).first();
    const visible = await locator.isVisible().catch(() => false);
    if (!visible) {
        return { frameDeltaPixels: 0, nonBlank: false, visible: false };
    }

    const box = await locator.boundingBox();
    if (!box || box.width < 16 || box.height < 16) {
        return { frameDeltaPixels: 0, nonBlank: false, visible: false };
    }

    const frame1 = await locator.screenshot({ animations: 'allow' });
    await page.waitForTimeout(waitBetweenMs);
    const frame2 = await locator.screenshot({ animations: 'allow' });

    const stats1 = analyzePngNonBlank(frame1);
    const stats2 = analyzePngNonBlank(frame2);
    const delta = comparePngBuffers(frame1, frame2);

    return {
        frame1: stats1,
        frame2: stats2,
        frameDeltaPercent: delta.diffPercent,
        frameDeltaPixels: delta.diffPixels,
        nonBlank: stats1.nonBlackRatio > 0.02 || stats2.nonBlackRatio > 0.02,
        visible: true,
    };
}

export function sampleResourceMetrics({
    cwd,
    durationSec = 4,
    installerDir = 'dist/windows',
    pid,
}) {
    const scriptPath = path.join(cwd, 'scripts', 'monitor-app.py');
    const res = spawnSync(
        'python',
        [
            scriptPath,
            '--pid',
            String(pid),
            '-d',
            String(durationSec),
            '-i',
            '1',
            '--installer-dir',
            installerDir,
            '--json',
        ],
        { cwd, encoding: 'utf8', timeout: (durationSec + 20) * 1000 },
    );

    if (res.status !== 0) {
        return { error: (res.stderr || res.stdout || 'monitor-app.py failed').trim() };
    }

    try {
        return JSON.parse(res.stdout.trim());
    } catch (error) {
        return { error: `Failed to parse monitor output: ${String(error)}`, raw: res.stdout };
    }
}

export async function terminateProcessTree(child) {
    if (!child || child.exitCode !== null) {
        return;
    }

    if (process.platform === 'win32' && child.pid) {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        return;
    }

    child.kill('SIGTERM');
    await new Promise((resolve) => {
        const timer = setTimeout(() => {
            try {
                child.kill('SIGKILL');
            } catch {
                // Ignore already exited
            }
            resolve();
        }, 3000);
        child.once('exit', () => {
            clearTimeout(timer);
            resolve();
        });
    });
}

export async function waitForCdpEndpoint(port, timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs;
    const url = `http://127.0.0.1:${port}/json/version`;
    while (Date.now() < deadline) {
        try {
            const res = await fetch(url);
            if (res.ok) {
                return await res.json();
            }
        } catch {
            // Retry until deadline
        }
        await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`Timed out waiting for CDP endpoint on port ${port}`);
}
