// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { act, cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { eventEmitter } from '/@/renderer/events/event-emitter';
import { PlayQueue } from '/@/renderer/features/now-playing/components/play-queue';
import { usePlayerStore } from '/@/renderer/store/player.store';
import { Song } from '/@/shared/types/domain-types';
import { ItemListKey, Play, PlayerShuffle } from '/@/shared/types/types';

const mockState = vi.hoisted(() => ({
    follow: false,
    scroll: vi.fn(),
}));

vi.mock('idb-keyval', () => ({
    delMany: vi.fn(),
    getMany: vi.fn(async () => []),
    setMany: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    initReactI18next: { init: () => undefined, type: '3rdParty' },
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('/@/renderer/components/item-list/helpers/use-item-list-column-reorder', () => ({
    useItemListColumnReorder: () => ({ handleColumnReordered: vi.fn() }),
}));

vi.mock('/@/renderer/components/item-list/helpers/use-item-list-column-resize', () => ({
    useItemListColumnResize: () => ({ handleColumnResized: vi.fn() }),
}));

vi.mock('/@/renderer/components/item-list/item-table-list/item-table-list', async () => {
    const { forwardRef, useImperativeHandle } = await import('react');
    return {
        ItemTableList: forwardRef((_, ref) => {
            useImperativeHandle(ref, () => ({ scrollToIndex: mockState.scroll }));
            return <div data-testid="item-table-list" />;
        }),
    };
});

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

vi.mock('/@/renderer/store', async () => {
    return {
        ...(await import('/@/renderer/store/player.store')),
        useFollowCurrentSong: () => mockState.follow,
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

const addSongs = (...names: string[]) =>
    usePlayerStore.getState().addToQueueByType(
        names.map((name) => ({ id: name, name }) as Song),
        Play.NOW,
    );
describe('PlayQueue', () => {
    beforeEach(() => {
        mockState.follow = false;
        mockState.scroll.mockClear();
        usePlayerStore.getState().clearQueue();
        usePlayerStore.getState().setShuffle(PlayerShuffle.NONE);
    });

    afterEach(() => {
        cleanup();
        vi.useRealTimers();
    });

    it('renders centered empty-state icon and hints when queue is empty', () => {
        render(<PlayQueue listKey={ItemListKey.SIDE_QUEUE} searchTerm={undefined} />);

        expect(screen.getByTestId('empty-queue-drop-zone')).toBeTruthy();
        expect(screen.getByTestId('empty-queue-icon').getAttribute('data-icon')).toBe('queue');
        expect(screen.getByText('player.emptyQueue')).toBeTruthy();
        expect(screen.getByText('player.emptyQueueHint')).toBeTruthy();
    });

    it('hides EmptyQueueDropZone when queue has tracks', () => {
        addSongs('Track 1');

        render(<PlayQueue listKey={ItemListKey.SIDE_QUEUE} searchTerm={undefined} />);

        expect(screen.queryByTestId('empty-queue-drop-zone')).toBeNull();
    });

    it('follows the current queue entry once after shuffle, Auto DJ and search', () => {
        addSongs('Repeat', 'Other', 'Repeat');
        usePlayerStore.setState((state) => {
            state.player.shuffle = PlayerShuffle.TRACK;
            state.queue.shuffled = [2, 0, 1];
            state.player.index = 0;
        });
        mockState.follow = true;
        vi.useFakeTimers();
        const queue = (searchTerm?: string) => (
            <PlayQueue listKey={ItemListKey.SIDE_QUEUE} searchTerm={searchTerm} />
        );
        const { rerender, unmount } = render(queue());
        const autoDJ = () => eventEmitter.emit('AUTODJ_QUEUE_ADDED', { songCount: 1 });
        const flush = () =>
            act(() => {
                vi.advanceTimersByTime(0);
            });
        expect(mockState.scroll).not.toHaveBeenCalled();
        flush();
        expect(mockState.scroll).toHaveBeenCalledExactlyOnceWith(2, {
            align: 'center',
            behavior: 'auto',
        });
        autoDJ();
        autoDJ();
        flush();
        expect(mockState.scroll).toHaveBeenCalledTimes(2);
        rerender(queue('Repeat'));
        flush();
        expect(mockState.scroll).toHaveBeenLastCalledWith(1, { align: 'center', behavior: 'auto' });
        act(() => {
            usePlayerStore.setState((state) => {
                state.player.index = 1;
            });
        });
        flush();
        expect(mockState.scroll).toHaveBeenLastCalledWith(0, { align: 'center', behavior: 'auto' });
        mockState.scroll.mockClear();
        rerender(queue('Other'));
        autoDJ();
        flush();
        expect(mockState.scroll).not.toHaveBeenCalled();
        rerender(queue());
        unmount();
        autoDJ();
        expect(vi.getTimerCount()).toBe(0);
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
