import { memo } from 'react';

import { AudioSettings } from '/@/renderer/features/settings/components/playback/audio-settings';
import { AutoDJSettings } from '/@/renderer/features/settings/components/playback/auto-dj-settings';
import { EqSettings } from '/@/renderer/features/settings/components/playback/eq-settings';
import { LocalRecommendationSettings } from '/@/renderer/features/settings/components/playback/local-recommendation-settings';
import { MediaSessionSettings } from '/@/renderer/features/settings/components/playback/media-session-settings';
import { PlayerFilterSettings } from '/@/renderer/features/settings/components/playback/player-filter-settings';
import { ReplayGainSettings } from '/@/renderer/features/settings/components/playback/replay-gain-settings';
import { TranscodeSettings } from '/@/renderer/features/settings/components/playback/transcode-settings';
import { TransitionSettings } from '/@/renderer/features/settings/components/playback/transition-settings';
import { getServerSettingsCapabilities } from '/@/renderer/features/shared/utils/source-capabilities';
import { useCurrentServer } from '/@/renderer/store';
import { Stack } from '/@/shared/components/stack/stack';

export const PlaybackTab = memo(() => {
    const server = useCurrentServer();
    const { showTranscoding } = getServerSettingsCapabilities(server);

    return (
        <Stack gap="md">
            <AudioSettings />
            <MediaSessionSettings />
            <TransitionSettings />
            <ReplayGainSettings />
            <EqSettings />
            {showTranscoding && <TranscodeSettings />}
            <PlayerFilterSettings />
            <AutoDJSettings />
            <LocalRecommendationSettings />
        </Stack>
    );
});
