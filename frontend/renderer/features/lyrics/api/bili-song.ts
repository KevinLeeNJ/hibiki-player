import {
    ONLINE_BILI_SERVER_ID,
    parseBiliSongId,
} from '/@/renderer/features/search/utils/streaming-track-to-song';
import { getLyricsSongMetadata } from '/@/shared/lyrics/song-identity';
import { LyricsSongMetadata, Song } from '/@/shared/types/domain-types';

export const isBiliMusic = (song?: null | Pick<Song, '_serverId' | 'id'>) =>
    song?._serverId === ONLINE_BILI_SERVER_ID && !!parseBiliSongId(song.id);

export function lyricsLookupMetadata(song: Song): LyricsSongMetadata {
    const metadata = getLyricsSongMetadata(song);
    if (!isBiliMusic(song)) return metadata;

    // Multi-part videos carry the collection title followed by " - P<n> <part>".
    const [video, part] = song.name.split(/\s+-\s+P\d+\b\s*/i, 2);
    const partName = part?.trim();
    const title = (partName && !/^(正片|完整版|MV|PV|video)$/i.test(partName) ? partName : video)
        .replace(/【[^】]*(?:字幕|歌词|高音质|无损|官方|4k|mv|pv)[^】]*】/gi, '')
        .replace(/\s+(?:official\s+)?(?:music video|mv|pv|lyrics?)\s*$/i, '')
        .trim();
    const quoted = title.match(/[《「『]([^》」』]+)[》」』]/);
    const pair = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    const name = (quoted?.[1] || pair?.[2] || title).trim() || metadata.name;
    const artist =
        quoted && pair?.[1].includes(quoted[0])
            ? pair[2].trim()
            : pair?.[1].trim() || (quoted && title.slice(0, quoted.index).trim());
    return {
        ...metadata,
        album: metadata.album === 'Bilibili' ? null : metadata.album,
        ...(artist
            ? { albumArtistName: artist, artistName: artist, artists: [{ name: artist }] }
            : {}),
        name,
    };
}
