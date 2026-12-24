// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { useSettingsStore } from '/@/renderer/store/settings.store';

describe('store_settings migration v39-v41', () => {
    it('strips legacy sections/blur keys and maps removed built-in themes to defaultDark/defaultLight while preserving mpvProperties', () => {
        const migrate = useSettingsStore.persist.getOptions().migrate!;
        const v38State = {
            discord: { enabled: true },
            general: {
                albumBackground: true,
                albumBackgroundBlur: 4,
                artistBackground: true,
                artistBackgroundBlur: 6,
                sidebarItems: [
                    { disabled: false, id: 'Home', label: 'Home', route: '/' },
                    { disabled: false, id: 'Radio', label: 'Radio', route: '/radio' },
                    { disabled: false, id: 'LegacyRadio', label: 'Station', route: '/radio' },
                    { disabled: false, id: 'Tracks', label: 'Tracks', route: '/library/songs' },
                ],
                sidebarPanelOrder: ['queue', 'lyrics', 'visualizer'],
                theme: 'githubLight',
            },
            lyrics: { delayMs: 0 },
            playback: {
                mpvProperties: {
                    audioExclusiveMode: 'yes',
                    audioSampleRateHz: 96000,
                },
            },
            remote: { enabled: true, port: 4333 },
            tagEditor: { triggerRescan: true },
            visualizer: { type: 'butterchurn' },
        };

        const migrated = migrate(v38State, 38) as Record<string, any>;

        expect(useSettingsStore.persist.getOptions().version).toBe(46);
        expect(migrated.localRecommendation).toEqual({
            enabled: false,
            mirrorUrl: '',
        });
        expect(migrated.onboarding).toEqual({
            completed: true,
            tourActive: false,
            tourCompleted: true,
            tourStep: 0,
        });
        expect(migrated.general.theme).toBe('defaultLight');

        const migratedDark = migrate({ general: { theme: 'glassyDark' } }, 40) as Record<
            string,
            any
        >;
        expect(migratedDark.general.theme).toBe('defaultDark');
        expect(migrated.general.sidebarItems).toEqual([
            { disabled: false, id: 'Home', label: 'Home', route: '/' },
            { disabled: false, id: 'Tracks', label: 'Tracks', route: '/library/songs' },
        ]);
        expect(migrated.general.sidebarPanelOrder).toEqual(['queue', 'lyrics', 'visualizer']);
        expect('albumBackgroundBlur' in migrated.general).toBe(false);
        expect('artistBackgroundBlur' in migrated.general).toBe(false);
        expect(migrated.general.albumBackground).toBe(true);
        expect(migrated.general.artistBackground).toBe(true);
        expect('discord' in migrated).toBe(false);
        expect('remote' in migrated).toBe(false);
        expect('tagEditor' in migrated).toBe(false);
        // Re-initialized by v43 migration with streamlined AudioMotion defaults
        expect(migrated.visualizer.type).toBe('audiomotionanalyzer');
        expect(migrated.playback.mpvProperties).toEqual({
            audioExclusiveMode: 'yes',
            audioSampleRateHz: 96000,
        });
    });
});
