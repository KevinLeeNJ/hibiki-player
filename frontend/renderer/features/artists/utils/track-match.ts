const OST_SUFFIX_RE = /\s*[-－–—]\s*《[^》]*》.*$/;
const DASH_SUBTITLE_RE =
    /\s*[-－–—]\s*(?:动画|电影|电视剧|网剧|游戏|主题曲|片头曲|片尾曲|插曲|推广曲|宣传曲|概念曲|原声|ost|mv|live|现场|纯享|伴奏|remix|cover|remaster).*$/i;
const PAREN_TAG_RE = /[（(【[]([^（）()【\]]*)[）)】\]]/g;
const FEAT_INNER_RE = /^\s*(?:featuring|feat|ft)\b/i;
const PREFIX_SEP_RE = /^[\s\-－–—:：([{（【《]/;

export interface MatchableTrack {
    discNumber?: null | number;
    durationMs?: null | number;
    title?: null | string;
    trackNumber?: null | number;
}

export function coreSongTitle(raw?: null | string): string {
    const base = stripSongSubtitle(raw);
    const normalized = normalizeKey(base);
    return normalized || normalizeKey(raw);
}

export function isSameTrack(
    a: MatchableTrack,
    b: MatchableTrack,
    options?: {
        ignoreDuplicateTrackNumbers?: boolean;
        sameAlbum?: boolean;
    },
): boolean {
    const titleA = a.title ?? '';
    const titleB = b.title ?? '';
    const coreA = coreSongTitle(titleA);
    const coreB = coreSongTitle(titleB);

    if (coreA && coreB && coreA === coreB) {
        return true;
    }

    const durA = a.durationMs && a.durationMs > 0 ? a.durationMs : 0;
    const durB = b.durationMs && b.durationMs > 0 ? b.durationMs : 0;
    const durationDiff = durA > 0 && durB > 0 ? Math.abs(durA - durB) : null;

    if (coreA && coreB && durationDiff !== null && durationDiff <= 5_000) {
        const [shorter, longer, longerRaw] =
            coreA.length <= coreB.length ? [coreA, coreB, titleB] : [coreB, coreA, titleA];
        if (shorter.length >= 2 && longer.startsWith(shorter)) {
            const ratio = shorter.length / longer.length;
            const trimmedRaw = longerRaw.trim();
            const hasSeparatorAfterPrefix =
                trimmedRaw.length > shorter.length &&
                PREFIX_SEP_RE.test(trimmedRaw.slice(shorter.length));
            if (ratio >= 0.4 || hasSeparatorAfterPrefix) {
                return true;
            }
        }
        // Also check raw normalized prefix in case punctuation differs (e.g. "孤勇者-《...》").
        const normA = normalizeKey(titleA);
        const normB = normalizeKey(titleB);
        if (normA && normB) {
            const [sRaw, lRaw] = normA.length <= normB.length ? [normA, normB] : [normB, normA];
            if (sRaw.length >= 2 && lRaw.startsWith(sRaw)) {
                return true;
            }
        }
    }

    if (
        options?.sameAlbum &&
        !options.ignoreDuplicateTrackNumbers &&
        durationDiff !== null &&
        durationDiff <= 3_000
    ) {
        const discA = a.discNumber && a.discNumber > 0 ? a.discNumber : 1;
        const discB = b.discNumber && b.discNumber > 0 ? b.discNumber : 1;
        const numA = a.trackNumber && a.trackNumber > 0 ? a.trackNumber : 0;
        const numB = b.trackNumber && b.trackNumber > 0 ? b.trackNumber : 0;
        if (discA === discB && numA > 0 && numA === numB) {
            return true;
        }
    }

    return false;
}

export function stripSongSubtitle(raw?: null | string): string {
    const trimmed = (raw ?? '').trim();
    if (!trimmed) return '';
    const withoutOst = trimmed.replace(OST_SUFFIX_RE, '').replace(DASH_SUBTITLE_RE, '').trim();
    const base = withoutOst || trimmed;
    const withoutParens = base
        .replace(PAREN_TAG_RE, (full, inner: string) => (FEAT_INNER_RE.test(inner) ? full : ' '))
        .replaceAll(/\s+/g, ' ')
        .trim();
    return withoutParens || base;
}

function normalizeKey(raw?: null | string): string {
    if (!raw) return '';
    return raw
        .normalize('NFKC')
        .toLowerCase()
        .replaceAll(/[^\p{L}\p{N}]+/gu, '');
}
