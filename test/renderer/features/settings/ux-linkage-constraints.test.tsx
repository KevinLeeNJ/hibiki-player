// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    consumePendingSettingsSectionId,
    focusSettingsSection,
    subscribeSettingsSectionFocus,
} from '/@/renderer/features/settings/utils/open-settings-modal';

describe('UX linkage constraints and settings section navigation', () => {
    it('routes section focus requests and consumes pending target once', () => {
        const seen: string[] = [];
        const unsub = subscribeSettingsSectionFocus((id) => seen.push(id));

        focusSettingsSection('playback-local-rec');
        expect(seen).toEqual(['playback-local-rec']);
        expect(consumePendingSettingsSectionId('other-section')).toBe(false);
        expect(consumePendingSettingsSectionId('playback-local-rec')).toBe(true);
        expect(consumePendingSettingsSectionId('playback-local-rec')).toBe(false);

        unsub();
    });

    it('keeps strict-constraint linkage guards wired across key settings and player modules', () => {
        const checks: Array<[string, string[]]> = [
            [
                'frontend/renderer/features/settings/components/playback/auto-dj-settings.tsx',
                ['linkage.autoDjNeedsAudioAnalysis', 'playback-local-rec'],
            ],
            [
                'frontend/renderer/features/player/components/right-controls.tsx',
                [
                    'linkage.autoDjEnableFirst',
                    'linkage.autoDjNeedsAudioAnalysis',
                    'linkage.autoDjOnlineAlbumsUnavailable',
                    'linkage.autoDjRepeatOneActive',
                ],
            ],
            [
                'frontend/renderer/features/settings/components/playback/eq-settings.tsx',
                ['linkage.dlnaBypassedLocalDsp', 'stopDlnaCast'],
            ],
            [
                'frontend/renderer/features/settings/components/playback/replay-gain-settings.tsx',
                ['linkage.dlnaBypassedLocalDsp', 'stopDlnaCast'],
            ],
            [
                'frontend/renderer/features/player/hooks/use-visualizer-exclusive-blocked.ts',
                ['PlayerType.DLNA', 'useVisualizerBlockReason'],
            ],
            [
                'frontend/renderer/features/settings/components/general/sidebar-settings.tsx',
                ['linkage.sidebarRequiresAttached', 'linkage.combineRequiresBoth'],
            ],
            [
                'frontend/renderer/features/settings/components/general/online-search-settings.tsx',
                ['linkage.onlineNeedsPlatform', 'linkage.onlineMissingUserSource'],
            ],
            [
                'frontend/renderer/features/settings/components/general/lyric-settings.tsx',
                ['linkage.lyricsAutoTranslateNeedsKey', 'linkage.lyricsFetchNeedsSources'],
            ],
            [
                'frontend/renderer/features/player/hooks/use-scrobble.ts',
                ['isNotifyEnabled', '(!isScrobbleEnabled || privateMode) && !isNotifyEnabled'],
            ],
            [
                'frontend/renderer/features/settings/components/hotkeys/media-session-settings.tsx',
                ['linkage.dlnaMediaSessionUnavailable', 'linkage.conflictsWithGlobalHotkeys'],
            ],
            [
                'frontend/renderer/features/settings/components/hotkeys/window-hotkey-settings.tsx',
                ['linkage.conflictsWithMediaSession'],
            ],
        ];

        for (const [relPath, tokens] of checks) {
            const src = readFileSync(resolve(relPath), 'utf8');
            for (const token of tokens) {
                expect(src, `${relPath} should contain ${token}`).toContain(token);
            }
        }
    });
});
