// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    clearRemoteCloudSongsCache,
    fetchCloudLibrarySongs,
} from '/@/renderer/features/recommendation/remote-clap-analyzer';

const getSongList = vi.hoisted(() => vi.fn());

vi.mock('/@/renderer/api', () => ({
    api: {
        controller: {
            getSongList,
        },
    },
}));

describe('Batch 2 perf & leak regressions', () => {
    afterEach(() => {
        getSongList.mockReset();
        clearRemoteCloudSongsCache();
    });

    it('deduplicates concurrent and back-to-back fetchCloudLibrarySongs sweeps', async () => {
        getSongList.mockResolvedValue({
            items: [{ id: 's-1', name: 'Song 1' }],
            totalRecordCount: 1,
        });

        const [a, b] = await Promise.all([
            fetchCloudLibrarySongs('srv-1'),
            fetchCloudLibrarySongs('srv-1'),
        ]);
        const c = await fetchCloudLibrarySongs('srv-1');

        expect(getSongList).toHaveBeenCalledTimes(1);
        expect(a).toHaveLength(1);
        expect(b).toBe(a);
        expect(c).toBe(a);
    });

    it('removes 833KB Symbola font, rAF busy-wait in TextScrolling, and observer leak in useNativeScrollPersist', () => {
        const fontsCss = readFileSync(
            resolve(process.cwd(), 'frontend/shared/styles/fonts.css'),
            'utf8',
        );
        expect(fontsCss).not.toContain('Symbola');

        const textScrolling = readFileSync(
            resolve(process.cwd(), 'frontend/shared/components/text-scrolling/text-scrolling.tsx'),
            'utf8',
        );
        expect(textScrolling).not.toContain('requestAnimationFrame(frame)');

        const scrollPersist = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/components/native-scroll-area/use-native-scroll-persist.ts',
            ),
            'utf8',
        );
        expect(scrollPersist).toContain('if (!restored) {\n                    finish();');
    });
});
