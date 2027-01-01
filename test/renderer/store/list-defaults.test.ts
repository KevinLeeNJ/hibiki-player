// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import {
    pickTableColumns,
    SONG_TABLE_COLUMNS,
} from '/@/renderer/components/item-list/item-table-list/default-columns';
import { createListDefaults } from '/@/renderer/store/list-defaults';
import { migrateListColumns } from '/@/renderer/store/list-migrations';
import { SettingsStateSchema, useSettingsStore } from '/@/renderer/store/settings.store';
import {
    TableColumn as Column,
    ItemListKey as List,
    ListDisplayType,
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
        album.table.columns[0].width = 999;
        album.grid.rows[0].isEnabled = false;
        expect(playlist).toEqual(createListDefaults()[List.ALBUM]);
        expect(lists[List.SONG]!.pagination).toBe(ListPaginationType.PAGINATED);
        expect(lists[List.PLAYLIST_SONG]!.pagination).toBe(ListPaginationType.INFINITE);
        expect(lists[List.FULL_SCREEN]!.table.enableHeader).toBe(false);
        expect(lists[List.QUEUE_SONG]!.table.enableHeader).toBe(true);
        expect(lists[List.ALBUM]!.table).not.toBeUndefined();
        expect('detail' in lists[List.ALBUM]!).toBe(false);

        const enabledIds = (key: List) =>
            lists[key]!.table.columns.filter((c) => c.isEnabled).map((c) => c.id);
        expect(enabledIds(List.ALBUM_ARTIST)).toEqual([
            Column.ROW_INDEX,
            Column.TITLE_COMBINED,
            Column.USER_FAVORITE,
        ]);
        expect(enabledIds(List.PLAYLIST)).toEqual([
            Column.ROW_INDEX,
            Column.TITLE_COMBINED,
            Column.DURATION,
            Column.SONG_COUNT,
        ]);
        expect(enabledIds(List.SEARCH_SONG)).toEqual([
            Column.ROW_INDEX,
            Column.TITLE_COMBINED,
            Column.ALBUM,
            Column.ONLINE_SOURCE,
            Column.DURATION,
            Column.USER_FAVORITE,
            Column.ONLINE_ACTIONS,
        ]);
        expect(lists[List.GENRE]!.table).toMatchObject({ autoFitColumns: true, size: 'default' });
        expect(lists[List.ALBUM_DETAIL]!.table.size).toBe('default');
    });

    it('migrates v46 detail mode and outdated list defaults in v47', () => {
        const legacy = {
            lists: {
                [List.ALBUM]: {
                    ...createListDefaults()[List.ALBUM]!,
                    detail: { columns: [] },
                    display: 'detail',
                    itemsPerPage: 50,
                },
                [List.ALBUM_ARTIST]: {
                    ...createListDefaults()[List.ALBUM_ARTIST]!,
                    itemsPerPage: 40,
                    table: {
                        ...createListDefaults()[List.ALBUM_ARTIST]!.table,
                        autoFitColumns: false,
                        columns: [
                            {
                                align: 'center',
                                autoSize: false,
                                id: Column.IMAGE,
                                isEnabled: true,
                                pinned: null,
                                width: 70,
                            },
                        ],
                        size: 'compact',
                    },
                },
                [List.GENRE]: {
                    ...createListDefaults()[List.GENRE]!,
                    table: {
                        ...createListDefaults()[List.GENRE]!.table,
                        autoFitColumns: false,
                        size: 'compact',
                    },
                },
            },
        };
        const migrate = useSettingsStore.persist.getOptions().migrate!;
        const migrated = migrate(legacy, 46) as { lists: Record<string, any> };
        expect(migrated.lists[List.ALBUM].display).toBe(ListDisplayType.TABLE);
        expect('detail' in migrated.lists[List.ALBUM]).toBe(false);
        expect(migrated.lists[List.ALBUM].itemsPerPage).toBe(50);
        expect(migrated.lists[List.ALBUM_ARTIST].itemsPerPage).toBe(40);
        expect(migrated.lists[List.ALBUM_ARTIST].table.columns).toEqual(
            createListDefaults()[List.ALBUM_ARTIST]!.table.columns,
        );
        expect(migrated.lists[List.ALBUM_ARTIST].table.size).toBe('default');
        expect(migrated.lists[List.GENRE].table).toMatchObject({
            autoFitColumns: true,
            size: 'default',
        });
        expect(migrated.lists[List.SEARCH_SONG]).toEqual(createListDefaults()[List.SEARCH_SONG]);
    });

    it('strips removed kuwo and migu settings in v48 and enables favorite column on search in v49', () => {
        const legacy = {
            general: { kugou: true, kuwo: true, migu: true, netease: true },
            lists: {
                ...createListDefaults(),
                [List.SEARCH_SONG]: {
                    ...createListDefaults()[List.SEARCH_SONG]!,
                    table: {
                        ...createListDefaults()[List.SEARCH_SONG]!.table,
                        columns: createListDefaults()[List.SEARCH_SONG]!.table.columns.map((c) =>
                            c.id === Column.USER_FAVORITE ? { ...c, isEnabled: false } : c,
                        ),
                    },
                },
            },
            onlineSearch: {
                enabled: true,
                mixIntoLibrary: true,
                platforms: ['wy', 'tx', 'kw', 'kg', 'mg', 'bili'],
            },
        };
        const migrate = useSettingsStore.persist.getOptions().migrate!;
        const migrated = migrate(legacy, 47) as {
            general: Record<string, unknown>;
            lists: Record<
                string,
                { table: { columns: Array<{ id: string; isEnabled: boolean }> } }
            >;
            onlineSearch: { platforms: string[] };
        };
        expect('kuwo' in migrated.general).toBe(false);
        expect('migu' in migrated.general).toBe(false);
        expect(migrated.general.kugou).toBe(true);
        expect(migrated.onlineSearch.platforms).toEqual(['wy', 'tx', 'kg', 'bili']);
        expect(
            migrated.lists[List.SEARCH_SONG].table.columns.find(
                (c) => c.id === Column.USER_FAVORITE,
            )?.isEnabled,
        ).toBe(true);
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
