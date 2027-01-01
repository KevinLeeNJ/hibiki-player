import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { parseKrc, parseLrc, parseQrc, parseYrc } from '/@/shared/lyrics/index';

interface FixtureLine {
    durMs: number;
    startMs: number;
    words: FixtureWord[];
}

interface FixtureWord {
    durMs: number;
    startMs: number;
    text: string;
}

interface ParityFixtures {
    langs: Record<
        string,
        {
            krc: string;
            krcEncodedBase64: string;
            lines: FixtureLine[];
            lrc: string;
            qrc: string;
            qrcEncryptedHex: string;
            yrc: string;
        }
    >;
}

describe('shared Node/Rust lyrics parity fixtures', () => {
    const raw = readFileSync(
        join(import.meta.dirname, '__fixtures__', 'parity-fixtures.json'),
        'utf8',
    );
    const fixtures = JSON.parse(raw) as ParityFixtures;

    it('parses every shared multilingual format identically to the fixture spec', () => {
        for (const [lang, f] of Object.entries(fixtures.langs)) {
            for (const [kind, parsed] of [
                ['qrc', parseQrc(f.qrc)],
                ['yrc', parseYrc(f.yrc)],
                ['krc', parseKrc(f.krc)],
            ] as const) {
                expect(parsed.lines, `${lang} ${kind}`).toHaveLength(f.lines.length);
                parsed.lines.forEach((line, idx) => {
                    const expected = f.lines[idx];
                    expect(line.startMs).toBe(expected.startMs);
                    expect(line.text).toBe(expected.words.map((w) => w.text).join(''));
                    expect(line.cueLines?.[0]?.words).toEqual(
                        expected.words.map((w) => ({
                            endMs: w.startMs + w.durMs,
                            startMs: w.startMs,
                            text: w.text,
                        })),
                    );
                });
            }

            const lrcParsed = parseLrc(f.lrc);
            expect(lrcParsed.lines).toHaveLength(f.lines.length);
        }
    });
});
