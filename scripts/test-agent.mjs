/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { runCargo, runProcess, stripAnsi, workspace } from './agent-utils.mjs';

const vitestEntry = join(workspace, 'node_modules/vitest/vitest.mjs');
const backendHeadlessFiles = [
    'test/main/features/core/backend/client.integration.ts',
    'test/main/features/core/backend/storage.integration.ts',
    'test/main/features/core/backend/services.integration.ts',
];

/** Build the Rust desktop-core backend before integration tests. */
async function buildBackend() {
    return runCargo('build', ['--manifest-path', 'Cargo.toml', '--package', 'music-desktop-core']);
}

/** Format failed test suites and assertions from a Vitest JSON report. */
function formatVitestErrors(reportPath, fallbackOutput) {
    let emptySuites = false;

    if (existsSync(reportPath)) {
        try {
            const report = JSON.parse(readFileSync(reportPath, 'utf8'));
            const sections = [];

            for (const suite of report.testResults ?? []) {
                const file = suite.name ? relative(workspace, suite.name) : '<unknown>';
                const failedAssertions = (suite.assertionResults ?? []).filter(
                    (item) => item.status === 'failed',
                );

                if (failedAssertions.length > 0) {
                    for (const item of failedAssertions) {
                        const line = item.location?.line ? `:${item.location.line}` : '';
                        const title = item.fullName || item.title || '<unnamed test>';
                        const messages = (item.failureMessages ?? [])
                            .map((msg) => stripAnsi(msg).trim())
                            .filter(Boolean)
                            .join('\n');
                        sections.push(`FAIL ${file}${line}\n  ${title}\n${messages}`);
                    }
                } else if (suite.status === 'failed' && suite.message) {
                    sections.push(`FAIL ${file}\n${stripAnsi(suite.message).trim()}`);
                }
            }

            if (sections.length > 0) {
                return sections.join('\n\n');
            }
            emptySuites = (report.numTotalTestSuites ?? 0) === 0;
        } catch {
            // Fall through to raw output when JSON report is incomplete.
        }
    }

    const cleanedFallback = stripAnsi(fallbackOutput)
        .split(/\r?\n/)
        .filter((line) => !line.startsWith('JSON report written to '))
        .join('\n')
        .trim();

    if (cleanedFallback) {
        return cleanedFallback;
    }

    return emptySuites ? 'No matching test files found.' : '';
}

/** Execute the requested test mode and return overall success. */
async function main() {
    const rawArgs = process.argv.slice(2);
    const knownModes = new Set(['all', 'backend', 'backend:headless', 'rust', 'unit']);
    const mode = knownModes.has(rawArgs[0]) ? rawArgs[0] : 'unit';
    const forwarded = (knownModes.has(rawArgs[0]) ? rawArgs.slice(1) : rawArgs).filter(
        (arg, index) => !(index === 0 && arg === '--'),
    );

    if (mode === 'unit') {
        return runVitest(forwarded);
    }

    if (mode === 'rust') {
        const rustArgs = forwarded.some((arg) => arg === '-p' || arg === '--package')
            ? forwarded
            : ['--workspace', ...forwarded];
        return runCargo('test', rustArgs);
    }

    if (mode === 'backend:headless' || mode === 'backend') {
        const built = await buildBackend();
        if (!built) {
            return false;
        }
        const targets =
            forwarded.length > 0
                ? forwarded
                : mode === 'backend:headless'
                  ? backendHeadlessFiles
                  : [];
        return runVitest(['--config', 'vitest.backend.config.ts', ...targets]);
    }

    if (mode === 'all') {
        const unitOk = await runVitest([]);
        const rustOk = await runCargo('test', ['--workspace']);
        const backendBuilt = await buildBackend();
        const backendOk = backendBuilt
            ? await runVitest(['--config', 'vitest.backend.config.ts', ...backendHeadlessFiles])
            : false;
        return unitOk && rustOk && backendOk;
    }

    return false;
}

/** Run Vitest and print only error details when it fails. */
async function runVitest(extraArgs) {
    const reportPath = join(tmpdir(), `hibiki-vitest-${randomUUID()}.json`);
    const args = [
        vitestEntry,
        'run',
        '--silent',
        '--reporter=json',
        `--outputFile=${reportPath}`,
        ...extraArgs,
    ];

    try {
        const result = await runProcess(process.execPath, args);
        if (result.code === 0) {
            return true;
        }

        const fallback = [result.stderr, result.stdout].filter(Boolean).join('\n');
        const message = formatVitestErrors(reportPath, fallback);
        if (message) {
            process.stderr.write(`${message}\n`);
        }
        return false;
    } finally {
        rmSync(reportPath, { force: true });
    }
}

const ok = await main();
process.exit(ok ? 0 : 1);
