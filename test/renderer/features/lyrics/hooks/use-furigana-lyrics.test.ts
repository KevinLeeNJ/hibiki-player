import { describe, expect, it, vi } from 'vitest';

vi.mock('/@/lyrics-conversion-api', () => ({}));

import { getLyricsQueryKeyToken } from '/@/renderer/features/lyrics/hooks/use-furigana-lyrics';
import { SynchronizedLyrics } from '/@/shared/types/domain-types';

describe('getLyricsQueryKeyToken', () => {
    it('returns null for null or undefined lyrics', () => {
        expect(getLyricsQueryKeyToken(null)).toBeNull();
        expect(getLyricsQueryKeyToken(undefined)).toBeNull();
    });

    it('returns identical tokens for matching strings and distinct tokens for different strings', () => {
        const a = getLyricsQueryKeyToken('Line 1\nLine 2');
        const b = getLyricsQueryKeyToken('Line 1\nLine 2');
        const c = getLyricsQueryKeyToken('Line 1\nLine 3');

        expect(a).toBeTruthy();
        expect(a).toBe(b);
        expect(a).not.toBe(c);
    });

    it('caches array tokens by reference and distinguishes changed timestamps or text', () => {
        const synced: SynchronizedLyrics = [
            { startMs: 0, text: 'First' },
            { startMs: 2500, text: 'Second' },
        ];

        const firstCall = getLyricsQueryKeyToken(synced);
        const secondCall = getLyricsQueryKeyToken(synced);
        const clonedSameContent = getLyricsQueryKeyToken([
            { startMs: 0, text: 'First' },
            { startMs: 2500, text: 'Second' },
        ]);
        const changedTime = getLyricsQueryKeyToken([
            { startMs: 0, text: 'First' },
            { startMs: 2600, text: 'Second' },
        ]);

        expect(firstCall).toBeTruthy();
        expect(firstCall).toBe(secondCall);
        expect(firstCall).toBe(clonedSameContent);
        expect(firstCall).not.toBe(changedTime);
    });
});
