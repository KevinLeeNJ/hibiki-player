import type { ItemListStateActions } from '/@/renderer/components/item-list/helpers/item-list-state';
import type React from 'react';

// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    isNavigableItemType,
    useDefaultItemListControls,
} from '/@/renderer/components/item-list/helpers/item-list-controls';
import { LibraryItem } from '/@/shared/types/domain-types';

const mockNavigate = vi.fn();

vi.mock('react-router', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react-router')>();
    return {
        ...actual,
        useNavigate: () => mockNavigate,
    };
});

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({
        addToQueueByData: vi.fn(),
        addToQueueByFetch: vi.fn(),
        mediaPlay: vi.fn(),
    }),
}));

vi.mock('/@/renderer/features/shared/hooks/use-set-favorite', () => ({
    useSetFavorite: () => vi.fn(),
}));

vi.mock('/@/renderer/features/shared/hooks/use-set-rating', () => ({
    useSetRating: () => vi.fn(),
}));

vi.mock('/@/renderer/features/context-menu/context-menu-controller', () => ({
    ContextMenuController: { call: vi.fn() },
}));

vi.mock('/@/renderer/store', () => ({
    useAppStore: {
        getState: () => ({ actions: { setGlobalExpanded: vi.fn() }, globalExpanded: null }),
    },
}));

function createMockInternalState(selected: unknown[] = []): ItemListStateActions {
    const state = {
        selected: [...selected],
    };
    return {
        clearSelected: vi.fn(() => {
            state.selected = [];
        }),
        extractRowId: (item: unknown) => (item as { id?: string })?.id ?? '',
        findItemIndex: () => 0,
        getData: () => state.selected,
        getSelected: () => state.selected,
        isSelected: (rowId: string) =>
            state.selected.some((s) => (s as { id?: string })?.id === rowId),
        setSelected: vi.fn((next: unknown[]) => {
            state.selected = [...next];
        }),
    } as unknown as ItemListStateActions;
}

describe('useDefaultItemListControls navigable row click behavior', () => {
    beforeEach(() => {
        mockNavigate.mockClear();
    });

    it.each([
        [LibraryItem.GENRE, 'g-1', '/library/genres/g-1'],
        [LibraryItem.ALBUM, 'a-1', '/library/albums/a-1'],
        [LibraryItem.ARTIST, 'ar-1', '/library/artists/ar-1'],
        [LibraryItem.ALBUM_ARTIST, 'aa-1', '/library/album-artists/aa-1'],
        [LibraryItem.PLAYLIST, 'p-1', '/playlists/p-1/songs'],
    ])('navigates on plain single-click for %s', (itemType, id, expectedPath) => {
        expect(isNavigableItemType(itemType)).toBe(true);
        const { result } = renderHook(() => useDefaultItemListControls());
        const internalState = createMockInternalState();
        const item = { _itemType: itemType, _serverId: 's1', id, name: 'Test' };

        result.current.onClick?.({
            event: { ctrlKey: false, metaKey: false, shiftKey: false } as React.MouseEvent,
            index: 0,
            internalState,
            item: item as never,
            itemType,
        });

        expect(mockNavigate).toHaveBeenCalledWith(expectedPath, { state: { item } });
        expect(internalState.setSelected).not.toHaveBeenCalled();
    });

    it('keeps multi-select and range-select on Ctrl/Meta/Shift click for navigable rows', () => {
        const { result } = renderHook(() => useDefaultItemListControls());
        const internalState = createMockInternalState();
        const item = { _itemType: LibraryItem.GENRE, _serverId: 's1', id: 'g-2', name: 'Rock' };

        result.current.onClick?.({
            event: { ctrlKey: true, metaKey: false, shiftKey: false } as React.MouseEvent,
            index: 0,
            internalState,
            item: item as never,
            itemType: LibraryItem.GENRE,
        });
        expect(mockNavigate).not.toHaveBeenCalled();
        expect(internalState.setSelected).toHaveBeenCalledWith([item]);

        result.current.onClick?.({
            event: { ctrlKey: false, metaKey: true, shiftKey: false } as React.MouseEvent,
            index: 0,
            internalState,
            item: item as never,
            itemType: LibraryItem.GENRE,
        });
        expect(mockNavigate).not.toHaveBeenCalled();

        result.current.onClick?.({
            event: { ctrlKey: false, metaKey: false, shiftKey: true } as React.MouseEvent,
            index: 0,
            internalState,
            item: item as never,
            itemType: LibraryItem.GENRE,
        });
        expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('keeps plain single-click selection behavior for SONG rows without navigating', () => {
        expect(isNavigableItemType(LibraryItem.SONG)).toBe(false);
        const { result } = renderHook(() => useDefaultItemListControls());
        const internalState = createMockInternalState();
        const item = { _itemType: LibraryItem.SONG, _serverId: 's1', id: 'song-1', name: 'Track' };

        result.current.onClick?.({
            event: { ctrlKey: false, metaKey: false, shiftKey: false } as React.MouseEvent,
            index: 0,
            internalState,
            item: item as never,
            itemType: LibraryItem.SONG,
        });

        expect(mockNavigate).not.toHaveBeenCalled();
        expect(internalState.setSelected).toHaveBeenCalledWith([item]);
    });
});
