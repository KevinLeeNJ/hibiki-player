/** Canonical TagLib property map (inlined to avoid bundling taglib-wasm into the renderer). */
const PROPERTIES: Record<string, { key: string; type: 'boolean' | 'string' }> = {
    acoustidFingerprint: { key: 'ACOUSTID_FINGERPRINT', type: 'string' },
    acoustidId: { key: 'ACOUSTID_ID', type: 'string' },
    album: { key: 'ALBUM', type: 'string' },
    albumArtist: { key: 'ALBUMARTIST', type: 'string' },
    albumArtistSort: { key: 'ALBUMARTISTSORT', type: 'string' },
    albumSort: { key: 'ALBUMSORT', type: 'string' },
    appleGaplessInfo: { key: 'ITUNSMPB', type: 'string' },
    appleSoundCheck: { key: 'ITUNNORM', type: 'string' },
    artist: { key: 'ARTIST', type: 'string' },
    artistSort: { key: 'ARTISTSORT', type: 'string' },
    asin: { key: 'ASIN', type: 'string' },
    barcode: { key: 'BARCODE', type: 'string' },
    bpm: { key: 'BPM', type: 'string' },
    catalogNumber: { key: 'CATALOGNUMBER', type: 'string' },
    comment: { key: 'COMMENT', type: 'string' },
    compilation: { key: 'COMPILATION', type: 'boolean' },
    composer: { key: 'COMPOSER', type: 'string' },
    composerSort: { key: 'COMPOSERSORT', type: 'string' },
    conductor: { key: 'CONDUCTOR', type: 'string' },
    copyright: { key: 'COPYRIGHT', type: 'string' },
    date: { key: 'DATE', type: 'string' },
    discNumber: { key: 'DISCNUMBER', type: 'string' },
    encodedBy: { key: 'ENCODEDBY', type: 'string' },
    encoding: { key: 'ENCODING', type: 'string' },
    genre: { key: 'GENRE', type: 'string' },
    grouping: { key: 'GROUPING', type: 'string' },
    involvedPeople: { key: 'INVOLVEDPEOPLE', type: 'string' },
    isrc: { key: 'ISRC', type: 'string' },
    itunesAdvisory: { key: 'ITUNESADVISORY', type: 'string' },
    label: { key: 'LABEL', type: 'string' },
    language: { key: 'LANGUAGE', type: 'string' },
    lyricist: { key: 'LYRICIST', type: 'string' },
    lyrics: { key: 'LYRICS', type: 'string' },
    media: { key: 'MEDIA', type: 'string' },
    mood: { key: 'MOOD', type: 'string' },
    musicbrainzArtistId: { key: 'MUSICBRAINZ_ARTISTID', type: 'string' },
    musicbrainzReleaseArtistId: { key: 'MUSICBRAINZ_ALBUMARTISTID', type: 'string' },
    musicbrainzReleaseGroupId: { key: 'MUSICBRAINZ_RELEASEGROUPID', type: 'string' },
    musicbrainzReleaseId: { key: 'MUSICBRAINZ_ALBUMID', type: 'string' },
    musicbrainzReleaseTrackId: { key: 'MUSICBRAINZ_RELEASETRACKID', type: 'string' },
    musicbrainzTrackId: { key: 'MUSICBRAINZ_TRACKID', type: 'string' },
    musicbrainzWorkId: { key: 'MUSICBRAINZ_WORKID', type: 'string' },
    originalAlbum: { key: 'ORIGINALALBUM', type: 'string' },
    originalArtist: { key: 'ORIGINALARTIST', type: 'string' },
    originalDate: { key: 'ORIGINALDATE', type: 'string' },
    podcastId: { key: 'PODCASTID', type: 'string' },
    podcastUrl: { key: 'PODCASTURL', type: 'string' },
    producer: { key: 'PRODUCER', type: 'string' },
    publisher: { key: 'PUBLISHER', type: 'string' },
    r128AlbumGain: { key: 'R128_ALBUM_GAIN', type: 'string' },
    r128TrackGain: { key: 'R128_TRACK_GAIN', type: 'string' },
    radioStationOwner: { key: 'RADIOSTATIONOWNER', type: 'string' },
    releaseType: { key: 'RELEASETYPE', type: 'string' },
    remixedBy: { key: 'REMIXER', type: 'string' },
    replayGainAlbumGain: { key: 'REPLAYGAIN_ALBUM_GAIN', type: 'string' },
    replayGainAlbumPeak: { key: 'REPLAYGAIN_ALBUM_PEAK', type: 'string' },
    replayGainTrackGain: { key: 'REPLAYGAIN_TRACK_GAIN', type: 'string' },
    replayGainTrackPeak: { key: 'REPLAYGAIN_TRACK_PEAK', type: 'string' },
    script: { key: 'SCRIPT', type: 'string' },
    subtitle: { key: 'SUBTITLE', type: 'string' },
    title: { key: 'TITLE', type: 'string' },
    titleSort: { key: 'TITLESORT', type: 'string' },
    totalDiscs: { key: 'DISCTOTAL', type: 'string' },
    totalTracks: { key: 'TRACKTOTAL', type: 'string' },
    trackNumber: { key: 'TRACKNUMBER', type: 'string' },
    work: { key: 'WORK', type: 'string' },
};

