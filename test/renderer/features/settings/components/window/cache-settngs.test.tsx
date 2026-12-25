// @vitest-environment jsdom
import type { SettingOption } from '/@/renderer/features/settings/components/settings-section';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    clearAudioFeatures: vi.fn().mockResolvedValue(undefined),
    clearBrowserCache: vi.fn().mockResolvedValue(undefined),
    clearLyricsCache: vi.fn().mockResolvedValue(undefined),
    clearMetadataCache: vi.fn().mockResolvedValue(undefined),
    clearServerCache: vi.fn().mockResolvedValue(undefined),
    clearWaveform: vi.fn().mockResolvedValue(undefined),
    getStats: vi.fn().mockResolvedValue({
        diskBytes: 10 * 1024 * 1024,
        fileCount: 12,
        lyricsCacheEntries: 8,
        maxDiskBytes: 512 * 1024 * 1024,
        metadataBytes: 2 * 1024 * 1024,
        metadataEntries: 42,
        serverCacheBytes: 1 * 1024 * 1024,
        serverCacheEntries: 15,
        waveformEntries: 6,
    }),
    localSet: vi.fn().mockResolvedValue(undefined),
    openModal: vi.fn(),
    setMaxSize: vi.fn().mockResolvedValue(1024 * 1024 * 1024),
    setSettings: vi.fn(),
}));

vi.mock('/@/renderer/features/player/audio-player/audio-features', () => ({
    clearAudioFeatures: mocks.clearAudioFeatures,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock('@mantine/modals', () => ({
    closeAllModals: vi.fn(),
    openModal: (cfg: { children: React.ReactElement<{ onConfirm: () => void }> }) => {
        mocks.openModal(cfg);
        cfg.children.props.onConfirm();
    },
}));
vi.mock('/@/renderer/features/lyrics/api/lyrics-service', () => ({
    getLyricsService: () => ({ clearLyricsCache: mocks.clearLyricsCache }),
}));
vi.mock('/@/renderer/platform/runtime', () => ({
    getDesktopBridge: () => ({
        browser: { clearCache: mocks.clearBrowserCache },
        hostBridge: {
            coverCache: {
                getStats: mocks.getStats,
                setMaxSize: mocks.setMaxSize,
            },
            metadata: {
                clearCache: mocks.clearMetadataCache,
            },
            serverCache: {
                clear: mocks.clearServerCache,
            },
            waveform: {
                clear: mocks.clearWaveform,
            },
        },
        localSettings: { set: mocks.localSet },
        utils: { openApplicationDirectory: vi.fn() },
    }),
    isDesktop: () => true,
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    useGeneralSettings: () => ({ cacheMaxSizeMb: 512 }),
    useSettingsStoreActions: () => ({ setSettings: mocks.setSettings }),
}));
vi.mock('/@/renderer/features/settings/components/settings-section', () => ({
    SettingsSection: ({ options }: { options: SettingOption[] }) =>
        options
            .filter((o) => !o.isHidden)
            .map((o) => (
                <div key={o.title}>
                    <span>{o.title}</span>
                    {o.control}
                </div>
            )),
}));
vi.mock('/@/shared/components/number-input/number-input', () => ({
    NumberInput: ({
        'aria-label': ariaLabel,
        defaultValue,
        onBlur,
    }: {
        'aria-label'?: string;
        defaultValue?: number;
        onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
    }) => (
        <input aria-label={ariaLabel} defaultValue={defaultValue} onBlur={onBlur} type="number" />
    ),
}));
vi.mock('/@/shared/components/button/button', () => ({
    Button: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
        <button onClick={onClick} type="button">
            {children}
        </button>
    ),
}));
vi.mock('/@/shared/components/modal/modal', () => ({ ConfirmModal: () => null }));
vi.mock('/@/shared/components/toast/toast', () => ({
    toast: { error: vi.fn(), success: vi.fn() },
}));

import { CacheSettings } from '/@/renderer/features/settings/components/window/cache-settngs';

describe('CacheSettings', () => {
    beforeEach(() => {
        mocks.setMaxSize.mockClear();
        mocks.localSet.mockClear();
        mocks.setSettings.mockClear();
        mocks.getStats.mockClear();
        mocks.clearServerCache.mockClear();
        mocks.clearMetadataCache.mockClear();
        mocks.clearLyricsCache.mockClear();
        mocks.clearWaveform.mockClear();
        mocks.clearBrowserCache.mockClear();
    });

    afterEach(cleanup);

    it('loads stats and persists clamped max cache size changes', async () => {
        const qc = new QueryClient();
        render(
            <QueryClientProvider client={qc}>
                <CacheSettings />
            </QueryClientProvider>,
        );

        await waitFor(() => {
            expect(mocks.getStats).toHaveBeenCalledTimes(1);
        });

        const input = screen.getByLabelText('setting.cacheMaxSize');
        fireEvent.change(input, { target: { value: '1024' } });
        fireEvent.blur(input);

        await waitFor(() => {
            expect(mocks.setSettings).toHaveBeenCalledWith({ general: { cacheMaxSizeMb: 1024 } });
            expect(mocks.localSet).toHaveBeenCalledWith('cover_cache_max_mb', '1024');
            expect(mocks.setMaxSize).toHaveBeenCalledWith(1024 * 1024 * 1024);
        });

        const clearButtons = screen.getAllByRole('button', { name: 'common.clear' });
        fireEvent.click(clearButtons[0]);
        await waitFor(() => {
            expect(mocks.clearServerCache).toHaveBeenCalledTimes(1);
            expect(mocks.clearAudioFeatures).not.toHaveBeenCalled();
            expect(mocks.clearMetadataCache).not.toHaveBeenCalled();
        });

        fireEvent.click(clearButtons[1]);
        await waitFor(() => {
            expect(mocks.clearServerCache).toHaveBeenCalledTimes(2);
            expect(mocks.clearMetadataCache).toHaveBeenCalledTimes(1);
            expect(mocks.clearLyricsCache).toHaveBeenCalledTimes(1);
            expect(mocks.clearAudioFeatures).toHaveBeenCalledTimes(1);
            expect(mocks.clearWaveform).toHaveBeenCalledTimes(1);
            expect(mocks.clearBrowserCache).toHaveBeenCalledTimes(1);
        });
    });
});
