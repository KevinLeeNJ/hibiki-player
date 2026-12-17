// @vitest-environment jsdom

import { expect, it, vi } from 'vitest';

import { SubsonicController } from '/@/renderer/api/subsonic/subsonic-controller';
import { ServerType } from '/@/shared/types/domain-types';

vi.mock('/@/renderer/api/subsonic/subsonic-api', () => ({ ssApiClient: vi.fn() }));
vi.mock('/@/renderer/features/player/components/audio-players', () => ({
    getDefaultTranscodingProfiles: vi.fn(),
    getDirectPlayProfiles: vi.fn(),
}));

const server = {
    credential: 'u=listener',
    id: 'navidrome',
    name: 'Navidrome',
    type: ServerType.NAVIDROME,
    url: 'https://music.example',
    userId: null,
    username: 'listener',
};

it('requests the raw stream for backend decoding and honors explicit transcoding', async () => {
    const getStreamUrl = (transcode: boolean) =>
        SubsonicController.getStreamUrl({
            apiClientProps: { server, serverId: server.id },
            query: { format: 'flac', id: 'track', skipAutoTranscode: true, transcode },
        });

    expect(new URL(await getStreamUrl(false)).searchParams.get('format')).toBe('raw');
    expect(new URL(await getStreamUrl(true)).searchParams.get('format')).toBe('flac');
});
