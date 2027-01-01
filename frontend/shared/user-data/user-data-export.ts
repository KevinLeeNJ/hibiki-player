import { z } from 'zod';

import { removeSecrets, stripUrlSecrets } from './remove-secrets';

import { LyricsBindingRecord, lyricsBindingRecordSchema } from '/@/shared/backend/storage';
import { QueueData, QueueSong, ServerListItem, ServerType } from '/@/shared/types/domain-types';
import { PlayerRepeat, PlayerShuffle } from '/@/shared/types/types';

export const USER_DATA_FORMAT = 'hibiki-user-data';
export const USER_DATA_FORMAT_VERSION = 1;

const artistSchema = z.object({ id: z.string(), name: z.string() }).strict();

// Enough to show a queue entry and to load the song again after signing in.
const queueSongSchema = z
    .object({
        _serverId: z.string(),
        _serverType: z.nativeEnum(ServerType),
        _uniqueId: z.string(),
        album: z.string().nullable(),
        albumArtistName: z.string(),
        albumId: z.string(),
        artistName: z.string(),
        artists: z.array(artistSchema),
        duration: z.number(),
        id: z.string(),
        name: z.string(),
        size: z.number().nullable(),
        trackNumber: z.number(),
    })
    .strict();

const serverSchema = z
    .object({
        id: z.string(),
        isCurrent: z.boolean(),
        localFolders: z.array(z.string()).optional(),
        musicFolderId: z.array(z.string()).optional(),
        name: z.string(),
        preferInstantMix: z.boolean().optional(),
        preferRemoteUrl: z.boolean().optional(),
        remoteUrl: z.string().optional(),
        type: z.nativeEnum(ServerType),
        url: z.string(),
        username: z.string(),
    })
    .strict();

export const userDataExportSchema = z
    .object({
        appVersion: z.string(),
        exportedAt: z.string().datetime(),
        format: z.literal(USER_DATA_FORMAT),
        formatVersion: z.literal(USER_DATA_FORMAT_VERSION),
        lyricsBindings: z.array(lyricsBindingRecordSchema),
        queue: z
            .object({
                default: z.array(z.string()),
                index: z.number().int(),
                priority: z.array(z.string()),
                repeat: z.nativeEnum(PlayerRepeat),
                shuffle: z.nativeEnum(PlayerShuffle),
                shuffled: z.array(z.number().int()),
                songs: z.array(queueSongSchema),
            })
            .strict(),
        servers: z.array(serverSchema),
        settings: z.object({ values: z.record(z.unknown()), version: z.number().int() }).strict(),
    })
    .strict();

export type UserDataExport = z.infer<typeof userDataExportSchema>;

export interface UserDataSources {
    appVersion: string;
    currentServerId: null | string;
    exportedAt: Date;
    lyricsBindings: LyricsBindingRecord[];
    player: { index: number; repeat: PlayerRepeat; shuffle: PlayerShuffle };
    queue: QueueData;
    servers: ServerListItem[];
    settings: { version: number };
}

const toQueueSong = (song: QueueSong): z.infer<typeof queueSongSchema> => ({
    _serverId: song._serverId,
    _serverType: song._serverType,
    _uniqueId: song._uniqueId,
    album: song.album ?? null,
    albumArtistName: song.albumArtistName ?? '',
    albumId: song.albumId ?? '',
    artistName: song.artistName ?? '',
    artists: (song.artists ?? []).map(({ id, name }) => ({ id: id ?? '', name })),
    duration: song.duration || 0,
    id: song.id,
    name: song.name,
    size: song.size ?? null,
    trackNumber: song.trackNumber ?? 0,
});

// Copy known fields only: the stored server also carries sign-in credentials.
const toServer = (
    server: ServerListItem,
    currentServerId: null | string,
): z.infer<typeof serverSchema> => ({
    id: server.id,
    isCurrent: server.id === currentServerId,
    localFolders: server.localFolders,
    musicFolderId: server.musicFolderId,
    name: server.name,
    preferInstantMix: server.preferInstantMix,
    preferRemoteUrl: server.preferRemoteUrl,
    remoteUrl: server.remoteUrl ? stripUrlSecrets(server.remoteUrl) : undefined,
    type: server.type,
    url: stripUrlSecrets(server.url),
    username: server.username,
});

/** Build the versioned export. It carries no password, token or API key by construction. */
export const createUserDataExport = (sources: UserDataSources): UserDataExport => {
    const { version, ...settings } = sources.settings;
    const songs = sources.queue.default.flatMap((id) => sources.queue.songs[id] ?? []);
    const { default: order, priority, shuffled } = sources.queue;
    const data: UserDataExport = {
        appVersion: sources.appVersion,
        exportedAt: sources.exportedAt.toISOString(),
        format: USER_DATA_FORMAT,
        formatVersion: USER_DATA_FORMAT_VERSION,
        lyricsBindings: sources.lyricsBindings,
        queue: {
            default: order,
            priority,
            shuffled,
            ...sources.player,
            songs: songs.map(toQueueSong),
        },
        servers: sources.servers.map((server) => toServer(server, sources.currentServerId)),
        settings: { values: removeSecrets(settings) as Record<string, unknown>, version },
    };
    return userDataExportSchema.parse(data);
};
