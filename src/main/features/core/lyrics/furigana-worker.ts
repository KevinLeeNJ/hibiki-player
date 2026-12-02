import type { Worker } from 'node:worker_threads';

export type JapaneseLyricsOp =
    | 'convertFurigana'
    | 'convertFuriganaFragment'
    | 'convertRomaji'
    | 'convertRomajiTokens'
    | 'parseLyricsTextTokens';

export const KUROMOJI_WORKER_IDLE_MS = 60_000;

interface PendingRequest {
    reject: (error: Error) => void;
    resolve: (result: unknown) => void;
}

interface WorkerResponse {
    error?: string;
    id: number;
    result?: unknown;
}

const KUROMOJI_WORKER_SCRIPT = `
const { parentPort, workerData } = require('node:worker_threads');
const { createRequire } = require('node:module');

const req =
    workerData && typeof workerData.baseUrl === 'string' && workerData.baseUrl.startsWith('file:')
        ? createRequire(workerData.baseUrl)
        : require;

const JAPANESE_RE = /[\\u3040-\\u309F\\u30A0-\\u30FF\\u31F0-\\u31FF\\u4E00-\\u9FFF\\u3400-\\u4DBF\\u3005\\u3007]/;

let initPromise = null;
let kuroshiro = null;
let utils = null;

async function ensureKuroshiro() {
    if (kuroshiro) return kuroshiro;
    if (!initPromise) {
        initPromise = (async () => {
            const KuroshiroMod = req('kuroshiro');
            const AnalyzerMod = req('kuroshiro-analyzer-kuromoji');
            const utilMod = req('kuroshiro/lib/util');
            utils = {
                kanaToRomaji: utilMod.kanaToRomaji,
                patchTokens: utilMod.patchTokens,
            };
            const KuroshiroClass = KuroshiroMod.default || KuroshiroMod;
            const AnalyzerClass = AnalyzerMod.default || AnalyzerMod;
            const instance = new KuroshiroClass();
            await instance.init(new AnalyzerClass());
            kuroshiro = instance;
        })().catch((err) => {
            initPromise = null;
            kuroshiro = null;
            throw err;
        });
    }
    await initPromise;
    return kuroshiro;
}

async function execute(op, text) {
    const instance = await ensureKuroshiro();
    switch (op) {
        case 'convertFurigana':
        case 'convertFuriganaFragment':
            return await instance.convert(text, { mode: 'furigana', to: 'hiragana' });
        case 'convertRomaji':
            return await instance.convert(text, { mode: 'spaced', to: 'romaji' });
        case 'parseLyricsTextTokens': {
            const rawTokens = await instance._analyzer.parse(text);
            const tokens = utils ? utils.patchTokens(rawTokens) : rawTokens;
            let cursor = 0;
            return tokens.map((token) => {
                const surface = token.surface_form;
                const startChar = cursor;
                cursor += surface.length;
                return { endChar: cursor, startChar, text: surface };
            });
        }
        case 'convertRomajiTokens': {
            const rawTokens = await instance._analyzer.parse(text);
            const tokens = utils ? utils.patchTokens(rawTokens) : rawTokens;
            let cursor = 0;
            return tokens.map((token) => {
                const surface = token.surface_form;
                const startChar = cursor;
                cursor += surface.length;
                const romaji =
                    JAPANESE_RE.test(surface) && utils
                        ? utils.kanaToRomaji(token.pronunciation || token.reading)
                        : surface;
                return { endChar: cursor, romaji, startChar, text: surface };
            });
        }
        default:
            throw new Error('Unsupported Japanese lyrics op: ' + op);
    }
}

parentPort.on('message', async (message) => {
    const { id, op, text } = message;
    try {
        const result = await execute(op, text);
        parentPort.postMessage({ id, result });
    } catch (error) {
        parentPort.postMessage({
            error: error instanceof Error ? error.message : String(error),
            id,
        });
    }
});
`;

export class KuromojiWorkerClient {
    private idleTimer: null | ReturnType<typeof setTimeout> = null;
    private nextId = 1;
    private pending = new Map<number, PendingRequest>();
    private worker: null | Worker = null;
    private workerInit: null | Promise<Worker> = null;

    constructor(private readonly idleMs = KUROMOJI_WORKER_IDLE_MS) {}

    async dispose(): Promise<void> {
        this.clearIdleTimer();
        const active = this.worker;
        this.worker = null;
        this.workerInit = null;
        this.rejectAll(new Error('Kuromoji worker terminated'));
        if (active) {
            await active.terminate();
        }
    }

    isActive(): boolean {
        return this.worker !== null;
    }

    async run<T>(op: JapaneseLyricsOp, text: string): Promise<T> {
        this.clearIdleTimer();
        const worker = await this.ensureWorker();
        const id = this.nextId++;
        return new Promise<T>((resolve, reject) => {
            this.pending.set(id, {
                reject,
                resolve: resolve as (result: unknown) => void,
            });
            worker.postMessage({ id, op, text });
        });
    }

    private clearIdleTimer(): void {
        if (this.idleTimer !== null) {
            clearTimeout(this.idleTimer);
            this.idleTimer = null;
        }
    }

    private async ensureWorker(): Promise<Worker> {
        if (this.worker) return this.worker;
        if (!this.workerInit) {
            this.workerInit = import('node:worker_threads')
                .then(({ Worker: WorkerCtor }) => {
                    const worker = new WorkerCtor(KUROMOJI_WORKER_SCRIPT, {
                        eval: true,
                        workerData: { baseUrl: import.meta.url },
                    });
                    worker.unref();
                    worker.on('message', (message: WorkerResponse) => {
                        const entry = this.pending.get(message.id);
                        if (!entry) return;
                        this.pending.delete(message.id);
                        if (message.error) {
                            entry.reject(new Error(message.error));
                        } else {
                            entry.resolve(message.result);
                        }
                        if (this.pending.size === 0) {
                            this.scheduleIdleDispose();
                        }
                    });
                    worker.on('error', (error: Error) => {
                        if (this.worker === worker) {
                            this.worker = null;
                        }
                        this.clearIdleTimer();
                        this.rejectAll(error);
                    });
                    worker.on('exit', () => {
                        if (this.worker === worker) {
                            this.worker = null;
                        }
                        this.clearIdleTimer();
                        this.rejectAll(new Error('Kuromoji worker exited unexpectedly'));
                    });
                    this.worker = worker;
                    this.workerInit = null;
                    return worker;
                })
                .catch((error: unknown) => {
                    this.workerInit = null;
                    throw error;
                });
        }
        return this.workerInit;
    }

    private rejectAll(error: Error): void {
        for (const entry of this.pending.values()) {
            entry.reject(error);
        }
        this.pending.clear();
    }

    private scheduleIdleDispose(): void {
        this.clearIdleTimer();
        this.idleTimer = setTimeout(() => {
            this.idleTimer = null;
            if (this.pending.size === 0) {
                void this.dispose();
            }
        }, this.idleMs);
        if (typeof this.idleTimer === 'object' && this.idleTimer && 'unref' in this.idleTimer) {
            (this.idleTimer as { unref: () => void }).unref();
        }
    }
}
