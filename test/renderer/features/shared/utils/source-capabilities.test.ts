import { describe, expect, it } from 'vitest';

import {
    canDownloadItem,
    canFavoriteItem,
    canRateItem,
    canRevealInFileManager,
    canShareItem,
    getServerSettingsCapabilities,
    hasEffectivePathMapping,
    isLocalServer,
    isOnlineEntity,
    SourceServerLike,
} from '/@/renderer/features/shared/utils/source-capabilities';
import { ServerType } from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';

const localServer: SourceServerLike = { type: ServerType.LOCAL };
const navidromeWithoutShare: SourceServerLike = { features: {}, type: ServerType.NAVIDROME };
const navidromeWithShare: SourceServerLike = {
    features: { [ServerFeature.SHARING_ALBUM_SONG]: [1] },
    type: ServerType.NAVIDROME,
};
const subsonicServer: SourceServerLike = { type: ServerType.SUBSONIC };
const jellyfinServer: SourceServerLike = {
    features: { [ServerFeature.REPORT_PLAYBACK]: [1] },
    type: ServerType.JELLYFIN,
};

const libraryItem = { _serverId: 'srv-1', id: 'track-1' };
const onlineByServerId = { _serverId: 'online:netease', id: '12345' };
const onlineById = { _serverId: 'srv-1', id: 'online:qq:song:123' };
const onlineBili = { _serverId: 'srv-1', id: 'bili:BV1xx' };

