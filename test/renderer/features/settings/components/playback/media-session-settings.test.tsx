// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PlayerType } from '/@/shared/types/types';

const fixture = vi.hoisted(() => ({
    disableMediaKeys: vi.fn(),
    enableMediaKeys: vi.fn(),
    globalMediaHotkeys: false,
    isLinux: false,
    isMacOS: true,
    isWindows: false,
    mediaSession: false,
    openRestartRequiredToast: vi.fn(),
    playbackType: 'local' as PlayerType,
    setLocalSetting: vi.fn(),
    setSettings: vi.fn(),
    setSync: vi.fn(),
}));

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
vi.mock('/@/renderer/features/settings/restart-toast', () => ({
    openRestartRequiredToast: fixture.openRestartRequiredToast,
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    useHotkeySettings: () => ({ globalMediaHotkeys: fixture.globalMediaHotkeys }),
    useMediaSessionEnabled: () => fixture.mediaSession,
    usePlaybackType: () => fixture.playbackType,
    useSettingsStoreActions: () => ({
        setSettings: fixture.setSettings,
    }),
}));
vi.mock('/@/renderer/store', () => import('/@/renderer/store/settings.store'));
vi.mock('/@/renderer/features/settings/components/primitives/linkage-notice', () => ({
    LinkageNotice: ({ message }: { message: string }) => <span>{message}</span>,
}));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({
        extra,
        options,
        title,
    }: {
        extra?: React.ReactNode;
        options: Array<{
            control: React.ReactNode;
            description?: string;
            note?: string;
            title: string;
        }>;
        title?: string;
    }) => (
        <div>
            {title}
            {options.map((opt) => (
                <div key={opt.title}>
                    <span>{opt.title}</span>
                    <span>{opt.description}</span>
                    {opt.note && <span data-testid="note">{opt.note}</span>}
                    {opt.control}
                </div>
            ))}
            {extra}
        </div>
    ),
}));
vi.mock('/@/shared/components/switch/switch', () => ({
    Switch: ({
        'aria-label': ariaLabel,
        checked,
        disabled,
        onChange,
    }: {
        'aria-label': string;
        checked: boolean;
        disabled: boolean;
        onChange: (event: { currentTarget: { checked: boolean } }) => void;
    }) => (
        <input
            aria-label={ariaLabel}
            checked={checked}
            disabled={disabled}
            onChange={(event) => onChange({ currentTarget: { checked: event.target.checked } })}
            type="checkbox"
        />
    ),
}));

beforeEach(() => {
    fixture.globalMediaHotkeys = false;
    fixture.isLinux = false;
    fixture.isMacOS = true;
    fixture.isWindows = false;
    fixture.mediaSession = false;
    fixture.playbackType = PlayerType.LOCAL;
    vi.clearAllMocks();
    Object.defineProperty(window, 'api', {
        configurable: true,
        value: {
            localSettings: {
                disableMediaKeys: fixture.disableMediaKeys,
                enableMediaKeys: fixture.enableMediaKeys,
                set: fixture.setLocalSetting,
                setSync: fixture.setSync,
            },
            utils: {
                isLinux: () => fixture.isLinux,
                isMacOS: () => fixture.isMacOS,
                isWindows: () => fixture.isWindows,
            },
        },
    });
});

afterEach(() => {
    cleanup();
});

describe('MediaSessionSettings', () => {
    it('switches to global hotkeys with a single explanation and no extra heading', async () => {
        fixture.mediaSession = true;
        const { WindowHotkeySettings } =
            await import('/@/renderer/features/settings/components/hotkeys/window-hotkey-settings');
        render(<WindowHotkeySettings />);
        expect(screen.queryByText('page.setting.windowHotkeys')).toBeNull();
        expect(screen.getAllByText('linkage.conflictsWithMediaSession')).toHaveLength(1);
        fireEvent.click(screen.getByLabelText('setting.globalMediaHotkeys'));
        expect(fixture.setSync).toHaveBeenCalledWith('mediaSession', false);
        await vi.waitFor(() => expect(fixture.enableMediaKeys).toHaveBeenCalledOnce());
        expect(fixture.setSettings).toHaveBeenCalledWith({ playback: { mediaSession: false } });
    });

    it('enables media session toggle for native local playback on macOS without restart note', async () => {
        fixture.globalMediaHotkeys = true;
        const { MediaSessionSettings } =
            await import('/@/renderer/features/settings/components/playback/media-session-settings');
        render(<MediaSessionSettings />);

        expect(screen.getAllByText('linkage.conflictsWithGlobalHotkeys')).toHaveLength(1);
        const toggle = screen.getByLabelText('setting.mediaSession') as HTMLInputElement;
        expect(toggle.disabled).toBe(false);
        expect(screen.queryByTestId('note')).toBeNull();

        fireEvent.click(toggle);
        expect(fixture.setLocalSetting).toHaveBeenCalledWith('global_media_hotkeys', false);
        expect(fixture.disableMediaKeys).toHaveBeenCalledTimes(1);
        expect(fixture.setLocalSetting).toHaveBeenCalledWith('mediaSession', true);
        expect(fixture.openRestartRequiredToast).not.toHaveBeenCalled();
    });

    it('disables media session toggle on macOS when using non-client playback', async () => {
        fixture.playbackType = PlayerType.DLNA;
        const { MediaSessionSettings } =
            await import('/@/renderer/features/settings/components/playback/media-session-settings');
        render(<MediaSessionSettings />);

        expect(screen.getAllByText('linkage.dlnaMediaSessionUnavailable')).toHaveLength(1);
        const toggle = screen.getByLabelText('setting.mediaSession') as HTMLInputElement;
        expect(toggle.disabled).toBe(true);
    });
});