/** Tags pinned to the top of the editor table (most frequently edited). */
export const FIELD_PRIORITY: readonly string[] = [
    'title',
    'artist',
    'album',
    'albumArtist',
    'trackNumber',
    'discNumber',
    'date',
];

export interface KnownTag {
    key: string;
    tagName: string;
    type: TagFieldType;
}

/** Which form control to render for a tag row. */
export type TagFieldType = 'boolean' | 'number' | 'string' | 'textarea';

/**
 * Per-key type overrides and extras. Keys absent from PROPERTIES are appended as
 * extra entries.
 */
const TAG_CONFIG: Record<string, { type?: TagFieldType }> = {
    acoustidFingerprint: { type: 'textarea' },
    // extras not in PROPERTIES (common MusicBrainz Picard tags)
    ARTISTS: {},
    artistSort: {},
    bpm: { type: 'number' },
    catalogNumber: {},
    comment: { type: 'textarea' },
    composerSort: {},
    discNumber: {},
    lyrics: { type: 'textarea' },
    musicbrainzArtistId: {},
    musicbrainzReleaseArtistId: {},
    musicbrainzReleaseGroupId: {},
    musicbrainzReleaseId: {},
    musicbrainzReleaseTrackId: {},
    musicbrainzTrackId: {},
    musicbrainzWorkId: {},
    originalAlbum: {},
    originalArtist: {},
    originalDate: {},
    ORIGINALYEAR: { type: 'number' },
    RELEASECOUNTRY: { type: 'string' },
    RELEASESTATUS: { type: 'string' },
    RELEASETYPE: { type: 'string' },
    remixedBy: {},
    titleSort: {},
    totalDiscs: {},
    totalTracks: {},
    trackNumber: {},
};

/** Field definitions derived from taglib-wasm's PROPERTIES plus any extras in TAG_CONFIG. */
export const KNOWN_TAGS: KnownTag[] = [
    ...Object.entries(PROPERTIES).map(([key, prop]) => {
        const cfg = TAG_CONFIG[key];
        return {
            key,
            tagName: prop.key,
            type: cfg?.type ?? (prop.type as TagFieldType),
        };
    }),
    ...Object.entries(TAG_CONFIG)
        .filter(([key]) => !(key in PROPERTIES))
        .map(([key, cfg]) => ({
            key,
            tagName: key,
            type: cfg.type ?? ('string' as TagFieldType),
        })),
];

export const KNOWN_TAG_MAP = new Map(KNOWN_TAGS.map((t) => [t.key, t]));

/**
 * Resolves a raw tag name to its TagLib property key. Known tags return their
 * canonical key; unknown names are uppercased to match TagLib's wire format.
 */
export const resolveTagKey = (input: string): string => {
    const trimmed = input.trim();
    if (!trimmed) return trimmed;

    const exact = KNOWN_TAGS.find((tag) => tag.tagName === trimmed || tag.key === trimmed);
    if (exact) return exact.key;

    const lower = trimmed.toLowerCase();
    const insensitive = KNOWN_TAGS.find(
        (tag) => tag.tagName.toLowerCase() === lower || tag.key.toLowerCase() === lower,
    );
    if (insensitive) return insensitive.key;

    return trimmed.toUpperCase();
};
