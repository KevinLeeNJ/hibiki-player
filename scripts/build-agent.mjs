/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { join } from 'node:path';

import { runCargo, runProcess, stripAnsi, workspace } from './agent-utils.mjs';

const electronViteEntry = join(workspace, 'node_modules/electron-vite/bin/electron-vite.js');
const viteEntry = join(workspace, 'node_modules/vite/bin/vite.js');

const VITE_NOISE_PATTERNS = [
    /^vite v\d/,
    /^transforming \(/,
    /^rendering chunks \(/,
    /^computing gzip size/,
    /^✓ /,
    /^Generated an empty chunk:/,
    /^\[plugin vite:reporter\]$/,
    /^\(!\) .+ is dynamically imported by .+ dynamic import will not move module into another chunk\.$/,
    /^(?:\.\.\/)*(?:out|dist)\/\S+\s+[\d,.]+\s+(?:B|kB|MB)(?:\s+\|\s+gzip:\s+[\d,.]+\s+(?:B|kB|MB))?$/,
];

/** Extract actionable build errors from Vite / electron-vite output. */
function formatViteErrors(stdout, stderr) {
    const combined = stripAnsi([stderr, stdout].filter(Boolean).join('\n'));
    const lines = combined.split(/\r?\n/);
    const kept = [];
    let inChunkSizeWarning = false;

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) {
            inChunkSizeWarning = false;
            continue;
        }
        if (trimmed.startsWith('(!) Some chunks are larger than ')) {
            inChunkSizeWarning = true;
            continue;
        }
        if (inChunkSizeWarning) {
            if (trimmed.startsWith('- ')) {
                continue;
            }
            inChunkSizeWarning = false;
        }
        if (VITE_NOISE_PATTERNS.some((pattern) => pattern.test(trimmed))) {
            continue;
        }
        kept.push(line);
    }

    const filtered = kept.join('\n').trim();
    return filtered || combined.trim();
}

/** Execute the requested build mode and return overall success. */
async function main() {
    const rawArgs = process.argv.slice(2);
    const knownModes = new Set(['all', 'backend', 'electron', 'remote', 'tauri', 'web']);
    const mode = knownModes.has(rawArgs[0]) ? rawArgs[0] : 'all';
    const forwarded = (knownModes.has(rawArgs[0]) ? rawArgs.slice(1) : rawArgs).filter(
        (arg, index) => !(index === 0 && arg === '--'),
    );

    if (mode === 'electron') {
        const nodeOptions = withMaxOldSpaceSize(process.env.NODE_OPTIONS, 4096);
        return runViteBuild(electronViteEntry, forwarded, { NODE_OPTIONS: nodeOptions });
    }

    if (mode === 'remote') {
        return runViteBuild(viteEntry, ['--config', 'remote.vite.config.ts', ...forwarded]);
    }

    if (mode === 'web') {
        return runViteBuild(viteEntry, ['--config', 'web.vite.config.ts', ...forwarded]);
    }

    if (mode === 'backend') {
        return runCargo('build', [
            '--manifest-path',
            'Cargo.toml',
            '--package',
            'music-desktop-core',
            ...forwarded,
        ]);
    }

    if (mode === 'tauri') {
        const nodeOptions = withMaxOldSpaceSize(process.env.NODE_OPTIONS, 4096);
        const rendererOk = await runViteBuild(viteEntry, ['--config', 'tauri.vite.config.ts'], {
            NODE_OPTIONS: nodeOptions,
        });
        if (!rendererOk) {
            return false;
        }
        const remoteOk = await runViteBuild(viteEntry, ['--config', 'remote.vite.config.ts']);
        if (!remoteOk) {
            return false;
        }
        return runCargo('build', [
            '--manifest-path',
            'Cargo.toml',
            '--package',
            'hibiki',
            '--release',
            ...forwarded,
        ]);
    }

    if (mode === 'all') {
        const nodeOptions = withMaxOldSpaceSize(process.env.NODE_OPTIONS, 4096);
        const electronOk = await runViteBuild(electronViteEntry, [], {
            NODE_OPTIONS: nodeOptions,
        });
        const remoteOk = electronOk
            ? await runViteBuild(viteEntry, ['--config', 'remote.vite.config.ts'])
            : false;
        return electronOk && remoteOk;
    }

    return false;
}

/** Run Vite or electron-vite and print only errors on failure. */
async function runViteBuild(entry, args, extraEnv = {}) {
    const result = await runProcess(process.execPath, [entry, 'build', ...args], extraEnv);
    if (result.code === 0) {
        return true;
    }

    const message = formatViteErrors(result.stdout, result.stderr);
    if (message) {
        process.stderr.write(`${message}\n`);
    }
    return false;
}

/** Ensure NODE_OPTIONS includes a 4 GB heap limit for electron-vite builds. */
function withMaxOldSpaceSize(existing, megabytes) {
    if (!existing) {
        return `--max-old-space-size=${megabytes}`;
    }
    return existing.includes('--max-old-space-size')
        ? existing
        : `${existing} --max-old-space-size=${megabytes}`;
}

const ok = await main();
process.exit(ok ? 0 : 1);
