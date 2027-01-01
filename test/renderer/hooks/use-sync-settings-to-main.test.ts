import { describe, expect, it, vi } from 'vitest';

import {
    SettingsSyncMapping,
    syncRendererSettingsToMain,
} from '/@/renderer/hooks/sync-settings-to-main';

describe('syncRendererSettingsToMain', () => {
    it('syncs runtime-dynamic differences silently without requesting a restart', async () => {
        const store: Record<string, unknown> = {
            playbackType: 'local',
            window_enable_tray: true,
        };
        const setSpy = vi.fn((key: string, value: unknown) => {
            store[key] = value;
        });

        const mappings: SettingsSyncMapping[] = [
            { mainStoreKey: 'playbackType', rendererValue: 'web', requiresRestart: false },
            { mainStoreKey: 'window_enable_tray', rendererValue: true, requiresRestart: true },
        ];

        const result = await syncRendererSettingsToMain(
            {
                get: async (key) => store[key],
                set: setSpy,
            },
            mappings,
        );

        expect(result).toEqual({ hasDifferences: true, requiresRestart: false });
        expect(setSpy).toHaveBeenCalledTimes(1);
        expect(setSpy).toHaveBeenCalledWith('playbackType', 'web');
    });

    it('requests restart only when a startup-only setting differs', async () => {
        const store: Record<string, unknown> = {
            global_media_hotkeys: false,
            window_enable_tray: true,
        };
        const setSpy = vi.fn();

        const mappings: SettingsSyncMapping[] = [
            { mainStoreKey: 'global_media_hotkeys', rendererValue: true, requiresRestart: true },
            { mainStoreKey: 'window_enable_tray', rendererValue: true, requiresRestart: true },
        ];

        const result = await syncRendererSettingsToMain(
            {
                get: async (key) => store[key],
                set: setSpy,
            },
            mappings,
        );

        expect(result).toEqual({ hasDifferences: true, requiresRestart: true });
        expect(setSpy).toHaveBeenCalledWith('global_media_hotkeys', true);
    });

    it('treats undefined and null values as equivalent with no differences', async () => {
        const setSpy = vi.fn();
        const mappings: SettingsSyncMapping[] = [
            { mainStoreKey: 'local_font_path', rendererValue: null, requiresRestart: false },
            { mainStoreKey: 'password_store', rendererValue: undefined, requiresRestart: false },
        ];

        const result = await syncRendererSettingsToMain(
            {
                get: async () => undefined,
                set: setSpy,
            },
            mappings,
        );

        expect(result).toEqual({ hasDifferences: false, requiresRestart: false });
        expect(setSpy).not.toHaveBeenCalled();
    });
});
