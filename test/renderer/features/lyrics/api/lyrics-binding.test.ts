import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    resolveLyricsBinding,
    saveLyricsBinding,
} from '/@/renderer/features/lyrics/api/lyrics-binding';
import { LyricsOverride, QueueSong } from '/@/shared/types/domain-types';

const service = vi.hoisted(() => ({ getLyricsBinding: vi.fn(), setLyricsBinding: vi.fn() }));
const available = vi.hoisted(() => ({ current: true }));
vi.mock('/@/renderer/features/lyrics/api/lyrics-service', () => ({
    buildLyricsScope: (serverId: string, song: { id: string }) => ({ serverId, songId: song.id }),
    getLyricsService: () => (available.current ? service : undefined),
}));
vi.mock('/@/renderer/utils/logger', () => ({ logger: { warn: vi.fn() } }));

const song = { id: 'song' } as QueueSong;
const selection: LyricsOverride = {
    artist: 'Artist',
    id: 'candidate',
    name: 'Song',
    remote: true,
    source: 'KuGou',
};
const chosen = { overrideSelection: selection, selectedOffsetMs: -80 };

beforeEach(() => {
    vi.resetAllMocks();
    available.current = true;
    service.getLyricsBinding.mockResolvedValue(null);
});

describe('resolveLyricsBinding', () => {
    it('restores the stored choice after a restart', async () => {
        service.getLyricsBinding.mockResolvedValue({ offsetMs: -80, selection });
        expect(await resolveLyricsBinding('server', song, undefined)).toEqual({
            ...chosen,
            bindingSaved: true,
        });
    });

    it('imports a choice persisted before bindings had a store', async () => {
        expect(await resolveLyricsBinding('server', song, chosen)).toEqual({
            ...chosen,
            bindingSaved: true,
        });
        expect(service.setLyricsBinding).toHaveBeenCalledWith(
            { serverId: 'server', songId: 'song' },
            { offsetMs: -80, selection },
        );
    });

    it('drops a saved choice that belongs to another account or media revision', async () => {
        const previous = { ...chosen, bindingSaved: true };
        expect(await resolveLyricsBinding('server', song, previous)).toEqual({
            bindingSaved: true,
            overrideSelection: null,
            selectedOffsetMs: null,
        });
    });

    it('retries a pending removal instead of restoring the old choice', async () => {
        service.getLyricsBinding.mockResolvedValue({ offsetMs: null, selection });
        const removed = { bindingSaved: false, overrideSelection: null, selectedOffsetMs: null };
        expect(await resolveLyricsBinding('server', song, removed)).toEqual({
            ...removed,
            bindingSaved: true,
        });
        expect(service.setLyricsBinding).toHaveBeenCalledTimes(1);
    });

    it('keeps the displayed choice when the store cannot be read or does not exist', async () => {
        service.getLyricsBinding.mockRejectedValue(new Error('locked'));
        const previous = { ...chosen, bindingSaved: true };
        expect(await resolveLyricsBinding('server', song, previous)).toEqual(previous);
        available.current = false;
        expect(await resolveLyricsBinding('server', song, previous)).toEqual(chosen);
    });
});

it('reports a failed save so that the change stays pending', async () => {
    service.setLyricsBinding.mockRejectedValue(new Error('locked'));
    expect(await saveLyricsBinding('server', song, chosen)).toBe(false);
});
