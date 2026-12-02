import { JapaneseLyricsOp, KUROMOJI_WORKER_IDLE_MS, KuromojiWorkerClient } from './furigana-worker';

import { LyricTextToken, RomajiToken } from '/@/shared/lyrics/text-token';

type NativeJapaneseLyricsHandler = (
    op: JapaneseLyricsOp,
    text: string,
) => Promise<{ result: unknown; supported: boolean }>;

const KANA_RE = /[\u3040-\u309F\u30A0-\u30FF\u31F0-\u31FF]/;
const JAPANESE_RE =
    /[\u3040-\u309F\u30A0-\u30FF\u31F0-\u31FF\u4E00-\u9FFF\u3400-\u4DBF\u3005\u3007]/;

let nativeHandler: NativeJapaneseLyricsHandler | null = null;
let workerClient: KuromojiWorkerClient | null = null;
let kuroshiroInstance: any = null;
let initPromise: null | Promise<void> = null;
let idleTimer: null | ReturnType<typeof setTimeout> = null;
let kuroshiroUtils: null | {
    kanaToRomaji: (kana: string) => string;
    patchTokens: (tokens: any[]) => any[];
} = null;

export const registerNativeJapaneseLyrics = (handler: NativeJapaneseLyricsHandler): void => {
    nativeHandler = handler;
};

export const disposeFuriganaWorker = async (): Promise<void> => {
    if (workerClient) {
        await workerClient.dispose();
    }
};

const hasKana = (text: string): boolean => KANA_RE.test(text);
const hasJapanese = (text: string): boolean => JAPANESE_RE.test(text);

const isNodeRuntime = (): boolean =>
    typeof document === 'undefined' &&
    typeof process !== 'undefined' &&
    Boolean(process.versions?.node);

const getWorkerClient = (): KuromojiWorkerClient => {
    workerClient ??= new KuromojiWorkerClient(KUROMOJI_WORKER_IDLE_MS);
    return workerClient;
};

const scheduleBrowserKuroshiroDispose = (): void => {
    if (idleTimer !== null) {
        clearTimeout(idleTimer);
    }
    idleTimer = setTimeout(() => {
        idleTimer = null;
        kuroshiroInstance = null;
    }, KUROMOJI_WORKER_IDLE_MS);
};

const getDictionaryPath = (): string | undefined => {
    if (typeof document === 'undefined') {
        return undefined;
    }

    return new URL('./assets/kuromoji/', document.baseURI).href;
};

const getBrowserKuroshiro = async () => {
    if (initPromise) {
        await initPromise;
        scheduleBrowserKuroshiroDispose();
        return kuroshiroInstance;
    }

    if (kuroshiroInstance) {
        scheduleBrowserKuroshiroDispose();
        return kuroshiroInstance;
    }

    const [{ default: Kuroshiro }, { default: KuromojiAnalyzer }, utilMod] = await Promise.all([
        import('kuroshiro'),
        import('kuroshiro-analyzer-kuromoji'),
        import('kuroshiro/lib/util'),
    ]);

    kuroshiroUtils = {
        kanaToRomaji: utilMod.kanaToRomaji,
        patchTokens: utilMod.patchTokens,
    };

    const KuroshiroClass = (Kuroshiro as any).default || Kuroshiro;
    const AnalyzerClass = (KuromojiAnalyzer as any).default || KuromojiAnalyzer;
    const dictionaryPath = getDictionaryPath();
    const analyzer = dictionaryPath
        ? new AnalyzerClass({ dictPath: dictionaryPath })
        : new AnalyzerClass();

    const instance = new KuroshiroClass();
    kuroshiroInstance = instance;
    initPromise = instance
        .init(analyzer)
        .then(() => {
            initPromise = null;
        })
        .catch((error: unknown) => {
            if (kuroshiroInstance === instance) {
                kuroshiroInstance = null;
            }
            initPromise = null;
            throw error;
        });
    await initPromise;
    scheduleBrowserKuroshiroDispose();

    return kuroshiroInstance;
};

async function tryNative<T>(op: JapaneseLyricsOp, text: string): Promise<T | undefined> {
    if (!nativeHandler) return undefined;
    try {
        const response = await nativeHandler(op, text);
        if (response.supported) {
            return response.result as T;
        }
    } catch {
        // Fall through to lazy Kuromoji worker if sidecar is unavailable.
    }
    return undefined;
}

