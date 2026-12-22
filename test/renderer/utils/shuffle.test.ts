import { afterEach, describe, expect, it, vi } from 'vitest';

import { sampleShuffled, shuffleInPlace } from '/@/renderer/utils/shuffle';

describe('shuffle utilities', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('batches crypto.getRandomValues calls when shuffling large arrays', () => {
        const spy = vi.spyOn(crypto, 'getRandomValues');
        const items = Array.from({ length: 1000 }, (_, i) => i);

        const result = shuffleInPlace(items);

        expect(result).toBe(items);
        expect(result).toHaveLength(1000);
        expect(new Set(result).size).toBe(1000);
        expect(spy).toHaveBeenCalledTimes(1);
    });

    it('chunks crypto.getRandomValues safely beyond the 65536-byte WebCrypto limit', () => {
        const spy = vi.spyOn(crypto, 'getRandomValues');
        const size = 20000;
        const items = Array.from({ length: size }, (_, i) => i);

        shuffleInPlace(items);

        expect(items).toHaveLength(size);
        expect(new Set(items).size).toBe(size);
        expect(spy).toHaveBeenCalledTimes(2);
    });

    it('sampleShuffled returns exact unique subset without mutating input', () => {
        const spy = vi.spyOn(crypto, 'getRandomValues');
        const input = Array.from({ length: 5000 }, (_, i) => `s-${i}`);
        const snapshot = input.slice();

        const sampled = sampleShuffled(input, 50);

        expect(sampled).toHaveLength(50);
        expect(new Set(sampled).size).toBe(50);
        expect(input).toEqual(snapshot);
        expect(spy).toHaveBeenCalledTimes(1);
        expect((spy.mock.calls[0][0] as Uint32Array).length).toBe(50);
    });

    it('sampleShuffled handles edge limits cleanly', () => {
        const input = [1, 2, 3];
        expect(sampleShuffled(input, 0)).toEqual([]);
        expect(sampleShuffled(input, -5)).toEqual([]);
        expect(sampleShuffled([], 10)).toEqual([]);

        const all = sampleShuffled(input, 10);
        expect(all).toHaveLength(3);
        expect(new Set(all)).toEqual(new Set([1, 2, 3]));
    });
});
