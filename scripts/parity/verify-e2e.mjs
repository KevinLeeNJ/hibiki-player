/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLocalMusicFixture } from './local-music-fixture.mjs';
import { startMockSubsonicServer } from './mock-subsonic-server.mjs';
import {
    analyzePngNonBlank,
    comparePngBuffers,
    findFreePort,
    terminateProcessTree,
} from './parity-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_VERSION = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'),
).version;

export async function runVerifyE2e(argv = process.argv.slice(2)) {
    const opts = parseArgs(argv);
    const cwd = process.cwd();
    const parityRoot = path.join(cwd, 'tmp', 'parity');
    fs.mkdirSync(parityRoot, { recursive: true });
    const stamp = Date.now();
    const profileDir = path.join(parityRoot, `profile-e2e-${process.platform}-${stamp}`);
    const driverPath = path.join(parityRoot, `e2e-driver-${stamp}.js`);

    const defaultBin =
        process.platform === 'win32'
            ? path.join(cwd, 'target', 'debug', 'hibiki.exe')
            : path.join(cwd, 'target', 'debug', 'hibiki');
    const binPath = opts.tauriBin ? path.resolve(cwd, opts.tauriBin) : defaultBin;
    if (!fs.existsSync(binPath)) {
        throw new Error(
            `Debug Tauri binary not found at ${binPath}. Build it first with: cargo build -p hibiki --locked`,
        );
    }

    const preWebkitPids = listWebkitXpcPids();
    const mockServer = await startMockSubsonicServer();
    const coordPort = await findFreePort();
    const remoteTestPort = await findFreePort();

    const report = {
        consoleErrors: 0,
        consoleErrorSamples: [],
        cspViolations: 0,
        cspViolationSamples: [],
        functional: {},
        mockServerStats: null,
        only: opts.only,
        platform: process.platform,
        probes: null,
        skipProbes: opts.skipProbes,
        timestamp: new Date().toISOString(),
    };

    let appChild = null;
    let resolveDone = null;
    const donePromise = new Promise((resolve) => {
        resolveDone = resolve;
    });

    const server = http.createServer(async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
        if (req.method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return;
        }
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};

        if (req.url === '/error') {
            if (body.kind === 'csp') {
                report.cspViolations += 1;
                report.cspViolationSamples.push(body);
            } else {
                report.consoleErrors += 1;
                report.consoleErrorSamples.push(body);
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            return;
        }
        if (req.url === '/log') {
            process.stdout.write(`[e2e] stage=${body.stage} url=${body.url}\n`);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            return;
        }
        if (req.url === '/step') {
            report.functional[body.key] = {
                detail: body.detail,
                durationMs: body.durationMs ?? 0,
                passed: Boolean(body.passed),
            };
            process.stdout.write(
                `[e2e] ${body.passed ? 'PASS' : 'FAIL'} ${body.key} (${body.durationMs ?? 0}ms): ${body.detail}\n`,
            );
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            return;
        }
        if (req.url === '/analyze-canvas') {
            const b1 = Buffer.from(body.frame1Base64, 'base64');
            const b2 = Buffer.from(body.frame2Base64, 'base64');
            if (process.env.HIBIKI_PARITY_SAVE_CANVAS_DIR) {
                fs.mkdirSync(process.env.HIBIKI_PARITY_SAVE_CANVAS_DIR, { recursive: true });
                fs.writeFileSync(
                    path.join(process.env.HIBIKI_PARITY_SAVE_CANVAS_DIR, `${body.name}-f1.png`),
                    b1,
                );
                fs.writeFileSync(
                    path.join(process.env.HIBIKI_PARITY_SAVE_CANVAS_DIR, `${body.name}-f2.png`),
                    b2,
                );
            }
            const stats1 = analyzePngNonBlank(b1);
            const stats2 = analyzePngNonBlank(b2);
            const delta = comparePngBuffers(b1, b2);
            const result = {
                frame1: stats1,
                frame2: stats2,
                frameDeltaPercent: delta.diffPercent,
                frameDeltaPixels: delta.diffPixels,
                nonBlank: stats1.nonBlackRatio > 0.02 || stats2.nonBlackRatio > 0.02,
                visible: true,
            };
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
            return;
        }
        if (req.url === '/sample-memory') {
            const extraPids = [...listWebkitXpcPids()].filter((p) => !preWebkitPids.has(p));
            const sample = sampleProcessMemory(cwd, appChild.pid, extraPids);
            const extraLabel =
                process.platform === 'darwin' ? ` (webkitXpc=${extraPids.length})` : '';
            process.stdout.write(
                `[e2e] memory(${body.phase}): avg=${sample.avgPrivateWorkingSetMb} MB, procs=${sample.avgProcessCount}${extraLabel}\n`,
            );
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(sample));
            return;
        }
        if (req.url === '/check-remote') {
            const result = await checkRemoteHttp(Number(body.port) || remoteTestPort);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(result));
            return;
        }
        if (req.url === '/probes') {
            report.probes = body;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            return;
        }
        if (req.url === '/done') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            resolveDone(body);
            return;
        }
        res.writeHead(404);
        res.end();
    });

    await new Promise((resolve) => server.listen(coordPort, '127.0.0.1', resolve));
    fs.mkdirSync(profileDir, { recursive: true });
    const localLibraryDir = createLocalMusicFixture(profileDir);
    const driverJs = bundleDriverScript({
        appVersion: APP_VERSION,
        coordUrl: `http://127.0.0.1:${coordPort}`,
        localLibraryDir,
        mockUrl: mockServer.url,
        only: opts.only,
        platform: process.platform,
        remoteTestPort,
        skipProbes: opts.skipProbes,
    });
    fs.writeFileSync(driverPath, driverJs, 'utf8');

    try {
        const childEnv = buildChildEnv(profileDir, driverPath);
        appChild = spawn(binPath, [], {
            cwd,
            env: childEnv,
            stdio: ['ignore', 'pipe', 'pipe'],
        });

        const timeout = setTimeout(
            () => resolveDone({ fatal: `Timed out after ${opts.timeoutSec}s` }),
            opts.timeoutSec * 1000,
        );
        const outcome = await donePromise;
        clearTimeout(timeout);

        const entries = Object.values(report.functional);
        report.functionalPassed = entries.filter((e) => e.passed).length;
        report.functionalTotal = entries.length;
        report.mockServerStats = mockServer.getStats();
        report.outcome = outcome;

        const outPath = opts.reportPath
            ? path.resolve(cwd, opts.reportPath)
            : path.join(parityRoot, 'e2e-report.json');
        fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
        if (process.platform === 'darwin' && !opts.reportPath) {
            fs.writeFileSync(
                path.join(parityRoot, 'macos-report.json'),
                `${JSON.stringify(report, null, 2)}\n`,
                'utf8',
            );
        } else if (process.platform === 'win32' && !opts.reportPath) {
            fs.writeFileSync(
                path.join(parityRoot, 'windows-report.json'),
                `${JSON.stringify(report, null, 2)}\n`,
                'utf8',
            );
        }

        const probesRequired = Boolean(report.functional.visualizersAndProbes);
        const probesOk =
            !probesRequired ||
            (Boolean(report.probes?.amllWaapiActive) &&
                Boolean(report.probes?.amllBackgroundNonBlank) &&
                Boolean(report.probes?.butterchurnNonBlank) &&
                Boolean(report.probes?.webglContextLeakCheck?.passed));

        const ok =
            !outcome?.fatal &&
            report.functionalTotal > 0 &&
            report.functionalPassed === report.functionalTotal &&
            report.consoleErrors === 0 &&
            report.cspViolations === 0 &&
            probesOk;

        process.stdout.write(
            `\n[e2e] Summary: ${report.functionalPassed}/${report.functionalTotal} passed | consoleErrors=${report.consoleErrors} | cspViolations=${report.cspViolations} | probesOk=${probesOk}\n`,
        );
        process.stdout.write(`[e2e] Report written to ${outPath}\n`);
        if (!ok) {
            const failedKeys = Object.entries(report.functional)
                .filter(([, v]) => !v.passed)
                .map(([k, v]) => `  - ${k}: ${v.detail}`);
            if (failedKeys.length > 0) {
                process.stderr.write(`[e2e] Failed steps:\n${failedKeys.join('\n')}\n`);
            }
            if (report.consoleErrorSamples.length > 0) {
                process.stderr.write(
                    `[e2e] Console/Page errors:\n${JSON.stringify(report.consoleErrorSamples, null, 2)}\n`,
                );
            }
            if (outcome?.fatal) {
                process.stderr.write(`[e2e] Fatal: ${outcome.fatal}\n`);
            }
            process.exitCode = 1;
        }
    } finally {
        await terminateProcessTree(appChild);
        appChild?.stdout?.destroy();
        appChild?.stderr?.destroy();
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
        await mockServer.close();
        fs.rmSync(driverPath, { force: true });
        try {
            fs.rmSync(profileDir, { force: true, maxRetries: 5, recursive: true, retryDelay: 200 });
        } catch {
            // Ignore transient file-lock cleanup errors
        }
    }
}

