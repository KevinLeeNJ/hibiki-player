// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { WindowBar } from '/@/renderer/layouts/window-bar';
import { Platform, PlayerStatus } from '/@/shared/types/types';

const fixture = vi.hoisted(() => {
    const state = {
        isMacOS: true,
        windowBarStyle: 'macos' as Platform,
    };
    vi.stubGlobal('api', {
        browser: {
            exit: vi.fn(),
            maximize: vi.fn(),
            minimize: vi.fn(),
            unmaximize: vi.fn(),
        },
        localSettings: {
            env: { START_MAXIMIZED: false },
            get: vi.fn().mockResolvedValue(false),
        },
        utils: {
            isMacOS: () => state.isMacOS,
        },
    });
    return state;
});

vi.mock('/@/renderer/platform/runtime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('/@/renderer/platform/runtime')>();
    return {
        ...actual,
        isDesktop: () => true,
    };
});
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('/@/renderer/features/radio/hooks/use-radio-player', () => ({
    useRadioPlayer: () => ({ isPlaying: false, metadata: undefined, stationName: '' }),
}));
vi.mock('/@/renderer/store', () => ({
    useAppStore: (selector: (state: { privateMode: boolean }) => boolean) =>
        selector({ privateMode: false }),
    usePlayerData: () => ({
        currentSong: { artistName: 'Artist', name: 'Track' },
        index: 0,
        queueLength: 1,
    }),
    usePlayerStatus: () => PlayerStatus.PLAYING,
    useWindowBarTrackinfo: () => true,
    useWindowSettings: () => ({ windowBarStyle: fixture.windowBarStyle }),
}));
vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children, className }: { children: React.ReactNode; className?: string }) => (
        <span className={className}>{children}</span>
    ),
}));

beforeEach(() => {
    fixture.isMacOS = true;
    fixture.windowBarStyle = Platform.MACOS;
    vi.stubGlobal('api', {
        browser: {
            exit: vi.fn(),
            maximize: vi.fn(),
            minimize: vi.fn(),
            unmaximize: vi.fn(),
        },
        localSettings: {
            env: { START_MAXIMIZED: false },
            get: vi.fn().mockResolvedValue(false),
        },
        utils: {
            isMacOS: () => fixture.isMacOS,
        },
    });
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

it('omits custom PNG traffic light buttons when running natively on macOS', () => {
    const { container, getByText } = render(<WindowBar />);
    expect(getByText(/Track — Artist — Hibiki/)).toBeTruthy();
    expect(container.querySelector('#close-button')).toBeNull();
    expect(container.querySelector('#min-button')).toBeNull();
    expect(container.querySelector('#max-button')).toBeNull();
});

it('keeps custom PNG traffic light buttons when macOS bar style is previewed on non-macOS', () => {
    fixture.isMacOS = false;
    const { container } = render(<WindowBar />);
    expect(container.querySelector('#close-button')).not.toBeNull();
    expect(container.querySelector('#min-button')).not.toBeNull();
    expect(container.querySelector('#max-button')).not.toBeNull();
});
