import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function extractVars(value: string): string[] {
    return Array.from(value.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g))
        .map((m) => m[1])
        .sort();
}

function flatten(
    obj: Record<string, unknown>,
    prefix = '',
    out: Record<string, string> = {},
): Record<string, string> {
    for (const [k, v] of Object.entries(obj)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            flatten(v as Record<string, unknown>, key, out);
        } else {
            out[key] = String(v);
        }
    }
    return out;
}

describe('i18n locale parity (en.json <-> zh-Hans.json)', () => {
    const enRaw = JSON.parse(
        readFileSync(resolve(process.cwd(), 'frontend/i18n/locales/en.json'), 'utf8'),
    ) as Record<string, unknown>;
    const zhRaw = JSON.parse(
        readFileSync(resolve(process.cwd(), 'frontend/i18n/locales/zh-Hans.json'), 'utf8'),
    ) as Record<string, unknown>;

    const en = flatten(enRaw);
    const zh = flatten(zhRaw);

    it('contains all non-CLDR-singular en.json keys in zh-Hans.json', () => {
        // CLDR zh-Hans uses _other for counted plurals (entity.*_one is English-only),
        // while context keys like player.repeat_one ARE active in zh-Hans.
        const missing = Object.keys(en).filter((key) => {
            if (key in zh) return false;
            if (key === 'player.repeat_other') return false;
            if (key.endsWith('_one') && key !== 'player.repeat_one') return false;
            return true;
        });
        expect(missing).toEqual([]);
    });

    it('matches interpolation placeholders across en.json and zh-Hans.json', () => {
        const mismatches: string[] = [];
        for (const [key, enVal] of Object.entries(en)) {
            if (!(key in zh)) continue;
            const enVars = extractVars(enVal);
            const zhVars = extractVars(zh[key]);
            if (enVars.join(',') !== zhVars.join(',')) {
                mismatches.push(`${key}: en=[${enVars.join(',')}] vs zh=[${zhVars.join(',')}]`);
            }
        }
        expect(mismatches).toEqual([]);
    });

    it('guards against duplicate zh-Hans genre labels and stale/mistranslated copy', () => {
        const genreLabels = new Map<string, string[]>();
        for (const [key, val] of Object.entries(zh)) {
            if (!key.startsWith('genre.')) continue;
            const list = genreLabels.get(val) ?? [];
            list.push(key);
            genreLabels.set(val, list);
        }
        const duplicates = Array.from(genreLabels.entries()).filter(([, keys]) => keys.length > 1);
        expect(duplicates).toEqual([]);

        expect(en['genreUi.emptyDescription']).not.toContain('Discogs-EffNet');
        expect(zh['genreUi.emptyDescription']).not.toContain('Discogs-EffNet');
        for (const locale of [en, zh]) {
            expect(locale['setting.replayGainFallback']).toBeUndefined();
            expect(locale['setting.replayGainFallback_description']).toBeUndefined();
        }
    });
});
