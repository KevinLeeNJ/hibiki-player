// @vitest-environment jsdom
import type { ReactNode } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    addFavorite: vi.fn(),
    audioDevices: [] as Array<{ label: string; value: string }>,
    fullScreenExpanded: false,
    hotkeys: new Map<string, () => void>(),
    pathname: '/',
    removeFavorite: vi.fn(),
    selectAudioDestination: vi.fn(),
    setFullScreenStore: vi.fn(),
    setSideBar: vi.fn(),
    showFavorites: false,
    sidebarPanels: ['queue'] as string[],
    sideQueueType: 'sideQueue' as 'sideDrawerQueue' | 'sideQueue',
    viewportWidth: 1400,
    volumeWidth: 100,
}));

vi.mock('i18next', () => ({
    default: { t: (key: string) => key },
    t: (key: string) => key,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-router', () => ({ useLocation: () => ({ pathname: state.pathname }) }));
vi.mock('motion/react', () => ({
    AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
    motion: {
        div: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    },
}));

vi.mock('/@/renderer/features/now-playing/components/popover-play-queue', () => ({
    PopoverPlayQueue: () => <button type="button">popover-queue</button>,
}));
vi.mock('/@/renderer/features/now-playing/components/sidebar-play-queue', () => ({
    useSidebarPanels: () => state.sidebarPanels,
}));
vi.mock('/@/renderer/features/player/components/dlna-cast-button', () => ({
    DlnaCastButton: () => null,
}));
vi.mock('/@/renderer/features/player/components/dlna/volume-button', () => ({
    DlnaVolumeButton: () => null,
}));
vi.mock('/@/renderer/features/player/components/player-config', () => ({
    PlayerConfig: () => null,
}));
vi.mock('/@/renderer/features/player/components/playerbar-slider', () => ({
    CustomPlayerbarSlider: ({ w }: { w?: number | string }) => (
        <div data-testid="volume-slider" data-width={String(w ?? '')} />
    ),
}));
vi.mock('/@/renderer/features/player/components/sleep-timer-button', () => ({
    SleepTimerButton: () => null,
}));
vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({
        decreaseVolume: vi.fn(),
        increaseVolume: vi.fn(),
        mediaToggleMute: vi.fn(),
        setVolume: vi.fn(),
    }),
}));
vi.mock('/@/renderer/features/settings/components/playback/audio-settings', () => ({
    selectAudioDestination: state.selectAudioDestination,
    useAudioDevices: () => state.audioDevices,
}));
vi.mock('/@/renderer/features/shared/components/list-config-menu', () => ({
    ListConfigBooleanControl: () => null,
    ListConfigTable: () => null,
}));
vi.mock('/@/renderer/features/shared/hooks/use-set-rating', () => ({
    useSetRating: () => vi.fn(),
}));
vi.mock('/@/renderer/features/shared/mutations/create-favorite-mutation', () => ({
    useCreateFavorite: () => ({ mutate: state.addFavorite }),
}));
vi.mock('/@/renderer/features/shared/mutations/delete-favorite-mutation', () => ({
    useDeleteFavorite: () => ({ mutate: state.removeFavorite }),
}));
vi.mock('/@/renderer/hooks/use-hotkeys', () => ({
    useHotkeys: (keys: [string, () => void][]) => {
        for (const [key, fn] of keys) if (key) state.hotkeys.set(key, fn);
    },
}));
vi.mock('/@/renderer/features/settings/components/primitives/linkage-notice', () => ({
    LinkageNotice: () => null,
}));
vi.mock('/@/renderer/features/settings/utils/open-settings-modal', () => ({
    openSettingsModal: vi.fn(),
}));
vi.mock('/@/renderer/store', () => ({
    AUTO_DJ_MODE: { ALBUMS: 'albums', SONGS: 'songs' },
    AUTO_DJ_STRATEGY: { LIBRARY_RANDOM: 'libraryRandom', SIMILAR: 'similar' },
    useAppStoreActions: () => ({ setSideBar: state.setSideBar }),
    useAutoDJSettings: () => ({
        albumStrategy: 'similar',
        allowDuplicates: false,
        enabled: false,
        itemCount: 5,
        mode: 'songs',
        onlySimilar: false,
        songStrategy: 'similar',
        timing: 1,
    }),
    useCurrentServer: () => ({ id: 'a', type: 'navidrome' }),
    useFullScreenPlayerStore: (
        selector?: (s: { activeTab: string; expanded: boolean }) => unknown,
    ) => {
        const store = { activeTab: '', expanded: state.fullScreenExpanded };
        return selector ? selector(store) : store;
    },
    useHotkeySettings: () => ({
        bindings: {
            favoriteCurrentAdd: { hotkey: '', isGlobal: false },
            favoriteCurrentRemove: { hotkey: '', isGlobal: false },
            favoriteCurrentToggle: { hotkey: 'c', isGlobal: false },
            favoritePreviousAdd: { hotkey: 'g', isGlobal: true },
            favoritePreviousRemove: { hotkey: '', isGlobal: false },
            favoritePreviousToggle: { hotkey: 'p', isGlobal: false },
            rate0: { hotkey: '', isGlobal: false },
            rate1: { hotkey: '', isGlobal: false },
            rate2: { hotkey: '', isGlobal: false },
            rate3: { hotkey: '', isGlobal: false },
            rate4: { hotkey: '', isGlobal: false },
            rate5: { hotkey: '', isGlobal: false },
            toggleQueue: { hotkey: '', isGlobal: false },
            volumeDown: { hotkey: '', isGlobal: false },
            volumeMute: { hotkey: '', isGlobal: false },
            volumeUp: { hotkey: '', isGlobal: false },
        },
    }),
    useLocalRecommendationSettings: () => ({ enabled: false }),
    usePlaybackType: () => 'local',
    usePlayerActions: () => ({ setRepeat: vi.fn() }),
    usePlayerData: () => ({ previousSong: { _serverId: 'b', id: 'before', userFavorite: true } }),
    usePlayerMuted: () => false,
    usePlayerProperties: () => ({ repeat: 'none' }),
    usePlayerSong: () => ({ _serverId: 'a', id: 'now', userFavorite: false }),
    usePlayerVolume: () => 50,
    useSetFullScreenPlayerStore: () => state.setFullScreenStore,
    useSettingsStore: (selector: (state: unknown) => unknown) =>
        selector({ playback: { nativeAudioDeviceId: 'default' } }),
    useSettingsStoreActions: () => ({ setSettings: vi.fn() }),
    useShowFavorites: () => state.showFavorites,
    useShowRatings: () => false,
    useSidebarRightExpanded: () => false,
    useSideQueueType: () => state.sideQueueType,
    useVolumeWheelStep: () => 5,
    useVolumeWidth: () => state.volumeWidth,
}));
vi.mock('/@/renderer/store/full-screen-player.store', () => ({
    useFullScreenPlayerOverlayState: () => ({
        expanded: state.fullScreenExpanded,
    }),
    useFullScreenPlayerStoreActions: () => ({ setStore: state.setFullScreenStore }),
}));
vi.mock('/@/shared/components/action-icon/action-icon', () => ({
    ActionIcon: ({
        icon,
        onClick,
        tooltip,
    }: {
        icon?: string;
        onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
        tooltip?: { label: number | string };
    }) => (
        <button aria-label={String(tooltip?.label ?? icon ?? '')} onClick={onClick} type="button">
            {String(tooltip?.label ?? icon ?? '')}
        </button>
    ),
}));
vi.mock('/@/shared/components/button/button', () => ({
    Button: ({ children }: { children: ReactNode }) => <button type="button">{children}</button>,
}));
vi.mock('/@/shared/components/context-menu/context-menu', () => {
    const ContextMenu = ({ children }: { children: ReactNode }) => <>{children}</>;
    ContextMenu.Content = ({ children }: { children: ReactNode }) => <div>{children}</div>;
    ContextMenu.Divider = () => null;
    ContextMenu.Item = ({
        children,
        onSelect,
    }: {
        children: ReactNode;
        isSelected?: boolean;
        onSelect?: () => void;
    }) => (
        <button onClick={onSelect} type="button">
            {children}
        </button>
    );
    ContextMenu.Target = ({ children }: { children: ReactNode }) => <>{children}</>;
    return { ContextMenu };
});
vi.mock('/@/shared/components/flex/flex', () => ({
    Flex: ({ children, style }: { children: ReactNode; style?: React.CSSProperties }) => (
        <div data-testid="right-controls-root" style={style}>
            {children}
        </div>
    ),
}));
vi.mock('/@/shared/components/group/group', () => ({
    Group: ({ children, gap }: { children: ReactNode; gap?: number | string }) => (
        <div data-gap={gap === undefined ? undefined : String(gap)}>{children}</div>
    ),
}));
vi.mock('/@/shared/components/number-input/number-input', () => ({ NumberInput: () => null }));
vi.mock('/@/shared/components/paper/paper', () => ({ Paper: () => null }));
vi.mock('/@/shared/components/popover/popover', () => {
    const Popover = ({ children }: { children: ReactNode }) => <>{children}</>;
    Popover.Dropdown = () => null;
    Popover.Target = ({ children }: { children: ReactNode }) => <>{children}</>;
    return { Popover };
});
vi.mock('/@/shared/components/rating/rating', () => ({ Rating: () => null }));
vi.mock('/@/shared/components/segmented-control/segmented-control', () => ({
    SegmentedControl: () => null,
}));
vi.mock('/@/shared/components/select/select', () => ({ Select: () => null }));
vi.mock('/@/shared/components/slider/slider', () => ({ Slider: () => null }));
vi.mock('/@/shared/components/stack/stack', () => ({ Stack: () => null }));
vi.mock('/@/shared/hooks/use-media-query', () => ({
    useMediaQuery: (query: string) => {
        const match = query.match(/max-width:\s*(\d+)px/);
        if (match) {
            return state.viewportWidth <= Number(match[1]);
        }
        return true;
    },
}));
vi.mock('/@/shared/hooks/use-throttled-callback', () => ({
    useThrottledCallback: (fn: () => void) => fn,
}));
vi.mock('/@/shared/hooks/use-throttled-value', () => ({
    useThrottledValue: (val: number) => val,
}));

