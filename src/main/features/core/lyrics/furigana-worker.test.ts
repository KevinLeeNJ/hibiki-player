import type { LyricTextToken, RomajiToken } from '/@/shared/lyrics/text-token';

import { afterEach, describe, expect, it } from 'vitest';

import { KuromojiWorkerClient } from './furigana-worker';

describe('KuromojiWorkerClient', () => {
    let client: KuromojiWorkerClient | null = null;

    afterEach(async () => {
        if (client) {
            await client.dispose();
            client = null;
        }
    });

    it('runs Kuromoji furigana/romaji/tokenization in an isolated worker and releases it after idle timeout', async () => {
        client = new KuromojiWorkerClient(120);
        expect(client.isActive()).toBe(false);

        const furigana = await client.run<string>('convertFurigana', '東京の空');
        expect(furigana).toContain('<ruby>');
        expect(client.isActive()).toBe(true);

        const romaji = await client.run<string>('convertRomaji', '東京の空');
        expect(romaji.toLowerCase()).toContain('sora');

        const tokens = await client.run<LyricTextToken[]>('parseLyricsTextTokens', '東京の空');
        expect(tokens.length).toBeGreaterThan(0);
        expect(tokens.map((t) => t.text).join('')).toBe('東京の空');

        const romajiTokens = await client.run<RomajiToken[]>('convertRomajiTokens', '東京の空');
        expect(romajiTokens.length).toBe(tokens.length);

        // Wait past the idle timeout; worker should terminate and release its isolate.
        await new Promise((resolve) => setTimeout(resolve, 250));
        expect(client.isActive()).toBe(false);

        // Subsequent request transparently respawns a fresh worker.
        const respawned = await client.run<string>('convertFurigana', '桜が咲く');
        expect(respawned).toContain('<ruby>');
        expect(client.isActive()).toBe(true);
    }, 20_000);
});
