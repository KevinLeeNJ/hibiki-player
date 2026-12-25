// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import {
    pickTableColumns,
    SONG_TABLE_COLUMNS,
} from '/@/renderer/components/item-list/item-table-list/default-columns';
import { createListDefaults } from '/@/renderer/store/list-defaults';
import { migrateListColumns } from '/@/renderer/store/list-migrations';
import { SettingsStateSchema } from '/@/renderer/store/settings.store';
import {
    TableColumn as Column,
    ItemListKey as List,
    ListPaginationType,
} from '/@/shared/types/types';

describe('list settings', () => {
    it('round trips through the persisted schema without sharing columns or grid rows', () => {
        const lists = createListDefaults();
        expect(SettingsStateSchema.shape.lists.parse(JSON.parse(JSON.stringify(lists)))).toEqual(
            lists,
        );
        const album = lists[List.ALBUM]!;
        const playlist = lists[List.PLAYLIST_ALBUM]!;
        expect(album).toEqual(playlist);
        album.detail!.columns[0].width = 999;
        album.table.columns[0].width = 999;
        album.grid.rows[0].isEnabled = false;
        expect(playlist).toEqual(createListDefaults()[List.ALBUM]);
        expect(lists[List.SONG]!.pagination).toBe(ListPaginationType.PAGINATED);
        expect(lists[List.PLAYLIST_SONG]!.pagination).toBe(ListPaginationType.INFINITE);
        expect(lists[List.FULL_SCREEN]!.table.enableHeader).toBe(false);
        expect(lists[List.QUEUE_SONG]!.table.enableHeader).toBe(true);
    });

    it('keeps enabled order followed by disabled picks and respects overrides', () => {
        const columns = pickTableColumns({
            alignRightColumns: [Column.TITLE],
            columns: SONG_TABLE_COLUMNS,
            columnWidths: { [Column.TITLE]: 123 },
            enabledColumns: [Column.DURATION, Column.TITLE, Column.IMAGE],
            pickColumns: [Column.USER_RATING, Column.TITLE, Column.DURATION, Column.OWNER],
            pinnedLeftColumns: [Column.TITLE],
        });
        expect(columns.map(({ id, isEnabled }) => [id, isEnabled])).toEqual([
            [Column.DURATION, true],
            [Column.TITLE, true],
            [Column.USER_RATING, false],
        ]);
        expect(columns[1]).toMatchObject({ align: 'end', pinned: 'left', width: 123 });
    });

    it('inserts legacy columns next to their anchors once per list and preserves custom widths', () => {
        const lists = createListDefaults();
        for (const key of [List.SONG, List.PLAYLIST_SONG]) {
            const table = lists[key]!.table;
            table.columns = pickTableColumns({
                columns: SONG_TABLE_COLUMNS,
                enabledColumns: [Column.TITLE_COMBINED, Column.ARTIST, Column.RELEASE_YEAR],
                pickColumns: [Column.TITLE_COMBINED, Column.ARTIST, Column.RELEASE_YEAR],
            });
        }
        migrateListColumns(lists, 20);
        const columns = lists[List.SONG]!.table.columns;
        columns[1].width = 999;
        migrateListColumns(lists, 20);
        expect(columns.map(({ id }) => id)).toEqual([
            Column.TITLE_COMBINED,
            Column.TITLE_ARTIST,
            Column.ARTIST,
            Column.COMPOSER,
            Column.YEAR,
            Column.RELEASE_YEAR,
            Column.ALBUM_GROUP,
            Column.DATE,
        ]);
        expect(columns[1].width).toBe(999);
        expect(lists[List.PLAYLIST_SONG]!.table.columns[1].width).toBe(300);
    });

    it('keeps the v14 audio additions scoped to the historical queue keys', () => {
        const lists = createListDefaults();
        const legacy = structuredClone(lists[List.FULL_SCREEN]!);
        const count = legacy.table.columns.length;
        migrateListColumns({ ...lists, ...{ fullscreen: legacy } }, 14);
        expect(legacy.table.columns.slice(count).map(({ id }) => id)).toEqual([
            Column.BIT_DEPTH,
            Column.SAMPLE_RATE,
        ]);
        expect(lists[List.FULL_SCREEN]!.table.columns).toHaveLength(count);
    });
});