import { RightControls } from '/@/renderer/features/player/components/right-controls';

describe('RightControls conflict visibility', () => {
    beforeEach(() => {
        state.showFavorites = false;
        state.hotkeys.clear();
        state.audioDevices = [];
        state.fullScreenExpanded = false;
        state.pathname = '/';
        state.sidebarPanels = ['queue'];
        state.sideQueueType = 'sideQueue';
        state.viewportWidth = 1400;
        state.volumeWidth = 100;
        state.selectAudioDestination.mockReset();
        state.setFullScreenStore.mockReset();
        state.setSideBar.mockReset();
    });

    afterEach(cleanup);

    it('routes local favorite toggles by song and server and skips global bindings', () => {
        state.showFavorites = true;
        render(<RightControls />);
        expect(state.hotkeys.has('g')).toBe(false);
        state.hotkeys.get('p')?.();
        state.hotkeys.get('c')?.();
        expect(state.removeFavorite).toHaveBeenCalledWith({
            apiClientProps: { serverId: 'b' },
            query: expect.objectContaining({ id: ['before'] }),
        });
        expect(state.addFavorite).toHaveBeenCalledWith({
            apiClientProps: { serverId: 'a' },
            query: expect.objectContaining({ id: ['now'] }),
        });
    });

    it('renders both lyrics and queue buttons on home when no fullscreen overlay is open', () => {
        render(<RightControls />);

        expect(screen.getByRole('button', { name: 'player.lyrics' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'player.viewQueue' })).toBeTruthy();
    });

    it('hides both lyrics and queue buttons when fullscreen player is expanded', () => {
        state.fullScreenExpanded = true;

        render(<RightControls />);

        expect(screen.queryByRole('button', { name: 'player.lyrics' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'player.viewQueue' })).toBeNull();
    });

    it('hides queue button when on /now-playing with no active sidebar panels', () => {
        state.pathname = '/now-playing';
        state.sidebarPanels = [];

        render(<RightControls />);

        expect(screen.getByRole('button', { name: 'player.lyrics' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'player.viewQueue' })).toBeNull();
    });

    it('hides popover queue button when on /now-playing in sideDrawerQueue mode', () => {
        state.pathname = '/now-playing';
        state.sidebarPanels = [];
        state.sideQueueType = 'sideDrawerQueue';

        render(<RightControls />);

        expect(screen.queryByRole('button', { name: 'popover-queue' })).toBeNull();
    });

    it('opens fullscreen lyrics when clicking lyrics button', () => {
        render(<RightControls />);

        fireEvent.click(screen.getByRole('button', { name: 'player.lyrics' }));

        expect(state.setFullScreenStore).toHaveBeenCalledWith({
            activeTab: 'lyrics',
            expanded: true,
            visualizerExpanded: false,
            visualizerReturnToPlayer: false,
        });
    });

    it('uses full volume slider width and standard gap on wide viewports', () => {
        state.viewportWidth = 1400;
        state.volumeWidth = 100;

        render(<RightControls />);

        const slider = screen.getByTestId('volume-slider');
        expect(slider.getAttribute('data-width')).toBe('100');
        expect(screen.getByTestId('right-controls-root').getAttribute('style')).toContain(
            '--right-controls-gap: 10px',
        );
    });

    it('clamps volume slider width and tightens spacing at medium viewports', () => {
        state.viewportWidth = 1100;
        state.volumeWidth = 100;

        render(<RightControls />);

        const slider = screen.getByTestId('volume-slider');
        expect(slider.getAttribute('data-width')).toBe('64');
        expect(screen.getByTestId('right-controls-root').getAttribute('style')).toContain(
            '--right-controls-gap: 4px',
        );
    });

    it('hides the inline volume slider while keeping volume mute button below 980px', () => {
        state.viewportWidth = 900;
        state.volumeWidth = 100;

        render(<RightControls />);

        expect(screen.queryByTestId('volume-slider')).toBeNull();
        expect(screen.getByRole('button', { name: '50' })).toBeTruthy();
    });

    it('delegates volume context-menu device selection to selectAudioDestination', () => {
        state.audioDevices = [
            { label: 'Default', value: 'default' },
            { label: 'USB DAC', value: 'dac-1' },
        ];

        render(<RightControls />);

        fireEvent.click(screen.getByRole('button', { name: 'USB DAC' }));
        expect(state.selectAudioDestination).toHaveBeenCalledWith('dac-1');
    });
});
