import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

import { BackendFrameDecoder, encodeBackendFrame } from './frame';

import { BACKEND_PROTOCOL_VERSION } from '/@/shared/backend/constants';
import {
    BackendEvent,
    backendEventFrameSchema,
    BackendMethod,
    backendResponseSchema,
    BackendResult,
} from '/@/shared/backend/protocol';

type Pending = {
    method: BackendMethod;
    reject: (error: Error) => void;
    resolve: (result: BackendResult) => void;
    timer: ReturnType<typeof setTimeout>;
};

export class BackendClient {
    get isRunning(): boolean {
        return !this.failure && !this.stopping;
    }
    private child: ChildProcessWithoutNullStreams;
    private closed: Promise<void>;
    private closeListeners = new Set<() => void>();
    private eventListeners = new Set<(event: BackendEvent) => void>();
    private failure: Error | undefined;
    private pending = new Map<string, Pending>();
    private sessionId: string | undefined;
    private shutdown: Promise<void> | undefined;

    private stopping = false;

    private constructor(
        executable: string,
        reportDiagnostic: (message: string) => void,
        private timeoutMs: number,
        env?: NodeJS.ProcessEnv,
    ) {
        this.child = spawn(executable, [], {
            ...(env ? { env: { ...process.env, ...env } } : {}),
            stdio: 'pipe',
            windowsHide: true,
        });
        const decoder = new BackendFrameDecoder();
        const onProcessExit = () => {
            this.child.kill();
        };
        process.once('exit', onProcessExit);

        this.closed = new Promise((resolve) => {
            let resolved = false;
            const settleClosed = () => {
                if (resolved) return;
                resolved = true;
                process.removeListener('exit', onProcessExit);
                resolve();
            };
            this.child.once('close', () => {
                try {
                    decoder.finish();
                    this.fail(new Error('Backend process closed'));
                } catch {
                    this.fail(new Error('Truncated backend response'));
                }
                settleClosed();
            });
            this.child.once('error', () => {
                this.fail(new Error('Backend process failed to start'));
                settleClosed();
            });
        });
        this.child.stdin.on('error', () => this.fail(new Error('Backend input closed')));
        this.child.stdout.on('data', (chunk: Buffer) => {
            try {
                decoder.push(chunk, (value) => this.receive(value));
            } catch {
                this.fail(new Error('Invalid backend response'));
            }
        });
        // Forward sanitized stderr diagnostics with rate-limiting and URL redaction.
        let stderrBuffer = '';
        let windowStart = Date.now();
        let emittedInWindow = 0;
        this.child.stderr.on('data', (chunk: Buffer) => {
            stderrBuffer += chunk.toString('utf8');
            const lines = stderrBuffer.split(/\r?\n/);
            stderrBuffer = lines.pop() ?? '';
            const now = Date.now();
            if (now - windowStart >= 60_000) {
                windowStart = now;
                emittedInWindow = 0;
            }
            for (const raw of lines) {
                const trimmed = raw.trim();
                if (!trimmed || emittedInWindow >= 20) continue;
                emittedInWindow += 1;
                const sanitized = trimmed
                    .replaceAll(/https?:\/\/[^\s"'<>]+/gi, '[redacted URL]')
                    .slice(0, 200);
                reportDiagnostic(sanitized);
            }
        });
    }

    static async start(
        executable: string,
        reportDiagnostic: (message: string) => void,
        timeoutMs = 15000,
        env?: NodeJS.ProcessEnv,
    ): Promise<BackendClient> {
        const client = new BackendClient(executable, reportDiagnostic, timeoutMs, env);
        try {
            await client.request('hello');
            return client;
        } catch (error) {
            await client.stop();
            throw error;
        }
    }

    onClose(listener: () => void): () => void {
        this.closeListeners.add(listener);
        return () => {
            this.closeListeners.delete(listener);
        };
    }

    onEvent(listener: (event: BackendEvent) => void): () => void {
        this.eventListeners.add(listener);
        return () => {
            this.eventListeners.delete(listener);
        };
    }

    request<M extends BackendMethod>(
        method: M,
        params?: unknown,
        timeoutMs?: number,
    ): Promise<Extract<BackendResult, { method: M }>> {
        if (this.failure || this.stopping) {
            return Promise.reject(this.failure ?? new Error('Backend is stopping'));
        }
        if (this.pending.size >= 256) {
            return Promise.reject(new Error('Backend request limit exceeded'));
        }
        const requestId = randomUUID();
        let frame: Buffer;
        try {
            // An oversized frame must not leave a pending timer that later stops the backend.
            frame = encodeBackendFrame({
                method,
                protocolVersion: BACKEND_PROTOCOL_VERSION,
                requestId,
                ...(params === undefined ? {} : { params }),
            });
        } catch (error) {
            return Promise.reject(error);
        }
        return new Promise((resolve, reject) => {
            const timer = setTimeout(
                () => this.fail(new Error('Backend request timed out')),
                timeoutMs ?? this.timeoutMs,
            );
            this.pending.set(requestId, {
                method,
                reject,
                resolve: resolve as Pending['resolve'],
                timer,
            });
            this.child.stdin.write(frame);
        });
    }

    stop(): Promise<void> {
        this.shutdown ??= this.shutdownProcess();
        return this.shutdown;
    }

    private fail(error: Error): void {
        const firstFailure = this.failure === undefined;
        this.failure ??= error;
        for (const pending of this.pending.values()) {
            clearTimeout(pending.timer);
            pending.reject(this.failure);
        }
        this.pending.clear();
        if (firstFailure) {
            for (const listener of this.closeListeners) {
                listener();
            }
        }
        this.child.kill();
    }

    private receive(value: unknown): void {
        if (typeof value === 'object' && value !== null && 'event' in value) {
            const frame = backendEventFrameSchema.parse(value);
            if (this.sessionId && frame.sessionId !== this.sessionId) {
                throw new Error('Unexpected backend event');
            }
            this.sessionId ??= frame.sessionId;
            for (const listener of this.eventListeners) {
                listener(frame.event);
            }
            return;
        }
        const response = backendResponseSchema.parse(value);
        const pending = this.pending.get(response.requestId);
        if (!pending || (this.sessionId && response.sessionId !== this.sessionId)) {
            throw new Error('Unexpected backend response');
        }
        if ('result' in response && response.result.method !== pending.method) {
            throw new Error('Unexpected backend result');
        }
        this.sessionId ??= response.sessionId;
        this.pending.delete(response.requestId);
        clearTimeout(pending.timer);
        if ('error' in response) {
            pending.reject(new Error(`Backend ${response.error.code}: ${response.error.message}`));
        } else {
            pending.resolve(response.result);
        }
    }

    private async shutdownProcess(): Promise<void> {
        const shutdown = this.failure ? Promise.resolve() : this.request('shutdown');
        this.stopping = true;
        try {
            await shutdown;
        } finally {
            this.child.stdin.end();
            const timer = setTimeout(() => this.child.kill(), 1000);
            await this.closed;
            clearTimeout(timer);
        }
    }
}
