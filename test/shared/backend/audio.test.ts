import { describe, expect, it } from 'vitest';

import { audioTrackSchema } from '/@/shared/backend/audio';
import { mediaSessionStateSchema } from '/@/shared/backend/media-session';

describe('backend audio and media-session duration validation', () => {
    const baseTrack = {
        duration: 2_700_000, // 45 minutes in ms (> 604800)
        gainDb: 0,
        instanceId: 'track-1',
        queueRevision: 1,
        url: 'https://music.example/stream/long-album.flac',
    };

    it('accepts long tracks without an upper duration cap', () => {
        expect(audioTrackSchema.safeParse(baseTrack).success).toBe(true);
        expect(audioTrackSchema.safeParse({ ...baseTrack, duration: 86_400_000 }).success).toBe(
            true,
        );
        expect(
            mediaSessionStateSchema.safeParse({
                album: 'Long Album',
                artist: 'Artist',
                duration: 2_700_000,
                id: 'server/track-1',
                position: 1_200_000,
                status: 'playing',
                title: '45 Minute Suite',
            }).success,
        ).toBe(true);
    });

    it('rejects negative and non-finite durations', () => {
        expect(audioTrackSchema.safeParse({ ...baseTrack, duration: -1 }).success).toBe(false);
        expect(audioTrackSchema.safeParse({ ...baseTrack, duration: Number.NaN }).success).toBe(
            false,
        );
        expect(
            audioTrackSchema.safeParse({ ...baseTrack, duration: Number.POSITIVE_INFINITY })
                .success,
        ).toBe(false);
    });

    it('accepts file:// URLs and rejects unsupported schemes', () => {
        expect(
            audioTrackSchema.safeParse({
                ...baseTrack,
                url: 'file:///C:/Music/Local%20Track.flac',
            }).success,
        ).toBe(true);
        expect(
            audioTrackSchema.safeParse({ ...baseTrack, url: 'ftp://example.com/track.flac' })
                .success,
        ).toBe(false);
        expect(
            audioTrackSchema.safeParse({ ...baseTrack, url: 'javascript:alert(1)' }).success,
        ).toBe(false);
    });
});