export const convertFurigana = async (text: string): Promise<string> => {
    if (typeof text !== 'string' || !text || !hasKana(text)) {
        return text;
    }

    const native = await tryNative<string>('convertFurigana', text);
    if (native !== undefined) return native;

    try {
        if (isNodeRuntime()) {
            return await getWorkerClient().run<string>('convertFurigana', text);
        }
        const kuroshiro = await getBrowserKuroshiro();
        return await kuroshiro.convert(text, { mode: 'furigana', to: 'hiragana' });
    } catch (e) {
        console.error('Furigana conversion error: ', e);
        return text;
    }
};

export const convertFuriganaFragment = async (text: string): Promise<string> => {
    if (typeof text !== 'string' || !text || !hasJapanese(text)) {
        return text;
    }

    const native = await tryNative<string>('convertFuriganaFragment', text);
    if (native !== undefined) return native;

    try {
        if (isNodeRuntime()) {
            return await getWorkerClient().run<string>('convertFuriganaFragment', text);
        }
        const kuroshiro = await getBrowserKuroshiro();
        return await kuroshiro.convert(text, { mode: 'furigana', to: 'hiragana' });
    } catch (e) {
        console.error('Furigana fragment conversion error: ', e);
        return text;
    }
};

export const convertRomaji = async (text: string): Promise<string> => {
    if (typeof text !== 'string' || !text || !hasKana(text)) {
        return '';
    }

    const native = await tryNative<string>('convertRomaji', text);
    if (native !== undefined) return native;

    try {
        if (isNodeRuntime()) {
            return await getWorkerClient().run<string>('convertRomaji', text);
        }
        const kuroshiro = await getBrowserKuroshiro();
        return await kuroshiro.convert(text, { mode: 'spaced', to: 'romaji' });
    } catch (e) {
        console.error('Romaji conversion error: ', e);
        return '';
    }
};

export const parseLyricsTextTokens = async (text: string): Promise<LyricTextToken[]> => {
    if (typeof text !== 'string' || !text || !hasJapanese(text)) {
        return [];
    }

    const native = await tryNative<LyricTextToken[]>('parseLyricsTextTokens', text);
    if (native !== undefined) return native;

    try {
        if (isNodeRuntime()) {
            return await getWorkerClient().run<LyricTextToken[]>('parseLyricsTextTokens', text);
        }
        const kuroshiro = await getBrowserKuroshiro();
        const rawTokens = await kuroshiro._analyzer.parse(text);
        const tokens = kuroshiroUtils ? kuroshiroUtils.patchTokens(rawTokens) : rawTokens;

        let cursor = 0;

        return tokens.map((token: { surface_form: string }) => {
            const surface = token.surface_form;
            const startChar = cursor;
            cursor += surface.length;

            return {
                endChar: cursor,
                startChar,
                text: surface,
            };
        });
    } catch (e) {
        console.error('Lyrics token parse error: ', e);
        return [];
    }
};

export const convertRomajiTokens = async (text: string): Promise<RomajiToken[]> => {
    if (typeof text !== 'string' || !text || !hasKana(text)) {
        return [];
    }

    const native = await tryNative<RomajiToken[]>('convertRomajiTokens', text);
    if (native !== undefined) return native;

    try {
        if (isNodeRuntime()) {
            return await getWorkerClient().run<RomajiToken[]>('convertRomajiTokens', text);
        }
        const kuroshiro = await getBrowserKuroshiro();
        const rawTokens = await kuroshiro._analyzer.parse(text);
        const tokens = kuroshiroUtils ? kuroshiroUtils.patchTokens(rawTokens) : rawTokens;

        let cursor = 0;

        return tokens.map(
            (token: { pronunciation?: string; reading: string; surface_form: string }) => {
                const surface = token.surface_form;
                const startChar = cursor;
                cursor += surface.length;

                const romaji =
                    hasJapanese(surface) && kuroshiroUtils
                        ? kuroshiroUtils.kanaToRomaji(token.pronunciation || token.reading)
                        : surface;

                return {
                    endChar: cursor,
                    romaji,
                    startChar,
                    text: surface,
                };
            },
        );
    } catch (e) {
        console.error('Romaji token conversion error: ', e);
        return [];
    }
};