function buildChildEnv(profileDir, driverPath) {
    const env = { ...process.env };
    for (const key of [
        'HTTP_PROXY',
        'HTTPS_PROXY',
        'ALL_PROXY',
        'http_proxy',
        'https_proxy',
        'all_proxy',
    ]) {
        delete env[key];
    }
    env.HIBIKI_PARITY_SCRIPT = driverPath;
    env.HIBIKI_USER_DATA_DIR = profileDir;
    env.NO_PROXY = '127.0.0.1,localhost';
    if (process.platform === 'win32') {
        env.WEBVIEW2_USER_DATA_FOLDER = path.join(profileDir, 'webview2');
        env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--autoplay-policy=no-user-gesture-required';
    }
    return env;
}

function bundleDriverScript(config) {
    const scenariosDir = path.join(__dirname, 'e2e-scenarios');
    const files = fs
        .readdirSync(scenariosDir)
        .filter((f) => f.endsWith('.js'))
        .sort();
    const parts = files.map((file) => {
        const src = fs.readFileSync(path.join(scenariosDir, file), 'utf8');
        return `// === ${file} ===\n${src}`;
    });
    return `(() => {
  if (window !== window.top) return;
  if (window.__hibikiE2eStarted) return;
  window.__hibikiE2eStarted = true;
  const CONFIG = ${JSON.stringify(config)};
  const E2E = {};
${parts.join('\n\n')}
})();\n`;
}

