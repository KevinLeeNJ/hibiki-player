// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PlayerType } from '/@/shared/types/types';

const fixture = vi.hoisted(() => ({
    disableMediaKeys: vi.fn(),
    isLinux: false,
    isMacOS: true,
    isWindows: false,
    mediaSession: false,
    openRestartRequiredToast: vi.fn(),
    playbackType: 'local' as PlayerType,
    setLocalSetting: vi.fn(),
    setSettings: vi.fn(),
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
    useHotkeySettings: () => ({ globalMediaHotkeys: false }),
    usePlaybackSettings: () => ({
        mediaSession: fixture.mediaSession,
        type: fixture.playbackType,
    }),
    useSettingsStoreActions: () => ({
        setSettings: fixture.setSettings,
    }),
}));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({
        options,
    }: {
        options: Array<{ control: React.ReactNode; note?: string; title: string }>;
    }) => (
        <div>
            {options.map((opt) => (
                <div key={opt.title}>
                    <span>{opt.title}</span>
                    {opt.note && <span data-testid="note">{opt.note}</span>}
                    {opt.control}
                </div>
            ))}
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
                set: fixture.setLocalSetting,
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
    it('enables media session toggle for native local playback on macOS without restart note', async () => {
        const { MediaSessionSettings } =
            await import('/@/renderer/features/settings/components/hotkeys/media-session-settings');
        render(<MediaSessionSettings />);

        const toggle = screen.getByLabelText('Toggle media Session') as HTMLInputElement;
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
            await import('/@/renderer/features/settings/components/hotkeys/media-session-settings');
        render(<MediaSessionSettings />);

        const toggle = screen.getByLabelText('Toggle media Session') as HTMLInputElement;
        expect(toggle.disabled).toBe(true);
    });
});
