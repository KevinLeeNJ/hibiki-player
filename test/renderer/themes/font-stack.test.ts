import { describe, expect, it } from 'vitest';

import {
    buildContentFontFamily,
    getCjkFallbackStack,
    resolveBuiltInFontPrimary,
} from '/@/renderer/themes/font-stack';

describe('font-stack', () => {
    it('resolves System UI to native macOS/Windows system sans stack', () => {
        expect(resolveBuiltInFontPrimary('System UI')).toContain('-apple-system');
        expect(resolveBuiltInFontPrimary('System UI')).toContain("'Segoe UI'");
        expect(resolveBuiltInFontPrimary('Inter')).toBe('Inter');
        expect(resolveBuiltInFontPrimary('Poppins')).toBe('Poppins');
    });

    it('never injects legacy Noto Sans JP ahead of regional CJK fonts', () => {
        const scStack = buildContentFontFamily('Inter', 'zh-Hans');
        expect(scStack).not.toContain('"Noto Sans JP"');
        expect(scStack).not.toContain("'Noto Sans JP',");
        expect(scStack.indexOf("'PingFang SC'")).toBeLessThan(scStack.indexOf("'Hiragino Sans'"));
        expect(scStack.indexOf("'Microsoft YaHei UI'")).toBeLessThan(
            scStack.indexOf("'Yu Gothic UI'"),
        );
    });

    it('orders CJK fallbacks according to the active UI language', () => {
        const tc = getCjkFallbackStack('zh-Hant');
        expect(tc.indexOf("'PingFang TC'")).toBeLessThan(tc.indexOf("'PingFang SC'"));

        const ja = getCjkFallbackStack('ja');
        expect(ja.indexOf("'Hiragino Sans'")).toBeLessThan(ja.indexOf("'PingFang SC'"));

        const ko = getCjkFallbackStack('ko');
        expect(ko.indexOf("'Apple SD Gothic Neo'")).toBeLessThan(ko.indexOf("'PingFang SC'"));
    });
});
