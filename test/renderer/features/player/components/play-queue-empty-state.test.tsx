// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PlayQueue } from '/@/renderer/features/now-playing/components/play-queue';
import { ItemListKey } from '/@/shared/types/types';

const mockState = vi.hoisted(() => ({
    items: [] as Array<{ _uniqueId: string; id: string; name: string }>,
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('/@/renderer/components/item-list/helpers/use-item-list-column-reorder', () => ({
    useItemListColumnReorder: () => ({ handleColumnReordered: vi.fn() }),
}));

vi.mock('/@/renderer/components/item-list/helpers/use-item-list-column-resize', () => ({
    useItemListColumnResize: () => ({ handleColumnResized: vi.fn() }),
}));

vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list', () => ({
    ItemTableList: () => <div data-testid="item-table-list" />,
}));

vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list-column', () => ({
    ItemTableListColumn: () => null,
}));

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    useIsPlayerFetching: () => false,
    usePlayer: () => ({
        addToQueueByData: vi.fn(),
        addToQueueByFetch: vi.fn(),
        clearSelected: vi.fn(),
    }),
}));

vi.mock('/@/renderer/hooks/use-drag-drop', () => ({
    useDragDrop: () => ({
        isDraggedOver: false,
        ref: { current: null },
    }),
}));

vi.mock('/@/renderer/hooks/use-hotkeys', () => ({
    useHotkeys: vi.fn(),
}));

vi.mock('/@/renderer/store', () => {
    // The queue subscription depends on the identity of getQueue.
    const getQueue = () => ({ groups: [], items: mockState.items });
    return {
        isShuffleEnabled: () => false,
        mapShuffledToQueueIndex: (index: number) => index,
        subscribeCurrentTrack: () => () => {},
        subscribePlayerQueue: () => () => {},
        useFollowCurrentSong: () => false,
        useListSettings: () => ({
            table: {
                autoFitColumns: true,
                columns: [],
                enableAlternateRowColors: true,
                enableHeader: true,
                enableHorizontalBorders: false,
                enableRowHoverHighlight: true,
                enableVerticalBorders: false,
                size: 'default',
            },
        }),
        usePlayerActions: () => ({ getQueue }),
        usePlayerSong: () => undefined,
        usePlayerStore: {
            getState: () => ({
                player: { index: -1 },
                queue: { priority: [], shuffled: [] },
            }),
        },
        useSettingsStore: (selector: (s: { general: { upNextQueue: boolean } }) => unknown) =>
            selector({ general: { upNextQueue: false } }),
    };
});

vi.mock('/@/shared/components/flex/flex', () => ({
    Flex: ({ children, className }: { children?: ReactNode; className?: string }) => (
        <div className={className} data-testid="empty-queue-drop-zone">
            {children}
        </div>
    ),
}));

vi.mock('/@/shared/components/icon/icon', () => ({
    Icon: ({ icon }: { icon: string }) => <span data-icon={icon} data-testid="empty-queue-icon" />,
}));

vi.mock('/@/shared/components/loading-overlay/loading-overlay', () => ({
    LoadingOverlay: () => null,
}));

vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children, className }: { children?: ReactNode; className?: string }) => (
        <div className={className}>{children}</div>
    ),
}));

vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children, className }: { children?: ReactNode; className?: string }) => (
        <span className={className}>{children}</span>
    ),
}));

vi.mock('/@/shared/hooks/use-debounced-value', () => ({
    useDebouncedValue: <T,>(value: T) => [value],
}));

vi.mock('/@/shared/hooks/use-focus-within', () => ({
    useFocusWithin: () => ({ focused: false, ref: { current: null } }),
}));

vi.mock('/@/shared/hooks/use-merged-ref', () => ({
    useMergedRef: () => () => {},
}));

describe('PlayQueue empty state', () => {
    beforeEach(() => {
        mockState.items = [];
    });

    afterEach(() => {
        cleanup();
    });

    it('renders centered empty-state icon and hints when queue is empty', () => {
        render(<PlayQueue listKey={ItemListKey.SIDE_QUEUE} searchTerm={undefined} />);

        expect(screen.getByTestId('empty-queue-drop-zone')).toBeTruthy();
        expect(screen.getByTestId('empty-queue-icon').getAttribute('data-icon')).toBe('queue');
        expect(screen.getByText('player.emptyQueue')).toBeTruthy();
        expect(screen.getByText('player.emptyQueueHint')).toBeTruthy();
    });

    it('hides EmptyQueueDropZone when queue has tracks', () => {
        mockState.items = [{ _uniqueId: 'u-1', id: 'song-1', name: 'Track 1' }];

        render(<PlayQueue listKey={ItemListKey.SIDE_QUEUE} searchTerm={undefined} />);

        expect(screen.queryByTestId('empty-queue-drop-zone')).toBeNull();
    });

    it('provides en and zh-Hans translations for empty queue state', () => {
        const en = JSON.parse(
            readFileSync(resolve(process.cwd(), 'frontend/i18n/locales/en.json'), 'utf8'),
        );
        const zhHans = JSON.parse(
            readFileSync(resolve(process.cwd(), 'frontend/i18n/locales/zh-Hans.json'), 'utf8'),
        );

        expect(typeof en.player.emptyQueue).toBe('string');
        expect(en.player.emptyQueue.length).toBeGreaterThan(0);
        expect(typeof en.player.emptyQueueHint).toBe('string');
        expect(en.player.emptyQueueHint.length).toBeGreaterThan(0);

        expect(typeof zhHans.player.emptyQueue).toBe('string');
        expect(zhHans.player.emptyQueue.length).toBeGreaterThan(0);
        expect(typeof zhHans.player.emptyQueueHint).toBe('string');
        expect(zhHans.player.emptyQueueHint.length).toBeGreaterThan(0);
    });
});