describe('source-capabilities', () => {
    describe('isOnlineEntity', () => {
        it('detects online entities by _serverId or id prefix', () => {
            expect(isOnlineEntity(onlineByServerId)).toBe(true);
            expect(isOnlineEntity(onlineById)).toBe(true);
            expect(isOnlineEntity(onlineBili)).toBe(true);
        });

        it('returns false for regular library items and nullish values', () => {
            expect(isOnlineEntity(libraryItem)).toBe(false);
            expect(isOnlineEntity(null)).toBe(false);
            expect(isOnlineEntity(undefined)).toBe(false);
        });
    });

    describe('isLocalServer', () => {
        it('returns true only for LOCAL server type', () => {
            expect(isLocalServer(localServer)).toBe(true);
            expect(isLocalServer(navidromeWithShare)).toBe(false);
            expect(isLocalServer(subsonicServer)).toBe(false);
            expect(isLocalServer(jellyfinServer)).toBe(false);
            expect(isLocalServer(null)).toBe(false);
        });
    });

    describe('hasEffectivePathMapping', () => {
        it('returns true only when pathReplace matches and changes the path', () => {
            expect(hasEffectivePathMapping('/music/a.flac', '/music', '/Volumes/Music')).toBe(true);
            expect(hasEffectivePathMapping('/music/a.flac', '/music', '')).toBe(true);
        });

        it('returns false when path or pathReplace is empty, unmatched, or identity', () => {
            expect(hasEffectivePathMapping('', '/music', '/Volumes/Music')).toBe(false);
            expect(hasEffectivePathMapping(null, '/music', '/Volumes/Music')).toBe(false);
            expect(hasEffectivePathMapping('/music/a.flac', '', '/Volumes/Music')).toBe(false);
            expect(hasEffectivePathMapping('/music/a.flac', '/other', '/Volumes/Music')).toBe(
                false,
            );
            expect(hasEffectivePathMapping('/music/a.flac', '/music', '/music')).toBe(false);
        });
    });

    describe('canRevealInFileManager', () => {
        it('allows reveal on desktop for LOCAL server with non-empty path', () => {
            expect(
                canRevealInFileManager({
                    isDesktopEnv: true,
                    item: libraryItem,
                    path: '/Users/me/Music/song.flac',
                    server: localServer,
                }),
            ).toBe(true);
        });

        it('denies reveal on web, missing path, or online items', () => {
            expect(
                canRevealInFileManager({
                    isDesktopEnv: false,
                    item: libraryItem,
                    path: '/Users/me/Music/song.flac',
                    server: localServer,
                }),
            ).toBe(false);
            expect(
                canRevealInFileManager({
                    isDesktopEnv: true,
                    item: libraryItem,
                    path: null,
                    server: localServer,
                }),
            ).toBe(false);
            expect(
                canRevealInFileManager({
                    isDesktopEnv: true,
                    item: onlineByServerId,
                    path: '/Users/me/Music/song.flac',
                    server: localServer,
                }),
            ).toBe(false);
        });

        it('denies reveal on remote servers without effective pathReplace and allows when mapped', () => {
            for (const server of [navidromeWithShare, subsonicServer, jellyfinServer]) {
                expect(
                    canRevealInFileManager({
                        isDesktopEnv: true,
                        item: libraryItem,
                        path: '/srv/music/track.flac',
                        pathReplace: '',
                        pathReplaceWith: '',
                        server,
                    }),
                ).toBe(false);

                expect(
                    canRevealInFileManager({
                        isDesktopEnv: true,
                        item: libraryItem,
                        path: '/srv/music/track.flac',
                        pathReplace: '/unmatched',
                        pathReplaceWith: '/Volumes/Music',
                        server,
                    }),
                ).toBe(false);

                expect(
                    canRevealInFileManager({
                        isDesktopEnv: true,
                        item: libraryItem,
                        path: '/srv/music/track.flac',
                        pathReplace: '/srv/music',
                        pathReplaceWith: '/Volumes/Music',
                        server,
                    }),
                ).toBe(true);
            }
        });
    });

    describe('canDownloadItem', () => {
        it('allows download only for remote library servers and non-online items', () => {
            expect(canDownloadItem({ item: libraryItem, server: localServer })).toBe(false);
            expect(canDownloadItem({ item: libraryItem, server: navidromeWithoutShare })).toBe(
                true,
            );
            expect(canDownloadItem({ item: libraryItem, server: subsonicServer })).toBe(true);
            expect(canDownloadItem({ item: libraryItem, server: jellyfinServer })).toBe(true);
            expect(canDownloadItem({ item: onlineByServerId, server: navidromeWithShare })).toBe(
                false,
            );
            expect(canDownloadItem({ item: libraryItem, server: null })).toBe(false);
        });
    });

    describe('canShareItem', () => {
        it('enforces sharing matrix across all server types and online entities', () => {
            expect(canShareItem({ item: libraryItem, server: localServer })).toBe(false);
            expect(canShareItem({ item: libraryItem, server: jellyfinServer })).toBe(false);
            expect(canShareItem({ item: libraryItem, server: navidromeWithoutShare })).toBe(false);
            expect(canShareItem({ item: libraryItem, server: navidromeWithShare })).toBe(true);
            expect(canShareItem({ item: libraryItem, server: subsonicServer })).toBe(true);
            expect(canShareItem({ item: onlineByServerId, server: subsonicServer })).toBe(false);
            expect(canShareItem({ item: libraryItem, server: null })).toBe(false);
        });
    });

    describe('canRateItem', () => {
        it('allows rating on LOCAL, NAVIDROME, SUBSONIC and denies JELLYFIN and online items', () => {
            expect(canRateItem({ item: libraryItem, server: localServer })).toBe(true);
            expect(canRateItem({ item: libraryItem, server: navidromeWithoutShare })).toBe(true);
            expect(canRateItem({ item: libraryItem, server: subsonicServer })).toBe(true);
            expect(canRateItem({ item: libraryItem, server: jellyfinServer })).toBe(false);
            expect(canRateItem({ item: onlineByServerId, server: localServer })).toBe(false);
            expect(canRateItem({ item: libraryItem, server: null })).toBe(false);
        });
    });

    describe('canFavoriteItem', () => {
        it('allows favorites on all library servers and denies online items or missing server', () => {
            expect(canFavoriteItem({ item: libraryItem, server: localServer })).toBe(true);
            expect(canFavoriteItem({ item: libraryItem, server: navidromeWithoutShare })).toBe(
                true,
            );
            expect(canFavoriteItem({ item: libraryItem, server: subsonicServer })).toBe(true);
            expect(canFavoriteItem({ item: libraryItem, server: jellyfinServer })).toBe(true);
            expect(canFavoriteItem({ item: onlineById, server: jellyfinServer })).toBe(false);
            expect(canFavoriteItem({ item: libraryItem, server: null })).toBe(false);
        });
    });

    describe('getServerSettingsCapabilities', () => {
        it('hides transcoding, path replace, and scrobble on LOCAL and when no server is active', () => {
            expect(getServerSettingsCapabilities(localServer)).toEqual({
                showPathReplace: false,
                showScrobble: false,
                showTranscoding: false,
            });
            expect(getServerSettingsCapabilities(null)).toEqual({
                showPathReplace: false,
                showScrobble: false,
                showTranscoding: false,
            });
        });

        it('shows transcoding, path replace, and scrobble on remote servers', () => {
            for (const server of [navidromeWithoutShare, subsonicServer, jellyfinServer]) {
                expect(getServerSettingsCapabilities(server)).toEqual({
                    showPathReplace: true,
                    showScrobble: true,
                    showTranscoding: true,
                });
            }
        });
    });
});
