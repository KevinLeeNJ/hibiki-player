/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const workspace = fileURLToPath(new URL('../', import.meta.url));

const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');
const CARGO_NOISE_PREFIXES = [
    'Compiling ',
    'Checking ',
    'Finished ',
    'Running ',
    'Fresh ',
    'Blocking ',
];

/** Extract compiler errors and test failure blocks from Cargo output. */
export function formatCargoErrors(stdout, stderr) {
    const lines = stripAnsi([stderr, stdout].filter(Boolean).join('\n')).split(/\r?\n/);
    const blocks = [];
    let state = null;
    let current = [];

    const flush = () => {
        if (current.length > 0) {
            blocks.push(current.join('\n').trimEnd());
            current = [];
        }
    };

    for (const line of lines) {
        if (line.startsWith('---- ') && line.endsWith(' stdout ----')) {
            flush();
            state = 'test';
            current.push(line);
        } else if (state === 'test') {
            if (line === 'failures:' || line.startsWith('test result:')) {
                flush();
                state = null;
            } else {
                current.push(line);
            }
        } else if (/^error(\[[^\]]+\])?:/.test(line)) {
            flush();
            state = 'error';
            current.push(line);
        } else if (state === 'error') {
            if (
                CARGO_NOISE_PREFIXES.some((p) => line.startsWith(p)) ||
                line.startsWith('warning: ')
            ) {
                flush();
                state = null;
            } else {
                current.push(line);
            }
        } else if (line.startsWith('test ') && line.endsWith(' ... FAILED')) {
            blocks.push(line);
        }
    }
    flush();

    if (blocks.length > 0) {
        return blocks.join('\n\n').trim();
    }
    return lines
        .filter((line) => line.trim().length > 0 && !isCargoNoiseLine(line))
        .join('\n')
        .trim();
}

/** Run Cargo subcommand with quiet error-only reporting on failure. */
export async function runCargo(subcommand, extraArgs) {
    const args = [subcommand];
    if (!extraArgs.includes('--locked')) {
        args.push('--locked');
    }
    if (!extraArgs.some((arg) => arg.startsWith('--color'))) {
        args.push('--color=never');
    }
    args.push(...extraArgs);

    const result = await runProcess('cargo', args);
    if (result.code === 0) {
        return true;
    }

    const message = formatCargoErrors(result.stdout, result.stderr);
    if (message) {
        process.stderr.write(`${message}\n`);
    }
    return false;
}

/** Run a subprocess and capture its exit code, stdout, and stderr. */
export function runProcess(command, args, extraEnv = {}) {
    return new Promise((resolve) => {
        const child = spawn(command, args, {
            cwd: workspace,
            env: { ...process.env, ...extraEnv, FORCE_COLOR: '0', NO_COLOR: '1' },
            stdio: ['ignore', 'pipe', 'pipe'],
        });

        let stdout = '';
        let stderr = '';

        child.stdout.on('data', (chunk) => {
            stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk) => {
            stderr += chunk.toString();
        });
        child.on('error', (err) => {
            resolve({ code: 1, stderr: err.message, stdout });
        });
        child.on('close', (code) => {
            resolve({ code: code ?? 1, stderr, stdout });
        });
    });
}

/** Remove ANSI escape codes from CLI output. */
export function stripAnsi(text) {
    return text.replace(ANSI_PATTERN, '');
}

function isCargoNoiseLine(line) {
    return (
        CARGO_NOISE_PREFIXES.some((prefix) => line.startsWith(prefix)) ||
        (line.startsWith('test ') && line.endsWith(' ... ok'))
    );
}
