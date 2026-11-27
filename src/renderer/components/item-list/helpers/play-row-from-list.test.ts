import { describe, expect, it, vi } from 'vitest';

import { playSongFromItemListControl } from './play-row-from-list';

import { Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

const makeSong = (id: string) => ({ id, name: `Song ${id}` }) as Song;

describe('playSongFromItemListControl', () => {
    it('queues the full loaded song list on Play.SHUFFLE even when singleSongOnly is true', () => {
        const addToQueueByData = vi.fn();
        const songs = [makeSong('s-1'), makeSong('s-2'), makeSong('s-3')];

        playSongFromItemListControl({
            index: 0,
            internalState: { getData: () => songs } as any,
            item: songs[0],
            meta: { playType: Play.SHUFFLE, singleSongOnly: true },
            player: { addToQueueByData },
        });

        expect(addToQueueByData).toHaveBeenCalledTimes(1);
        expect(addToQueueByData).toHaveBeenCalledWith(songs, Play.SHUFFLE, 's-1');
    });

    it('queues only the single song on Play.NOW when singleSongOnly is true', () => {
        const addToQueueByData = vi.fn();
        const songs = [makeSong('s-1'), makeSong('s-2'), makeSong('s-3')];

        playSongFromItemListControl({
            index: 0,
            internalState: { getData: () => songs } as any,
            item: songs[1],
            meta: { playType: Play.NOW, singleSongOnly: true },
            player: { addToQueueByData },
        });

        expect(addToQueueByData).toHaveBeenCalledTimes(1);
        expect(addToQueueByData).toHaveBeenCalledWith([songs[1]], Play.NOW, 's-2');
    });
});
