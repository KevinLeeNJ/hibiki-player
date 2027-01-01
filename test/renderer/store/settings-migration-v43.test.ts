// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { useSettingsStore } from '/@/renderer/store/settings.store';

describe('visualizer settings migration v45', () => {
    it('initializes AudioMotion-only defaults with dual-mist-envelope and cover-adaptive colors', () => {
        const state = useSettingsStore.getState();
        expect(state.visualizer.type).toBe('audiomotionanalyzer');
        expect(state.visualizer.audiomotionanalyzer.presetId).toBe('dual-mist-envelope');
        expect(state.visualizer.audiomotionanalyzer.channelLayout).toBe('dual-combined');
        expect(state.visualizer.audiomotionanalyzer.colorMode).toBe('cover');
        expect(state.visualizer.audiomotionanalyzer.reflexRatio).toBe(0.2);
        expect('butterchurn' in state.visualizer).toBe(false);
        expect(state.general.showVisualizerInSidebar).toBe(true);
        expect(state.general.combinedLyricsAndVisualizer).toBe(false);
        expect(state.general.sidebarPanelOrder).toContain('visualizer');
    });

    it('migrates legacy butterchurn settings cleanly to dual-mist-envelope on v45', () => {
        const migrate = useSettingsStore.persist.getOptions().migrate;
        expect(migrate).toBeDefined();
        const migrated = migrate!(
            {
                general: {
                    sidebarPanelOrder: ['queue', 'lyrics'],
                },
                visualizer: {
                    audiomotionanalyzer: {
                        colorMode: 'gradient',
                        gradient: 'rainbow',
                        opacity: 0.75,
                        presetId: 'cover-area',
                    },
                    butterchurn: { cyclePresets: true },
                    type: 'butterchurn',
                },
            },
            42,
        ) as any;

        expect(migrated.general.showVisualizerInSidebar).toBe(true);
        expect(migrated.general.combinedLyricsAndVisualizer).toBe(false);
        expect(migrated.general.sidebarPanelOrder).toEqual(['queue', 'lyrics', 'visualizer']);
        expect(migrated.visualizer.type).toBe('audiomotionanalyzer');
        expect('butterchurn' in migrated.visualizer).toBe(false);
        expect(migrated.visualizer.audiomotionanalyzer.presetId).toBe('dual-mist-envelope');
        expect(migrated.visualizer.audiomotionanalyzer.colorMode).toBe('gradient');
        expect(migrated.visualizer.audiomotionanalyzer.gradient).toBe('rainbow');
        expect(migrated.visualizer.audiomotionanalyzer.opacity).toBe(0.75);
    });
});