function checkRemoteHttp(port) {
    return new Promise((resolve) => {
        const req = http.get(`http://127.0.0.1:${port}/`, { timeout: 3000 }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                const body = Buffer.concat(chunks).toString('utf8');
                const ok =
                    res.statusCode === 200 &&
                    (body.includes('<!doctype html') ||
                        body.includes('<!DOCTYPE html') ||
                        body.includes('<html'));
                resolve({ bytes: body.length, ok, statusCode: res.statusCode });
            });
        });
        req.on('error', (err) => resolve({ error: err.message, ok: false }));
        req.on('timeout', () => {
            req.destroy();
            resolve({ error: 'timeout', ok: false });
        });
    });
}

function listWebkitXpcPids() {
    if (process.platform !== 'darwin') return new Set();
    const res = spawnSync('ps', ['-axo', 'pid=,args='], { encoding: 'utf8' });
    const pids = new Set();
    if (res.status !== 0) return pids;
    for (const line of res.stdout.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.toLowerCase().includes('com.apple.webkit.')) continue;
        const pid = Number.parseInt(trimmed.split(/\s+/, 1)[0], 10);
        if (Number.isFinite(pid)) pids.add(pid);
    }
    return pids;
}

function parseArgs(argv) {
    const opts = {
        only: [],
        reportPath: '',
        skipProbes: false,
        tauriBin: '',
        timeoutSec: 240,
    };
    for (const arg of argv) {
        if (arg === '--skip-probes' || arg === '--fast') {
            opts.skipProbes = true;
        } else if (arg.startsWith('--only=')) {
            opts.only = arg
                .slice('--only='.length)
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
        } else if (arg.startsWith('--tauri-bin=')) {
            opts.tauriBin = arg.slice('--tauri-bin='.length);
        } else if (arg.startsWith('--timeout=')) {
            opts.timeoutSec = Number.parseInt(arg.slice('--timeout='.length), 10) || 240;
        } else if (arg.startsWith('--report=')) {
            opts.reportPath = arg.slice('--report='.length);
        }
    }
    return opts;
}

function sampleProcessMemory(cwd, pid, extraPids = []) {
    const installerDir =
        process.platform === 'darwin'
            ? 'dist/macos/arm64'
            : process.platform === 'win32'
              ? 'dist/windows'
              : 'dist/linux';
    const args = [
        path.join(cwd, 'scripts', 'monitor-app.py'),
        '--pid',
        String(pid),
        '-d',
        '4',
        '-i',
        '1',
        '--installer-dir',
        installerDir,
        '--json',
    ];
    if (extraPids.length > 0 && process.platform === 'darwin') {
        args.push('--extra-pids', extraPids.join(','));
    }
    const candidates =
        process.platform === 'win32'
            ? [
                  ['python', []],
                  ['py', ['-3']],
              ]
            : [['python3', []]];
    let res = { status: 1, stderr: 'No python interpreter found', stdout: '' };
    for (const [cmd, prefix] of candidates) {
        const attempt = spawnSync(cmd, [...prefix, ...args], {
            cwd,
            encoding: 'utf8',
            timeout: 30_000,
        });
        if (!attempt.error && attempt.status === 0) {
            res = attempt;
            break;
        }
        res = attempt;
    }
    if (res.status !== 0) {
        return { error: (res.stderr || res.stdout || 'monitor-app.py failed').trim() };
    }
    try {
        return JSON.parse(res.stdout.trim());
    } catch (error) {
        return { error: String(error), raw: res.stdout };
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    runVerifyE2e()
        .then(() => {
            process.exit(process.exitCode ?? 0);
        })
        .catch((err) => {
            console.error('[e2e] Fatal:', err);
            process.exit(1);
        });
}
