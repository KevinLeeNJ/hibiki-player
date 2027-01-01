const SYSTEM_UI_FONT_PRIMARY =
    "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI Variable', 'Segoe UI'";

const CJK_FALLBACK_SC = [
    "'PingFang SC'",
    "'Hiragino Sans GB'",
    "'Microsoft YaHei UI'",
    "'Microsoft YaHei'",
    "'Noto Sans CJK SC'",
    "'Source Han Sans SC'",
    "'Noto Sans SC Variable'",
    "'Hiragino Sans'",
    "'Yu Gothic UI'",
    "'Apple SD Gothic Neo'",
    "'Malgun Gothic'",
    "'Noto Sans JP Variable'",
    "'Noto Sans KR Variable'",
].join(', ');

const CJK_FALLBACK_TC = [
    "'PingFang TC'",
    "'PingFang HK'",
    "'Microsoft JhengHei UI'",
    "'Microsoft JhengHei'",
    "'Noto Sans CJK TC'",
    "'PingFang SC'",
    "'Microsoft YaHei UI'",
    "'Noto Sans SC Variable'",
    "'Hiragino Sans'",
    "'Apple SD Gothic Neo'",
    "'Noto Sans JP Variable'",
    "'Noto Sans KR Variable'",
].join(', ');

const CJK_FALLBACK_JP = [
    "'Hiragino Sans'",
    "'Hiragino Kaku Gothic ProN'",
    "'Yu Gothic UI'",
    "'Meiryo'",
    "'Noto Sans CJK JP'",
    "'Noto Sans JP Variable'",
    "'PingFang SC'",
    "'Microsoft YaHei UI'",
    "'Apple SD Gothic Neo'",
    "'Noto Sans SC Variable'",
    "'Noto Sans KR Variable'",
].join(', ');

const CJK_FALLBACK_KR = [
    "'Apple SD Gothic Neo'",
    "'Malgun Gothic'",
    "'Noto Sans CJK KR'",
    "'Noto Sans KR Variable'",
    "'PingFang SC'",
    "'Hiragino Sans'",
    "'Noto Sans SC Variable'",
    "'Noto Sans JP Variable'",
].join(', ');

export const resolveBuiltInFontPrimary = (builtIn: string): string => {
    if (builtIn === 'System UI') {
        return SYSTEM_UI_FONT_PRIMARY;
    }

    return builtIn;
};

export const getCjkFallbackStack = (language?: string): string => {
    const normalized = (language || '').trim().toLowerCase().replace(/_/g, '-');

    if (
        normalized === 'zh-hant' ||
        normalized.startsWith('zh-hant-') ||
        normalized === 'zh-tw' ||
        normalized === 'zh-hk' ||
        normalized === 'zh-mo'
    ) {
        return CJK_FALLBACK_TC;
    }

    if (normalized === 'ja' || normalized.startsWith('ja-')) {
        return CJK_FALLBACK_JP;
    }

    if (normalized === 'ko' || normalized.startsWith('ko-')) {
        return CJK_FALLBACK_KR;
    }

    return CJK_FALLBACK_SC;
};

export const buildContentFontFamily = (primary: string, language?: string): string => {
    return `${primary}, ${getCjkFallbackStack(language)}, 'Noto Sans Hebrew', sans-serif`;
};
