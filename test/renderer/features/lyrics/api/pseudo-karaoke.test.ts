import { describe, expect, it } from 'vitest';

import {
    buildPseudoKaraokeWords,
    tokenizePseudoKaraokeLine,
} from '/@/renderer/features/lyrics/api/pseudo-karaoke';
import { toAmllLyrics } from '/@/renderer/features/lyrics/api/to-amll-lyrics';

describe('pseudo-karaoke', () => {
    it('splits CJK by character and Latin by word while preserving spacing', () => {
        expect(tokenizePseudoKaraokeLine('你好世界')).toEqual(['你', '好', '世', '界']);
        expect(tokenizePseudoKaraokeLine('Hello world 夜晚')).toEqual([
            'Hello ',
            'world ',
            '夜',
            '晚',
        ]);
    });

    it('distributes duration across tokens monotonically and caps long instrumental gaps', () => {
        const words = buildPseudoKaraokeWords('你好世界', 1000, 30000);
        expect(words).toHaveLength(4);
        expect(words[0].startTime).toBe(1000);
        expect(words[3].endTime).toBeLessThan(10000);
        for (let i = 1; i < words.length; i += 1) {
            expect(words[i].startTime).toBe(words[i - 1].endTime);
            expect(words[i].endTime).toBeGreaterThanOrEqual(words[i].startTime);
        }
    });

    it('enables pseudo-karaoke by default on plain LRC and respects pseudoKaraoke: false', () => {
        const lyrics = [
            { startMs: 1000, text: '春风吹过' },
            { startMs: 5000, text: 'Next' },
        ];
        const enabled = toAmllLyrics({ lyrics });
        expect(enabled[0].words).toHaveLength(4);
        expect(enabled[0].words.map((w) => w.word).join('')).toBe('春风吹过');

        const disabled = toAmllLyrics({ lyrics, pseudoKaraoke: false });
        expect(disabled[0].words).toHaveLength(1);
        expect(disabled[0].words[0].word).toBe('春风吹过');
    });

    it('filters out empty bracket placeholder lines like [] and 【】', () => {
        const lines = toAmllLyrics({
            lyrics: [
                { startMs: 1000, text: '[]' },
                { startMs: 2000, text: ' [ ] ' },
                { startMs: 3000, text: '【】' },
                { startMs: 4000, text: '真实歌词' },
            ],
        });
        expect(lines).toHaveLength(1);
        expect(lines[0].words.map((w) => w.word).join('')).toBe('真实歌词');
    });
});
