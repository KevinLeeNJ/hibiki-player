import { LyricTextToken, RomajiToken } from '/@/shared/lyrics/text-token';

const KANA_RE = /[\u3040-\u309F\u30A0-\u30FF\u31F0-\u31FF]/;
const JAPANESE_RE =
    /[\u3040-\u309F\u30A0-\u30FF\u31F0-\u31FF\u4E00-\u9FFF\u3400-\u4DBF\u3005\u3007]/;
const IDLE_DISPOSE_MS = 60_000;

let kuroshiroInstance: any = null;
let initPromise: null | Promise<void> = null;
let idleTimer: null | ReturnType<typeof setTimeout> = null;
let kuroshiroUtils: null | {
    kanaToRomaji: (kana: string) => string;
    patchTokens: (tokens: any[]) => any[];
} = null;

const hasKana = (text: string): boolean => KANA_RE.test(text);
const hasJapanese = (text: string): boolean => JAPANESE_RE.test(text);

export async function convertFurigana(text: string): Promise<string> {
    if (typeof text !== 'string' || !text || !hasKana(text)) return text;
    try {
        const kuroshiro = await getBrowserKuroshiro();
        return await kuroshiro.convert(text, { mode: 'furigana', to: 'hiragana' });
    } catch {
        return text;
    }
}

export async function convertFuriganaFragment(text: string): Promise<string> {
    if (typeof text !== 'string' || !text || !hasJapanese(text)) return text;
    try {
        const kuroshiro = await getBrowserKuroshiro();
        return await kuroshiro.convert(text, { mode: 'furigana', to: 'hiragana' });
    } catch {
        return text;
    }
}

export async function convertRomaji(text: string): Promise<string> {
    if (typeof text !== 'string' || !text || !hasKana(text)) return '';
    try {
        const kuroshiro = await getBrowserKuroshiro();
        return await kuroshiro.convert(text, { mode: 'spaced', to: 'romaji' });
    } catch {
        return '';
    }
}

export async function convertRomajiTokens(text: string): Promise<RomajiToken[]> {
    if (typeof text !== 'string' || !text || !hasKana(text)) return [];
    try {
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
                return { endChar: cursor, romaji, startChar, text: surface };
            },
        );
    } catch {
        return [];
    }
}

export async function parseLyricsTextTokens(text: string): Promise<LyricTextToken[]> {
    if (typeof text !== 'string' || !text || !hasJapanese(text)) return [];
    try {
        const kuroshiro = await getBrowserKuroshiro();
        const rawTokens = await kuroshiro._analyzer.parse(text);
        const tokens = kuroshiroUtils ? kuroshiroUtils.patchTokens(rawTokens) : rawTokens;
        let cursor = 0;
        return tokens.map((token: { surface_form: string }) => {
            const surface = token.surface_form;
            const startChar = cursor;
            cursor += surface.length;
            return { endChar: cursor, startChar, text: surface };
        });
    } catch {
        return [];
    }
}

async function getBrowserKuroshiro() {
    if (initPromise) {
        await initPromise;
        scheduleDispose();
        return kuroshiroInstance;
    }
    if (kuroshiroInstance) {
        scheduleDispose();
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
    const dictPath =
        typeof document === 'undefined'
            ? undefined
            : new URL('./assets/kuromoji/', document.baseURI).href;
    const analyzer = dictPath ? new AnalyzerClass({ dictPath }) : new AnalyzerClass();
    const instance = new KuroshiroClass();
    kuroshiroInstance = instance;
    initPromise = instance
        .init(analyzer)
        .then(() => {
            initPromise = null;
        })
        .catch((error: unknown) => {
            if (kuroshiroInstance === instance) kuroshiroInstance = null;
            initPromise = null;
            throw error;
        });
    await initPromise;
    scheduleDispose();
    return kuroshiroInstance;
}

function scheduleDispose(): void {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
        idleTimer = null;
        kuroshiroInstance = null;
    }, IDLE_DISPOSE_MS);
}
