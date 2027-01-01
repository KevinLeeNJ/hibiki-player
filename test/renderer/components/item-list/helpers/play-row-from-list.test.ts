import { describe, expect, it, vi } from 'vitest';

import {
    playSongFromDefaultListControl,
    playSongFromItemListControl,
} from '/@/renderer/components/item-list/helpers/play-row-from-list';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

const makeSong = (id: string) => ({ _itemType: LibraryItem.SONG, id, name: `Song ${id}` }) as Song;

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

    it('prefers allItems over paginated internalState data on Play.SHUFFLE', () => {
        const addToQueueByData = vi.fn();
        const allSongs = [makeSong('s-1'), makeSong('s-2'), makeSong('s-3'), makeSong('s-4')];
        const pageSongs = allSongs.slice(2, 4);

        playSongFromItemListControl({
            allItems: allSongs,
            index: 0,
            internalState: { getData: () => pageSongs } as any,
            item: pageSongs[0],
            meta: { playType: Play.SHUFFLE, singleSongOnly: true },
            player: { addToQueueByData },
        });

        expect(addToQueueByData).toHaveBeenCalledTimes(1);
        expect(addToQueueByData).toHaveBeenCalledWith(allSongs, Play.SHUFFLE, 's-3');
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

describe('playSongFromDefaultListControl', () => {
    it('starts shuffling loaded songs immediately and fills the full list in the background when more songs exist', () => {
        const addToQueueByData = vi.fn();
        const addToQueueByListQuery = vi.fn().mockResolvedValue(undefined);
        const pageSongs = [makeSong('s-1'), makeSong('s-2')];
        const listQuery = { favorite: true };

        playSongFromDefaultListControl({
            getCurrentSongUniqueId: (songId) => (songId === 's-2' ? 'uid-2' : undefined),
            internalState: { getData: () => pageSongs } as any,
            item: pageSongs[1],
            listQuery,
            meta: { playType: Play.SHUFFLE, singleSongOnly: true },
            player: { addToQueueByData, addToQueueByListQuery },
            serverId: 'srv-1',
            totalItemCount: 250,
        });

        expect(addToQueueByData).toHaveBeenCalledExactlyOnceWith(pageSongs, Play.SHUFFLE, 's-2');
        expect(addToQueueByListQuery).toHaveBeenCalledExactlyOnceWith(
            'srv-1',
            listQuery,
            LibraryItem.SONG,
            Play.SHUFFLE,
            's-2',
            pageSongs[1],
            {
                backgroundFillForUniqueId: 'uid-2',
                totalCount: 250,
            },
        );
    });

    it('shuffles already-loaded songs directly when all matching songs are loaded', () => {
        const addToQueueByData = vi.fn();
        const addToQueueByListQuery = vi.fn().mockResolvedValue(undefined);
        const songs = [makeSong('s-1'), makeSong('s-2')];

        playSongFromDefaultListControl({
            internalState: { getData: () => songs } as any,
            item: songs[0],
            listQuery: { favorite: true },
            meta: { playType: Play.SHUFFLE, singleSongOnly: true },
            player: { addToQueueByData, addToQueueByListQuery },
            serverId: 'srv-1',
            totalItemCount: 2,
        });

        expect(addToQueueByListQuery).not.toHaveBeenCalled();
        expect(addToQueueByData).toHaveBeenCalledExactlyOnceWith(songs, Play.SHUFFLE, 's-1');
    });
});
