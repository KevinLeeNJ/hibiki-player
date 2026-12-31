import cloneDeep from 'lodash/cloneDeep';
import mergeWith from 'lodash/mergeWith';
import { useMemo } from 'react';
import { generatePath } from 'react-router';
import { z } from 'zod';
import { devtools, persist, subscribeWithSelector } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { shallow } from 'zustand/shallow';
import { createWithEqualityFn } from 'zustand/traditional';

import i18n, { detectInitialLanguage } from '/@/i18n/i18n';
import {
    ALL_STREAMING_PLATFORMS,
    buildRegionPresetPatch,
    type RegionPreset,
} from '/@/renderer/features/settings/utils/region-presets';
import {
    DEFAULT_AUDIOMOTION_PRESET_ID,
    DEFAULT_AUDIOMOTION_SETTINGS,
} from '/@/renderer/features/visualizer/components/audiomotionanalyzer/presets';
import { getNativeWindowBarStyle } from '/@/renderer/platform/platform-chrome';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { AppRoute } from '/@/renderer/router/routes';
import { getEnvSettingsOverrides } from '/@/renderer/store/env-settings-overrides';
import { createListDefaults } from '/@/renderer/store/list-defaults';
import { migrateListColumns } from '/@/renderer/store/list-migrations';
import { mergeOverridingColumns } from '/@/renderer/store/utils';
import { FontValueSchema } from '/@/renderer/types/fonts';
import { sanitizeCss } from '/@/renderer/utils/sanitize';
import { replayGainModeSchema } from '/@/shared/backend/audio';
import { AppTheme } from '/@/shared/themes/app-theme-types';
import { LibraryItem, LyricSource, SavedCollection } from '/@/shared/types/domain-types';
import {
    FontType,
    ItemListKey,
    ListDisplayType,
    ListPaginationType,
    Platform,
    Play,
    PlayerType,
    TableColumn,
} from '/@/shared/types/types';
import { IMAGE_PLACEHOLDER_PRIORITIES } from '/@/shared/utils/image-hash';

type DeepPartial<T> = {
    [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};

const deepMergeIntoState = <T extends Record<string, any>>(
    state: T,
    updates: DeepPartial<T>,
): void => {
    // Skip 'actions' property
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { actions, ...updatesWithoutActions } = updates as any;

    // Use mergeWith to replace arrays instead of merging them by index
    mergeWith(state, updatesWithoutActions, (_objValue, srcValue) => {
        // If source value is an array, replace the entire array instead of merging
        if (Array.isArray(srcValue)) {
            return srcValue;
        }

        // Default merge behavior
        return undefined;
    });
};

export enum AlbumGroupItem {
    ALBUM_ARTISTS = 'albumArtists',
    DURATION = 'duration',
    GENRES = 'genres',
    RELEASE_DATE = 'releaseDate',
    RELEASE_TYPE = 'releaseType',
    RELEASE_YEAR = 'releaseYear',
    SIZE = 'size',
    SONG_COUNT = 'songCount',
}

export enum ArtistItem {
    BIOGRAPHY = 'biography',
    FAVORITE_SONGS = 'favoriteSongs',
    RECENT_ALBUMS = 'recentAlbums',
    SIMILAR_ARTISTS = 'similarArtists',
    TOP_SONGS = 'topSongs',
}

export enum ArtistReleaseTypeItem {
    APPEARS_ON = 'appearsOn',
    RELEASE_TYPE_ALBUM = 'releaseTypeAlbum',
    RELEASE_TYPE_AUDIO_DRAMA = 'releaseTypeAudioDrama',
    RELEASE_TYPE_AUDIOBOOK = 'releaseTypeAudiobook',
    RELEASE_TYPE_BROADCAST = 'releaseTypeBroadcast',
    RELEASE_TYPE_COMPILATION = 'releaseTypeCompilation',
    RELEASE_TYPE_DEMO = 'releaseTypeDemo',
    RELEASE_TYPE_DJ_MIX = 'releaseTypeDjMix',
    RELEASE_TYPE_EP = 'releaseTypeEp',
    RELEASE_TYPE_FIELD_RECORDING = 'releaseTypeFieldRecording',
    RELEASE_TYPE_INTERVIEW = 'releaseTypeInterview',
    RELEASE_TYPE_LIVE = 'releaseTypeLive',
    RELEASE_TYPE_MIXTAPE_STREET = 'releaseTypeMixtapeStreet',
    RELEASE_TYPE_OTHER = 'releaseTypeOther',
    RELEASE_TYPE_REMIX = 'releaseTypeRemix',
    RELEASE_TYPE_SINGLE = 'releaseTypeSingle',
    RELEASE_TYPE_SOUNDTRACK = 'releaseTypeSoundtrack',
    RELEASE_TYPE_SPOKENWORD = 'releaseTypeSpokenWord',
}

export enum BarAlign {
    BOTTOM = 'bottom',
    CENTER = 'center',
    TOP = 'top',
}

export enum BindingActions {
    BROWSER_BACK = 'browserBack',
    BROWSER_FORWARD = 'browserForward',
    FAVORITE_CURRENT_ADD = 'favoriteCurrentAdd',
    FAVORITE_CURRENT_REMOVE = 'favoriteCurrentRemove',
    FAVORITE_CURRENT_TOGGLE = 'favoriteCurrentToggle',
    FAVORITE_PREVIOUS_ADD = 'favoritePreviousAdd',
    FAVORITE_PREVIOUS_REMOVE = 'favoritePreviousRemove',
    FAVORITE_PREVIOUS_TOGGLE = 'favoritePreviousToggle',
    GLOBAL_SEARCH = 'globalSearch',
    LIST_NAVIGATE_TO_PAGE = 'listNavigateToPage',
    LIST_PLAY_DEFAULT = 'listPlayDefault',
    LIST_PLAY_LAST = 'listPlayLast',
    LIST_PLAY_NEXT = 'listPlayNext',
    LIST_PLAY_NOW = 'listPlayNow',
    LIST_SHOW_PLAYING_SONG = 'listShowPlayingSong',
    LOCAL_SEARCH = 'localSearch',
    MUTE = 'volumeMute',
    NAVIGATE_HOME = 'navigateHome',
    NEXT = 'next',
    NEXT_ALBUM = 'nextAlbum',
    PAUSE = 'pause',
    PLAY = 'play',
    PLAY_PAUSE = 'playPause',
    PREVIOUS = 'previous',
    PREVIOUS_ALBUM = 'previousAlbum',
    RATE_0 = 'rate0',
    RATE_1 = 'rate1',
    RATE_2 = 'rate2',
    RATE_3 = 'rate3',
    RATE_4 = 'rate4',
    RATE_5 = 'rate5',
    SHUFFLE = 'toggleShuffle',
    SKIP_BACKWARD = 'skipBackward',
    SKIP_FORWARD = 'skipForward',
    STOP = 'stop',
    TOGGLE_FULLSCREEN_PLAYER = 'toggleFullscreenPlayer',
    TOGGLE_QUEUE = 'toggleQueue',
    TOGGLE_REPEAT = 'toggleRepeat',
    VOLUME_DOWN = 'volumeDown',
    VOLUME_UP = 'volumeUp',
    ZOOM_IN = 'zoomIn',
    ZOOM_OUT = 'zoomOut',
}

export enum GenreTarget {
    ALBUM = 'album',
    TRACK = 'track',
}

export enum HomeItem {
    GENRES = 'genres',
    MOST_PLAYED = 'mostPlayed',
    PLAYLISTS = 'playlists',
    RANDOM = 'random',
    RECENTLY_ADDED = 'recentlyAdded',
    RECENTLY_PLAYED = 'recentlyPlayed',
    RECENTLY_RELEASED = 'recentlyReleased',
}

export enum PlayerbarSliderType {
    SLIDER = 'slider',
    WAVEFORM = 'waveform',
}

export enum PlayerItem {
    ALBUM = 'album',
    ARTIST = 'artist',
    BIT_DEPTH = 'bit_depth',
    BIT_RATE = 'bit_rate',
    BPM = 'bpm',
    CODEC = 'codec',
    DATE = 'date',
    DISC_NUMBER = 'disc_number',
    GENRES = 'genres',
    RELEASE_DATE = 'release_date',
    RELEASE_TYPE = 'release_type',
    RELEASE_YEAR = 'release_year',
    SAMPLE_RATE = 'sample_rate',
    TITLE = 'title',
    TRACK_NUMBER = 'track_number',
    YEAR = 'year',
}

export enum PlaylistTarget {
    ALBUM = 'album',
    TRACK = 'track',
}

// Preserve the string-literal unions used by settings imports and form controls.
const stringEnumSchema = <T extends string>(values: Record<string, T>) => {
    const [first, ...rest] = Object.values(values).map((value) => `${value}` as const);
    return z.enum([first, ...rest]);
};

// Older exports also contain the retired compilations section.
const ArtistItemSchema = z.enum([
    'biography',
    'compilations',
    'favoriteSongs',
    'recentAlbums',
    'similarArtists',
    'topSongs',
]);

const BindingActionsSchema = stringEnumSchema(BindingActions);

const AudioMotionSettingsSchema = z.object({
    barSpace: z.number().min(0).max(1),
    channelLayout: z.enum(['dual-combined', 'single']),
    colorMode: z.enum(['cover', 'gradient']),
    fadePeaks: z.boolean(),
    fftSize: z.number().int().min(1024).max(32768),
    fillAlpha: z.number().min(0).max(1),
    gradient: z.string(),
    gravity: z.number().min(0.1).max(20),
    ledBars: z.boolean(),
    linearBoost: z.number().min(1).max(10),
    lineWidth: z.number().min(0).max(10),
    lumiBars: z.boolean(),
    maxFreq: z.number().min(100).max(24000),
    minFreq: z.number().min(10).max(2000),
    mirror: z.number().int().min(-1).max(1),
    mode: z.number().int().min(0).max(10),
    opacity: z.number().min(0.1).max(1),
    peakFadeTime: z.number().min(0).max(5000),
    peakHoldTime: z.number().min(0).max(5000),
    peakLine: z.boolean(),
    presetId: z.string(),
    radial: z.boolean(),
    radius: z.number().min(0).max(1),
    reflexAlpha: z.number().min(0).max(1),
    reflexFit: z.boolean(),
    reflexRatio: z.number().min(0).max(1),
    showPeaks: z.boolean(),
    smoothing: z.number().min(0).max(0.95),
    weightingFilter: z.enum(['', 'A', 'B', 'C', 'D', 'Z']),
});

const VisualizerSettingsSchema = z.object({
    audiomotionanalyzer: AudioMotionSettingsSchema,
    type: z.literal('audiomotionanalyzer'),
});

const SortableItemSchema = <T extends z.ZodTypeAny>(itemSchema: T) =>
    z.object({
        disabled: z.boolean(),
        id: itemSchema,
    });

const ItemTableListColumnConfigSchema = z.object({
    align: z.enum(['center', 'end', 'start']),
    autoSize: z.boolean().optional(),
    id: z.nativeEnum(TableColumn),
    isEnabled: z.boolean(),
    pinned: z.union([z.literal('left'), z.literal('right'), z.literal(null)]),
    width: z.number(),
});

export type ItemTableListColumnConfig = z.infer<typeof ItemTableListColumnConfigSchema>;

const ItemGridListRowConfigSchema = z.object({
    align: z.enum(['center', 'end', 'start']),
    id: z.nativeEnum(TableColumn),
    isEnabled: z.boolean(),
});

export type ItemGridListRowConfig = z.infer<typeof ItemGridListRowConfigSchema>;

const ItemTableListPropsSchema = z.object({
    autoFitColumns: z.boolean(),
    columns: z.array(ItemTableListColumnConfigSchema),
    enableAlternateRowColors: z.boolean(),
    enableHeader: z.boolean(),
    enableHorizontalBorders: z.boolean(),
    enableRowHoverHighlight: z.boolean(),
    enableVerticalBorders: z.boolean(),
    size: z.enum(['compact', 'default', 'large']),
});

const ItemListConfigSchema = z.object({
    display: z.nativeEnum(ListDisplayType),
    grid: z.object({
        itemGap: z.enum(['lg', 'md', 'sm', 'xl', 'xs']),
        itemsPerRow: z.number(),
        itemsPerRowEnabled: z.boolean(),
        rows: z.array(ItemGridListRowConfigSchema),
        size: z.enum(['compact', 'default', 'large']),
    }),
    itemsPerPage: z.number(),
    pagination: z.nativeEnum(ListPaginationType),
    table: ItemTableListPropsSchema,
});

const TranscodingConfigSchema = z.object({
    bitrate: z.number().optional(),
    enabled: z.boolean(),
    format: z.string().optional(),
    maxSampleRate: z.number().optional(),
});

const MpvSettingsSchema = z.object({
    audioExclusiveMode: z.enum(['no', 'yes']),
    audioSampleRateHz: z.number().optional(),
    replayGainClip: z.boolean(),
    replayGainFallbackDB: z.number().optional(),
    replayGainMode: replayGainModeSchema,
    replayGainPreampDB: z.number().optional(),
});
const EqSettingsSchema = z.object({
    bands: z.array(
        z.object({
            freq: z.number(),
            gain: z.number(),
        }),
    ),
    enabled: z.boolean(),
    preamp: z.number(),
});

const CompressorSettingsSchema = z.object({
    attack: z.number(),
    enabled: z.boolean(),
    knee: z.number(),
    makeup: z.number(),
    ratio: z.number(),
    release: z.number(),
    threshold: z.number(),
});

const CssSettingsSchema = z.object({
    content: z.string().transform((val) => sanitizeCss(`<style>${val}`)),
    enabled: z.boolean(),
});

const FontSettingsSchema = z.object({
    builtIn: FontValueSchema,
    custom: z.string().nullable(),
    system: z.string().nullable(),
    type: z.nativeEnum(FontType),
});

const SkipButtonsSchema = z.object({
    enabled: z.boolean(),
    skipBackwardSeconds: z.number(),
    skipForwardSeconds: z.number(),
});

const PlayerbarSliderSchema = z.object({
    barAlign: z.enum(['top', 'bottom', 'center']),
    barGap: z.number(),
    barRadius: z.number(),
    barWidth: z.number(),
    loadingDelay: z.number(),
    stretched: z.boolean(),
    type: z.enum(['slider', 'waveform']),
});

export enum ShareExpirationUnit {
    DAY = 'day',
    HOUR = 'hour',
    MINUTE = 'minute',
    MONTH = 'month',
    SECOND = 'second',
    WEEK = 'week',
    YEAR = 'year',
}

export const GeneralSettingsSchema = z.object({
    accent: z
        .string()
        .refine(
            (val) => /^rgb\(\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})\s*,\s*([0-9]{1,3})\s*\)$/.test(val),
            {
                message: 'Accent must be a valid rgb() color string',
            },
        ),
    albumBackground: z.boolean(),
    albumGroupImageSize: z.number(),
    albumGroupItems: z.array(SortableItemSchema(stringEnumSchema(AlbumGroupItem))),
    albumGroupShowFavoriteRating: z.boolean(),
    albumGroupVerticalLayout: z.boolean(),
    artistBackground: z.boolean(),
    artistItems: z.array(SortableItemSchema(ArtistItemSchema)),
    artistRadioCount: z.number(),
    artistReleaseTypeItems: z.array(SortableItemSchema(stringEnumSchema(ArtistReleaseTypeItem))),
    autoSave: z.object({ count: z.number().min(0), enabled: z.boolean() }),
    bilibili: z.boolean(),
    blurExplicitImages: z.boolean(),
    buttonSize: z.number(),
    cacheMaxSizeMb: z.number().min(64).max(10240),
    collections: z.array(
        z.object({
            filterQueryString: z.string(),
            id: z.string(),
            name: z.string(),
            type: z.enum([LibraryItem.ALBUM, LibraryItem.SONG]),
        }),
    ),
    combinedLyricsAndVisualizer: z.boolean(),
    confirmQueueChanges: z.boolean(),
    enableGridMultiSelect: z.boolean(),
    externalLinks: z.boolean(),
    followCurrentSong: z.boolean(),
    followSystemTheme: z.boolean(),
    fullscreenAutoOpenTimeout: z.number().min(0).max(120),
    genreTarget: z.enum(['album', 'track']),
    homeFeature: z.boolean(),
    homeItems: z.array(SortableItemSchema(stringEnumSchema(HomeItem))),
    imagePlaceholderPriority: z.enum(IMAGE_PLACEHOLDER_PRIORITIES),
    imageRes: z.object({
        fullScreenPlayer: z.number(),
        header: z.number(),
        itemCard: z.number(),
        sidebar: z.number(),
        table: z.number(),
    }),
    kugou: z.boolean(),
    language: z.string(),
    lastFM: z.boolean(),
    lastfmApiKey: z.string(),
    listenBrainz: z.boolean(),
    microtonalPitchControls: z.boolean(),
    musicBrainz: z.boolean(),
    nativeAspectRatio: z.boolean(),
    nativeSpotify: z.boolean(),
    netease: z.boolean(),
    passwordStore: z.string().optional(),
    pathReplace: z.string(),
    pathReplaceWith: z.string(),
    playButtonBehavior: z.nativeEnum(Play),
    playerbarOpenDrawer: z.boolean(),
    playerbarSlider: PlayerbarSliderSchema,
    playerItems: z.array(SortableItemSchema(stringEnumSchema(PlayerItem))),
    playlistTarget: z.enum(['album', 'track']),
    primaryShade: z.number().min(0).max(9),
    qobuz: z.boolean(),
    qqMusic: z.boolean(),
    resume: z.boolean(),
    shareExpiration: z.object({
        amount: z.number().int().min(1),
        unit: z.nativeEnum(ShareExpirationUnit),
        useServerDefault: z.boolean(),
    }),
    showFavorites: z.boolean(),
    showLyricsInSidebar: z.boolean(),
    showQueueInSidebar: z.boolean(),
    showRatings: z.boolean(),
    showVisualizerInSidebar: z.boolean(),
    sidebarCollapsedNavigation: z.boolean(),
    sidebarImageEnabled: z.boolean(),
    sidebarItems: z.array(
        z.object({
            disabled: z.boolean(),
            id: z.string(),
            label: z.string(),
            route: z.string(),
        }),
    ),
    sidebarPanelOrder: z.array(z.enum(['queue', 'lyrics', 'visualizer'])),
    sidebarPlaylistFolders: z.boolean(),
    sidebarPlaylistFolderSeparator: z.string().min(1),
    sidebarPlaylistFolderTreeIndent: z.number().int().min(0).max(64),
    sidebarPlaylistFolderTreeLineColor: z.string(),
    sidebarPlaylistFolderView: z.enum(['single', 'tree', 'navigation']),
    sidebarPlaylistList: z.boolean(),
    sidebarPlaylistListFilterRegex: z.string(),
    sidebarPlaylistMode: z.enum(['compact', 'expanded']),
    sidebarPlaylistSorting: z.boolean(),
    sideQueueType: z.enum(['sideDrawerQueue', 'sideQueue']),
    skipButtons: SkipButtonsSchema,
    spotify: z.boolean(),
    // Accepts either a built-in AppTheme id or a custom theme id (the
    // filename, without extension, of a JSON file in the themes folder).
    // Custom theme ids aren't statically known, so this can't be a
    // nativeEnum(AppTheme) any more; getAppTheme() falls back to the
    // default theme if the stored id doesn't resolve to anything.
    theme: z.string(),
    upNextQueue: z.boolean(),
    useThemeAccentColor: z.boolean(),
    useThemePrimaryShade: z.boolean(),
    volumeWheelStep: z.number(),
    volumeWidth: z.number(),
    zoomFactor: z.number(),
});

const HotkeyBindingSchema = z.object({
    allowGlobal: z.boolean(),
    hotkey: z.string(),
    isGlobal: z.boolean(),
});

const HotkeysSettingsSchema = z.object({
    bindings: z
        .record(BindingActionsSchema, HotkeyBindingSchema)
        .refine((obj): obj is Required<typeof obj> =>
            BindingActionsSchema.options.every((key) => obj[key] != null),
        ),
    globalMediaHotkeys: z.boolean(),
});

const LyricsDisplaySettingsSchema = z.object({
    fontSize: z.number(),
    fontSizeUnsync: z.number(),
    gapUnsync: z.number(),
    paddingLeft: z.number(),
    paddingRight: z.number(),
});

const LyricsSettingsSchema = z.object({
    alignment: z.enum(['center', 'left', 'right']),
    delayMs: z.number(),
    enableAutoTranslation: z.boolean(),
    enableFurigana: z.boolean().optional(),
    enableRomaji: z.boolean().optional(),
    fetch: z.boolean(),
    fetchTranslation: z.boolean(),
    followScrollAlignment: z.number(),
    ignoreTitleTranslation: z.boolean(),
    preferLocalLyrics: z.boolean(),
    pseudoKaraoke: z.boolean().optional(),
    showMatch: z.boolean(),
    showProvider: z.boolean(),
    sources: z.array(z.nativeEnum(LyricSource)),
    translationApiKey: z.string(),
    translationApiProvider: z.string().nullable(),
    translationTargetLanguage: z.string().nullable(),
});

const ScrobbleSettingsSchema = z.object({
    enabled: z.boolean(),
    minimumMode: z.enum(['both', 'percentage', 'seconds']),
    notify: z.boolean(),
    scrobbleAtDuration: z.number(),
    scrobbleAtPercentage: z.number(),
    streamingEnabled: z.boolean(),
});

const PlayerFilterFieldSchema = z.enum([
    'name',
    'albumArtist',
    'artist',
    'duration',
    'genre',
    'year',
    'releaseYear',
    'note',
    'path',
    'playCount',
    'favorite',
    'rating',
]);

const PlayerFilterOperatorSchema = z.enum([
    'is',
    'isNot',
    'contains',
    'notContains',
    'startsWith',
    'endsWith',
    'regex',
    'gt',
    'lt',
    'inTheRange',
    'before',
    'after',
    'beforeDate',
    'afterDate',
    'inTheRangeDate',
    'inTheLast',
    'notInTheLast',
]);

const PlayerFilterSchema = z.object({
    field: PlayerFilterFieldSchema,
    id: z.string(),
    isEnabled: z.boolean().optional(),
    operator: PlayerFilterOperatorSchema,
    value: z.union([
        z.string(),
        z.number(),
        z.boolean(),
        z.array(z.union([z.string(), z.number()])),
    ]),
});

const PlaybackSettingsSchema = z.object({
    audioFadeOnStatusChange: z.boolean(),
    compressor: CompressorSettingsSchema,
    equalizer: EqSettingsSchema,
    filters: z.array(PlayerFilterSchema),
    mediaSession: z.boolean(),
    mpvProperties: MpvSettingsSchema,
    nativeAudioDeviceId: z.string().nullable().optional(),
    preservePitch: z.boolean(),
    previousLocalVolume: z.number().min(0).max(100).optional(),
    previousPlayerType: z.nativeEnum(PlayerType).optional(),
    scrobble: ScrobbleSettingsSchema,
    transcode: TranscodingConfigSchema,
    type: z.nativeEnum(PlayerType),
    webAudio: z.boolean(),
});

const WindowSettingsSchema = z.object({
    disableAutoUpdate: z.boolean(),
    exitToTray: z.boolean(),
    minimizeToTray: z.boolean(),
    preventSleepOnPlayback: z.boolean(),
    preventSuspendOnPlayback: z.boolean(),
    releaseChannel: z.enum(['alpha', 'beta', 'latest']),
    startMinimized: z.boolean(),
    tray: z.boolean(),
    windowBarStyle: z.nativeEnum(Platform),
    windowBarTrackinfo: z.boolean(),
});

const QueryBuilderSettingsSchema = z.object({
    tag: z.array(
        z.object({
            label: z.string(),
            type: z.enum(['boolean', 'date', 'dateRange', 'number', 'playlist', 'string']),
            value: z.string(),
        }),
    ),
});

export const AUTO_DJ_MODE = {
    ALBUMS: 'albums',
    SONGS: 'songs',
} as const;

export const AUTO_DJ_STRATEGY = {
    LIBRARY_RANDOM: 'library_random',
    SIMILAR: 'similar',
} as const;

export type AutoDJStrategy = (typeof AUTO_DJ_STRATEGY)[keyof typeof AUTO_DJ_STRATEGY];

const autoDjStrategyEnum = z.enum(['similar', 'library_random']);

const AutoDJSettingsSchema = z.object({
    albumStrategy: autoDjStrategyEnum,
    allowDuplicates: z.boolean(),
    enabled: z.boolean(),
    itemCount: z.number(),
    mode: z.enum(['songs', 'albums']),
    onlySimilar: z.boolean(),
    songStrategy: autoDjStrategyEnum,
    timing: z.number(),
});

export const ScrobbleMinimumMode = {
    BOTH: 'both',
    PERCENTAGE: 'percentage',
    SECONDS: 'seconds',
} as const;

export type ScrobbleMinimumMode = (typeof ScrobbleMinimumMode)[keyof typeof ScrobbleMinimumMode];

/**
 * This schema is used for validation of the imported settings json
 */
const OnlineSearchSettingsSchema = z.object({
    enabled: z.boolean(),
    mixIntoLibrary: z.boolean().default(true),
    platforms: z.array(z.enum(['wy', 'tx', 'kg', 'bili'])),
});

const LocalRecommendationSettingsSchema = z.object({
    enabled: z.boolean(),
    mirrorUrl: z.string(),
});

const OnboardingSettingsSchema = z.object({
    completed: z.boolean(),
    tourActive: z.boolean(),
    tourCompleted: z.boolean(),
    tourStep: z.number(),
});

export type LocalRecommendationSettings = z.infer<typeof LocalRecommendationSettingsSchema>;
export type OnboardingSettings = z.infer<typeof OnboardingSettingsSchema>;
export type OnlineSearchSettings = z.infer<typeof OnlineSearchSettingsSchema>;

export const ValidationSettingsStateSchema = z.object({
    autoDJ: AutoDJSettingsSchema,
    css: CssSettingsSchema,
    font: FontSettingsSchema,
    general: GeneralSettingsSchema,
    hotkeys: HotkeysSettingsSchema,
    lists: z.record(z.nativeEnum(ItemListKey), ItemListConfigSchema),
    localRecommendation: LocalRecommendationSettingsSchema,
    lyrics: LyricsSettingsSchema,
    lyricsDisplay: z.record(z.string(), LyricsDisplaySettingsSchema),
    onboarding: OnboardingSettingsSchema,
    onlineSearch: OnlineSearchSettingsSchema,
    playback: PlaybackSettingsSchema,
    queryBuilder: QueryBuilderSettingsSchema,
    regionPreset: z.enum(['china', 'global']).nullable(),
    tab: z.string(),
    visualizer: VisualizerSettingsSchema,
    window: WindowSettingsSchema,
});

export const SettingsStateSchema = ValidationSettingsStateSchema;

export enum SidebarItem {
    ALBUMS = 'Albums',
    ARTISTS = 'Artists',
    ARTISTS_ALL = 'Artists-all',
    COLLECTIONS = 'Collections',
    FAVORITES = 'Favorites',
    FOLDERS = 'Folders',
    GENRES = 'Genres',
    HOME = 'Home',
    NOW_PLAYING = 'Now Playing',
    PLAYLISTS = 'Playlists',
    SEARCH = 'Search',
    SETTINGS = 'Settings',
    TRACKS = 'Tracks',
}

export type DataGridProps = ItemListSettings['grid'];
export type DataTableProps = z.infer<typeof ItemTableListPropsSchema>;

export type ItemListSettings = z.infer<typeof ItemListConfigSchema>;

export type PlayerFilter = z.infer<typeof PlayerFilterSchema>;

export type PlayerFilterField = z.infer<typeof PlayerFilterFieldSchema>;

export type PlayerFilterOperator = z.infer<typeof PlayerFilterOperatorSchema>;
export interface SettingsSlice extends z.infer<typeof SettingsStateSchema> {
    actions: {
        addCollection: (collection: SavedCollection) => void;
        applyRegionPreset: (preset: RegionPreset) => void;
        removeCollection: (id: string) => void;
        reset: () => void;
        resetSampleRate: () => void;
        setAlbumGroupItems: (items: SortableItem<AlbumGroupItem>[]) => void;
        setArtistItems: (item: SortableItem<ArtistItem>[]) => void;
        setArtistReleaseTypeItems: (item: SortableItem<ArtistReleaseTypeItem>[]) => void;
        setGenreBehavior: (target: GenreTarget) => void;
        setHomeItems: (item: SortableItem<HomeItem>[]) => void;
        setList: (type: ItemListKey, data: DeepPartial<ItemListSettings>) => void;
        setOnboarding: (patch: Partial<OnboardingSettings>) => void;
        setPlaybackFilters: (filters: PlayerFilter[]) => void;
        setPlayerItems: (items: SortableItem<PlayerItem>[]) => void;
        setPlaylistBehavior: (target: PlaylistTarget) => void;
        setSettings: (data: DeepPartial<SettingsState>) => void;
        setSidebarItems: (items: SidebarItemType[]) => void;
        setTable: (type: ItemListKey, data: DataTableProps) => void;
        setTranscodingConfig: (config: TranscodingConfig) => void;
        startOnboardingTour: () => void;
        updateCollection: (id: string, updates: Partial<Omit<SavedCollection, 'id'>>) => void;
    };
}
export interface SettingsState extends z.infer<typeof SettingsStateSchema> {}

export type SidebarItemType = z.infer<typeof GeneralSettingsSchema>['sidebarItems'][number];

export type SideQueueType = z.infer<typeof GeneralSettingsSchema>['sideQueueType'];

export type SortableItem<T extends string> = {
    disabled: boolean;
    id: T;
};

export type TranscodingConfig = z.infer<typeof TranscodingConfigSchema>;

export type VersionedSettings = SettingsState & { version: number };

export const playerItems: SortableItem<PlayerItem>[] = [
    PlayerItem.ALBUM,
    PlayerItem.ARTIST,
    PlayerItem.TITLE,
    PlayerItem.BIT_DEPTH,
    PlayerItem.BIT_RATE,
    PlayerItem.BPM,
    PlayerItem.CODEC,
    PlayerItem.DATE,
    PlayerItem.DISC_NUMBER,
    PlayerItem.GENRES,
    PlayerItem.RELEASE_DATE,
    PlayerItem.RELEASE_TYPE,
    PlayerItem.RELEASE_YEAR,
    PlayerItem.SAMPLE_RATE,
    PlayerItem.TRACK_NUMBER,
    PlayerItem.YEAR,
].map((id) => ({ disabled: true, id }));

const sidebarItem = (
    id: string,
    label: string,
    route: string,
    disabled = false,
): SidebarItemType => ({ disabled, id, label, route });

export const sidebarItems: SidebarItemType[] = [
    sidebarItem('Now Playing', i18n.t('page.sidebar.nowPlaying'), AppRoute.NOW_PLAYING, true),
    sidebarItem(
        'Search',
        i18n.t('page.sidebar.search'),
        generatePath(AppRoute.SEARCH, { itemType: LibraryItem.SONG }),
        true,
    ),
    sidebarItem('Home', i18n.t('page.sidebar.home'), AppRoute.HOME),
    sidebarItem('Favorites', i18n.t('page.sidebar.favorites'), AppRoute.FAVORITES),
    sidebarItem('Albums', i18n.t('page.sidebar.albums'), AppRoute.LIBRARY_ALBUMS),
    sidebarItem('Tracks', i18n.t('page.sidebar.tracks'), AppRoute.LIBRARY_SONGS),
    sidebarItem('Artists', i18n.t('page.sidebar.albumArtists'), AppRoute.LIBRARY_ALBUM_ARTISTS),
    sidebarItem('Artists-all', i18n.t('page.sidebar.artists'), AppRoute.LIBRARY_ARTISTS),
    sidebarItem('Genres', i18n.t('page.sidebar.genres'), AppRoute.LIBRARY_GENRES),
    sidebarItem('Folders', i18n.t('page.sidebar.folders'), AppRoute.LIBRARY_FOLDERS),
    sidebarItem('Playlists', i18n.t('page.sidebar.playlists'), AppRoute.PLAYLISTS, true),
    sidebarItem('Collections', i18n.t('page.sidebar.collections'), ''),
    sidebarItem('Settings', i18n.t('page.sidebar.settings'), AppRoute.SETTINGS, true),
];

const defaultHomeItemOrder: HomeItem[] = [
    HomeItem.GENRES,
    HomeItem.RANDOM,
    HomeItem.RECENTLY_ADDED,
    HomeItem.RECENTLY_RELEASED,
    HomeItem.RECENTLY_PLAYED,
    HomeItem.MOST_PLAYED,
    HomeItem.PLAYLISTS,
];

const homeItems = defaultHomeItemOrder.map((id) => ({
    disabled: false,
    id,
}));

const artistItems = Object.values(ArtistItem).map((item) => ({
    disabled: false,
    id: item,
}));

const artistReleaseTypeItems = Object.values(ArtistReleaseTypeItem).map((item) => ({
    disabled: false,
    id: item,
}));

const albumGroupItems: SortableItem<AlbumGroupItem>[] = [
    { disabled: false, id: AlbumGroupItem.ALBUM_ARTISTS },
    { disabled: true, id: AlbumGroupItem.RELEASE_DATE },
    { disabled: true, id: AlbumGroupItem.RELEASE_YEAR },
    { disabled: true, id: AlbumGroupItem.SONG_COUNT },
    { disabled: true, id: AlbumGroupItem.DURATION },
    { disabled: true, id: AlbumGroupItem.RELEASE_TYPE },
    { disabled: true, id: AlbumGroupItem.GENRES },
    { disabled: true, id: AlbumGroupItem.SIZE },
];

// Window bar style is always fixed to the host OS native chrome (Windows -> Windows,
// macOS -> macOS overlay traffic lights, Linux -> native frame, Web -> hidden).
const normalizeWindowBarStyle = <T extends { window?: { windowBarStyle?: Platform } }>(
    state: T,
): T => {
    if (state.window) {
        state.window.windowBarStyle = getNativeWindowBarStyle();
    }
    return state;
};

const initialState: SettingsState = {
    autoDJ: {
        albumStrategy: AUTO_DJ_STRATEGY.SIMILAR,
        allowDuplicates: false,
        enabled: false,
        itemCount: 5,
        mode: 'songs',
        onlySimilar: false,
        songStrategy: AUTO_DJ_STRATEGY.SIMILAR,
        timing: 1,
    },
    css: {
        content: '',
        enabled: false,
    },
    font: {
        builtIn: 'System UI',
        custom: null,
        system: null,
        type: FontType.BUILT_IN,
    },
    general: {
        accent: 'rgb(53, 116, 252)',
        albumBackground: false,
        albumGroupImageSize: 0,
        albumGroupItems,
        albumGroupShowFavoriteRating: true,
        albumGroupVerticalLayout: true,
        artistBackground: true,
        artistItems,
        artistRadioCount: 20,
        artistReleaseTypeItems,
        autoSave: {
            count: 10,
            enabled: false,
        },
        bilibili: false,
        blurExplicitImages: false,
        buttonSize: 15,
        cacheMaxSizeMb: 512,
        collections: [],
        combinedLyricsAndVisualizer: false,
        confirmQueueChanges: true,
        enableGridMultiSelect: false,
        externalLinks: true,
        followCurrentSong: true,
        followSystemTheme: false,
        fullscreenAutoOpenTimeout: 0,
        genreTarget: GenreTarget.TRACK,
        homeFeature: true,
        homeItems,
        imagePlaceholderPriority: 'thumbhash',
        imageRes: {
            fullScreenPlayer: 1000,
            header: 360,
            itemCard: 360,
            sidebar: 360,
            table: 160,
        },
        kugou: false,
        language: detectInitialLanguage(getDesktopBridge()?.runtimeInfo?.locale),
        lastFM: true,
        lastfmApiKey: '',
        listenBrainz: true,
        microtonalPitchControls: false,
        musicBrainz: true,
        nativeAspectRatio: false,
        nativeSpotify: false,
        netease: true,
        passwordStore: undefined,
        pathReplace: '',
        pathReplaceWith: '',
        playButtonBehavior: Play.NOW,
        playerbarOpenDrawer: false,
        playerbarSlider: {
            barAlign: BarAlign.CENTER,
            barGap: 1,
            barRadius: 4,
            barWidth: 2,
            loadingDelay: 0,
            stretched: false,
            type: PlayerbarSliderType.SLIDER,
        },
        playerItems,
        playlistTarget: PlaylistTarget.TRACK,
        primaryShade: 6,
        qobuz: true,
        qqMusic: true,
        resume: true,
        shareExpiration: {
            amount: 1,
            unit: ShareExpirationUnit.YEAR,
            useServerDefault: false,
        },
        showFavorites: true,
        showLyricsInSidebar: true,
        showQueueInSidebar: true,
        showRatings: true,
        showVisualizerInSidebar: true,
        sidebarCollapsedNavigation: true,
        sidebarImageEnabled: true,
        sidebarItems,
        sidebarPanelOrder: ['queue', 'lyrics', 'visualizer'],
        sidebarPlaylistFolders: false,
        sidebarPlaylistFolderSeparator: '/',
        sidebarPlaylistFolderTreeIndent: 16,
        sidebarPlaylistFolderTreeLineColor: '',
        sidebarPlaylistFolderView: 'tree',
        sidebarPlaylistList: true,
        sidebarPlaylistListFilterRegex: '',
        sidebarPlaylistMode: 'expanded',
        sidebarPlaylistSorting: false,
        sideQueueType: 'sideQueue',
        skipButtons: {
            enabled: false,
            skipBackwardSeconds: 5,
            skipForwardSeconds: 10,
        },
        spotify: true,
        theme: AppTheme.DEFAULT_DARK,
        upNextQueue: true,
        useThemeAccentColor: false,
        useThemePrimaryShade: true,
        volumeWheelStep: 5,
        volumeWidth: 70,
        zoomFactor: 100,
    },
    hotkeys: {
        bindings: {
            browserBack: { allowGlobal: false, hotkey: '', isGlobal: false },
            browserForward: { allowGlobal: false, hotkey: '', isGlobal: false },
            favoriteCurrentAdd: { allowGlobal: true, hotkey: '', isGlobal: false },
            favoriteCurrentRemove: { allowGlobal: true, hotkey: '', isGlobal: false },
            favoriteCurrentToggle: { allowGlobal: true, hotkey: '', isGlobal: false },
            favoritePreviousAdd: { allowGlobal: true, hotkey: '', isGlobal: false },
            favoritePreviousRemove: { allowGlobal: true, hotkey: '', isGlobal: false },
            favoritePreviousToggle: { allowGlobal: true, hotkey: '', isGlobal: false },
            globalSearch: { allowGlobal: false, hotkey: 'mod+k', isGlobal: false },
            listNavigateToPage: { allowGlobal: false, hotkey: 'mod+g', isGlobal: false },
            listPlayDefault: { allowGlobal: false, hotkey: 'enter', isGlobal: false },
            listPlayLast: { allowGlobal: false, hotkey: '', isGlobal: false },
            listPlayNext: { allowGlobal: false, hotkey: '', isGlobal: false },
            listPlayNow: { allowGlobal: false, hotkey: '', isGlobal: false },
            listShowPlayingSong: { allowGlobal: false, hotkey: 'mod+l', isGlobal: false },
            localSearch: { allowGlobal: false, hotkey: 'mod+f', isGlobal: false },
            navigateHome: { allowGlobal: false, hotkey: '', isGlobal: false },
            next: { allowGlobal: true, hotkey: '', isGlobal: false },
            nextAlbum: { allowGlobal: true, hotkey: '', isGlobal: false },
            pause: { allowGlobal: true, hotkey: '', isGlobal: false },
            play: { allowGlobal: true, hotkey: '', isGlobal: false },
            playPause: { allowGlobal: true, hotkey: 'space', isGlobal: false },
            previous: { allowGlobal: true, hotkey: '', isGlobal: false },
            previousAlbum: { allowGlobal: true, hotkey: '', isGlobal: false },
            rate0: { allowGlobal: true, hotkey: '', isGlobal: false },
            rate1: { allowGlobal: true, hotkey: '', isGlobal: false },
            rate2: { allowGlobal: true, hotkey: '', isGlobal: false },
            rate3: { allowGlobal: true, hotkey: '', isGlobal: false },
            rate4: { allowGlobal: true, hotkey: '', isGlobal: false },
            rate5: { allowGlobal: true, hotkey: '', isGlobal: false },
            skipBackward: { allowGlobal: true, hotkey: '', isGlobal: false },
            skipForward: { allowGlobal: true, hotkey: '', isGlobal: false },
            stop: { allowGlobal: true, hotkey: '', isGlobal: false },
            toggleFullscreenPlayer: { allowGlobal: false, hotkey: '', isGlobal: false },
            toggleQueue: { allowGlobal: false, hotkey: '', isGlobal: false },
            toggleRepeat: { allowGlobal: true, hotkey: '', isGlobal: false },
            toggleShuffle: { allowGlobal: true, hotkey: '', isGlobal: false },
            volumeDown: { allowGlobal: true, hotkey: '', isGlobal: false },
            volumeMute: { allowGlobal: true, hotkey: '', isGlobal: false },
            volumeUp: { allowGlobal: true, hotkey: '', isGlobal: false },
            zoomIn: { allowGlobal: false, hotkey: '', isGlobal: false },
            zoomOut: { allowGlobal: false, hotkey: '', isGlobal: false },
        },
        globalMediaHotkeys: true,
    },
    lists: createListDefaults(),
    localRecommendation: {
        enabled: false,
        mirrorUrl: '',
    },
    lyrics: {
        alignment: 'left',
        delayMs: 0,
        enableAutoTranslation: false,
        enableFurigana: false,
        enableRomaji: false,
        fetch: true,
        fetchTranslation: false,
        followScrollAlignment: 0,
        ignoreTitleTranslation: true,
        preferLocalLyrics: false,
        pseudoKaraoke: true,
        showMatch: false,
        showProvider: false,
        sources: [LyricSource.NETEASE, LyricSource.LRCLIB],
        translationApiKey: '',
        translationApiProvider: '',
        translationTargetLanguage: 'en',
    },
    lyricsDisplay: {
        default: {
            fontSize: 24,
            fontSizeUnsync: 24,
            gapUnsync: 24,
            paddingLeft: 0,
            paddingRight: 0,
        },
    },
    onboarding: {
        completed: false,
        tourActive: false,
        tourCompleted: false,
        tourStep: 0,
    },
    onlineSearch: {
        enabled: true,
        mixIntoLibrary: true,
        platforms: [...ALL_STREAMING_PLATFORMS],
    },
    playback: {
        audioFadeOnStatusChange: true,
        compressor: {
            attack: 20,
            enabled: false,
            knee: 2.83,
            makeup: 6,
            ratio: 4,
            release: 250,
            threshold: -24,
        },
        equalizer: {
            bands: [
                { freq: 31.5, gain: 0 },
                { freq: 63, gain: 0 },
                { freq: 125, gain: 0 },
                { freq: 250, gain: 0 },
                { freq: 500, gain: 0 },
                { freq: 1000, gain: 0 },
                { freq: 2000, gain: 0 },
                { freq: 3000, gain: 0 },
                { freq: 4000, gain: 0 },
                { freq: 6300, gain: 0 },
                { freq: 10000, gain: 0 },
                { freq: 16000, gain: 0 },
            ],
            enabled: false,
            preamp: 0,
        },
        filters: [],
        mediaSession: false,
        mpvProperties: {
            audioExclusiveMode: 'no',
            audioSampleRateHz: 0,
            replayGainClip: true,
            replayGainFallbackDB: undefined,
            replayGainMode: 'no',
            replayGainPreampDB: 0,
        },
        nativeAudioDeviceId: 'default',
        preservePitch: true,
        previousLocalVolume: undefined,
        previousPlayerType: undefined,
        scrobble: {
            enabled: true,
            minimumMode: ScrobbleMinimumMode.BOTH,
            notify: false,
            scrobbleAtDuration: 240,
            scrobbleAtPercentage: 75,
            streamingEnabled: true,
        },
        transcode: {
            enabled: false,
        },
        type: PlayerType.LOCAL,
        webAudio: true,
    },
    queryBuilder: {
        tag: [],
    },
    regionPreset: null,
    tab: 'appearance',
    visualizer: {
        audiomotionanalyzer: { ...DEFAULT_AUDIOMOTION_SETTINGS },
        type: 'audiomotionanalyzer',
    },
    window: {
        disableAutoUpdate: false,
        exitToTray: false,
        minimizeToTray: false,
        preventSleepOnPlayback: false,
        preventSuspendOnPlayback: false,
        releaseChannel: 'latest',
        startMinimized: false,
        tray: true,
        windowBarStyle: getNativeWindowBarStyle(),
        windowBarTrackinfo: true,
    },
};

const initialStateWithEnv = mergeWith(
    cloneDeep(initialState),
    getEnvSettingsOverrides(),
) as SettingsState;

export const useSettingsStore = createWithEqualityFn<SettingsSlice>()(
    persist(
        devtools(
            subscribeWithSelector(
                immer((set) => ({
                    actions: {
                        addCollection: (collection: SavedCollection) => {
                            set((state) => {
                                state.general.collections.push(collection);
                            });
                        },
                        applyRegionPreset: (preset: RegionPreset) => {
                            const patch = buildRegionPresetPatch(preset);
                            set((state) => {
                                deepMergeIntoState(state, patch);
                            });
                        },
                        removeCollection: (id: string) => {
                            set((state) => {
                                state.general.collections = state.general.collections.filter(
                                    (c) => c.id !== id,
                                );
                            });
                        },
                        reset: () => {
                            localStorage.removeItem('store_settings');
                            window.location.reload();
                        },
                        resetSampleRate: () => {
                            set((state) => {
                                state.playback.mpvProperties.audioSampleRateHz = 0;
                            });
                        },
                        setAlbumGroupItems: (items: SortableItem<AlbumGroupItem>[]) => {
                            set((state) => {
                                state.general.albumGroupItems = items;
                            });
                        },
                        setArtistItems: (items) => {
                            set((state) => {
                                state.general.artistItems = items;
                            });
                        },
                        setArtistReleaseTypeItems: (
                            items: SortableItem<ArtistReleaseTypeItem>[],
                        ) => {
                            set((state) => {
                                state.general.artistReleaseTypeItems = items;
                            });
                        },
                        setGenreBehavior: (target: GenreTarget) => {
                            set((state) => {
                                state.general.genreTarget = target;
                            });
                        },
                        setHomeItems: (items: SortableItem<HomeItem>[]) => {
                            set((state) => {
                                state.general.homeItems = items;
                            });
                        },
                        setList: (type: ItemListKey, data: DeepPartial<ItemListSettings>) => {
                            set((state) => {
                                const listState = state.lists[type];

                                if (listState && data.table) {
                                    Object.assign(listState.table, data.table);
                                    delete data.table;
                                }

                                if (listState && data.grid) {
                                    Object.assign(listState.grid, data.grid);
                                    delete data.grid;
                                }

                                if (listState) {
                                    Object.assign(listState, data);
                                }
                            });
                        },
                        setOnboarding: (patch: Partial<OnboardingSettings>) => {
                            set((state) => {
                                Object.assign(state.onboarding, patch);
                            });
                        },
                        setPlaybackFilters: (filters: PlayerFilter[]) => {
                            set((state) => {
                                state.playback.filters = filters;
                            });
                        },
                        setPlayerItems: (items: SortableItem<PlayerItem>[]) => {
                            set((state) => {
                                state.general.playerItems = items;
                            });
                        },
                        setPlaylistBehavior: (target: PlaylistTarget) => {
                            set((state) => {
                                state.general.playlistTarget = target;
                            });
                        },
                        setSettings: (data) => {
                            set((state) => {
                                deepMergeIntoState(state, data);
                                state.window.windowBarStyle = getNativeWindowBarStyle();
                            });
                        },
                        setSidebarItems: (items: SidebarItemType[]) => {
                            set((state) => {
                                state.general.sidebarItems = items;
                            });
                        },
                        setTable: (type: ItemListKey, data: DataTableProps) => {
                            set((state) => {
                                const listState = state.lists[type];
                                if (listState) {
                                    listState.table = data;
                                }
                            });
                        },
                        setTranscodingConfig: (config) => {
                            set((state) => {
                                state.playback.transcode = config;
                            });
                        },
                        startOnboardingTour: () => {
                            set((state) => {
                                state.onboarding.tourActive = true;
                                state.onboarding.tourCompleted = false;
                                state.onboarding.tourStep = 0;
                            });
                        },
                        updateCollection: (
                            id: string,
                            updates: Partial<Omit<SavedCollection, 'id'>>,
                        ) => {
                            set((state) => {
                                const idx = state.general.collections.findIndex((c) => c.id === id);
                                if (idx !== -1) {
                                    Object.assign(state.general.collections[idx], updates);
                                }
                            });
                        },
                    },
                    ...initialStateWithEnv,
                })),
            ),
            { name: 'store_settings' },
        ),
        {
            merge: (persistedState, currentState) => {
                const merged = normalizeWindowBarStyle(
                    mergeOverridingColumns(persistedState, currentState),
                );
                const rawType = merged.playback?.type as string | undefined;
                if (rawType !== PlayerType.DLNA && rawType !== PlayerType.LOCAL) {
                    merged.playback.type = PlayerType.LOCAL;
                }
                const rawPrev = merged.playback?.previousPlayerType as string | undefined;
                if (rawPrev && rawPrev !== PlayerType.DLNA && rawPrev !== PlayerType.LOCAL) {
                    merged.playback.previousPlayerType = PlayerType.LOCAL;
                }
                return merged;
            },
            migrate(persistedState, version) {
                const state = persistedState as SettingsSlice;

                if (version === 8) {
                    state.general.sidebarItems = state.general.sidebarItems.filter(
                        (item) => item.id !== 'Folders',
                    );
                    state.general.sidebarItems.push({
                        disabled: false,
                        id: 'Artists-all',
                        label: i18n.t('page.sidebar.artists'),
                        route: AppRoute.LIBRARY_ARTISTS,
                    });
                }

                if (version <= 9) {
                    if (!state.window.releaseChannel) {
                        state.window.releaseChannel = initialState.window.releaseChannel;
                    }

                    if (!state.playback.mediaSession) {
                        state.playback.mediaSession = initialState.playback.mediaSession;
                    }

                    if (!state.general.artistBackground) {
                        state.general.artistBackground = initialState.general.artistBackground;
                    }

                    state.window.windowBarStyle = Platform.LINUX;

                    return state;
                }

                if (version <= 10) {
                    state.general.sidebarItems.push({
                        disabled: false,
                        id: 'Favorites',
                        label: i18n.t('page.sidebar.favorites'),
                        route: AppRoute.FAVORITES,
                    });
                }

                if (version <= 11) {
                    return {};
                }

                if (version <= 12) {
                    state.general.sidebarItems.push({
                        disabled: false,
                        id: 'Folders',
                        label: i18n.t('page.sidebar.folders'),
                        route: AppRoute.LIBRARY_FOLDERS,
                    });
                }

                if (version <= 13) {
                    state.general.homeItems.push({
                        disabled: false,
                        id: HomeItem.GENRES,
                    });
                }

                migrateListColumns(state.lists, version);

                // Version 16 introduced a bug where the release channel may have been reset
                // to the latest channel. This is to revert it.
                if (version === 16) {
                    state.window.releaseChannel = 'beta';
                }

                if (version <= 17) {
                    // Migrate lyrics settings from record structure to separate lyrics and lyricsDisplay
                    if (
                        state.lyrics &&
                        typeof state.lyrics === 'object' &&
                        'default' in state.lyrics
                    ) {
                        const oldLyrics = state.lyrics as any;
                        const defaultSettings = oldLyrics.default || oldLyrics;

                        // Extract display settings
                        const displaySettings = {
                            fontSize: defaultSettings.fontSize || 24,
                            fontSizeUnsync: defaultSettings.fontSizeUnsync || 24,
                            gapUnsync: defaultSettings.gapUnsync || 24,
                        };

                        // Remove display properties from main settings
                        // eslint-disable-next-line @typescript-eslint/no-unused-vars
                        const { fontSize, fontSizeUnsync, gap, gapUnsync, ...mainSettings } =
                            defaultSettings;

                        state.lyrics = mainSettings;
                        state.lyricsDisplay = {
                            default: {
                                ...state.lyricsDisplay.default,
                                ...displaySettings,
                            },
                        };
                    }
                }

                if (version <= 18) {
                    // Add isEnabled property to all existing player filters
                    if (state.playback?.filters && Array.isArray(state.playback.filters)) {
                        state.playback.filters = state.playback.filters.map((filter) => ({
                            ...filter,
                            isEnabled: true,
                        }));
                    }
                }

                if (version <= 23) {
                    // Add FAVORITE_SONGS to album artist page configuration
                    const hasFavoriteSongs = state.general.artistItems?.some(
                        (item) => item.id === ArtistItem.FAVORITE_SONGS,
                    );

                    if (!hasFavoriteSongs) {
                        state.general.artistItems.push({
                            disabled: false,
                            id: ArtistItem.FAVORITE_SONGS,
                        });
                    }
                }

                if (version < 28) {
                    if (!state.autoDJ) {
                        state.autoDJ = { ...initialState.autoDJ };
                    }

                    if (state.autoDJ.mode !== 'albums' && state.autoDJ.mode !== 'songs') {
                        state.autoDJ.mode = initialState.autoDJ.mode;
                    }

                    const normalizeAutoDjStrategy = (stored: unknown) => {
                        if (stored === 'library_random') {
                            return AUTO_DJ_STRATEGY.LIBRARY_RANDOM;
                        }

                        if (
                            stored === 'similar' ||
                            stored === 'default' ||
                            stored === 'similar_forward'
                        ) {
                            return AUTO_DJ_STRATEGY.SIMILAR;
                        }

                        return initialState.autoDJ.songStrategy;
                    };

                    state.autoDJ.songStrategy = normalizeAutoDjStrategy(state.autoDJ.songStrategy);
                    state.autoDJ.albumStrategy = normalizeAutoDjStrategy(
                        state.autoDJ.albumStrategy,
                    );
                }

                if (version < 30) {
                    for (const [key, displaySettings] of Object.entries(state.lyricsDisplay)) {
                        const legacySettings = displaySettings as typeof displaySettings & {
                            paddingX?: number;
                        };
                        const legacyPaddingX = legacySettings.paddingX ?? 0;

                        state.lyricsDisplay[key] = {
                            ...displaySettings,
                            paddingLeft: displaySettings.paddingLeft ?? legacyPaddingX,
                            paddingRight: displaySettings.paddingRight ?? legacyPaddingX,
                        };
                    }
                }

                if (version < 31) {
                    if (state.lyrics.followScrollAlignment === undefined) {
                        state.lyrics.followScrollAlignment = 0;
                    }
                }

                if (version < 33) {
                    if (state.general.showQueueInSidebar === undefined) {
                        state.general.showQueueInSidebar = true;
                    }
                }

                if (version < 34) {
                    state.general.homeItems.push({
                        disabled: false,
                        id: HomeItem.PLAYLISTS,
                    });
                }

                if (version < 35) {
                    const legacyLyrics = state.lyrics as typeof state.lyrics & {
                        enableNeteaseTranslation?: boolean;
                    };
                    if (legacyLyrics.fetchTranslation === undefined) {
                        legacyLyrics.fetchTranslation =
                            legacyLyrics.enableNeteaseTranslation ?? false;
                    }
                    delete legacyLyrics.enableNeteaseTranslation;
                }

                if (version < 36) {
                    // AMLL has no auto-follow toggle, synced line gap, or
                    // non-active opacity/scale controls; drop the dead settings.
                    const legacyLyrics = state.lyrics as typeof state.lyrics & {
                        follow?: boolean;
                    };
                    delete legacyLyrics.follow;
                    for (const displaySettings of Object.values(state.lyricsDisplay)) {
                        const legacyDisplay = displaySettings as typeof displaySettings & {
                            gap?: number;
                            opacityNonActive?: number;
                            scaleNonActive?: number;
                        };
                        delete legacyDisplay.gap;
                        delete legacyDisplay.opacityNonActive;
                        delete legacyDisplay.scaleNonActive;
                    }
                }

                if (version < 37) {
                    const legacyGeneral = state.general as typeof state.general & {
                        sideQueueLayout?: unknown;
                    };
                    delete legacyGeneral.sideQueueLayout;
                }

                if (version < 38) {
                    const legacyLyrics = state.lyrics as typeof state.lyrics & {
                        lineLeadTimeMs?: number;
                    };
                    delete legacyLyrics.lineLeadTimeMs;
                    state.lyrics.delayMs = 0;
                }

                if (version < 39) {
                    if (Array.isArray(state.general?.sidebarItems)) {
                        state.general.sidebarItems = state.general.sidebarItems.filter(
                            (item) => item.id !== 'Radio' && item.route !== '/radio',
                        );
                    }
                    if (Array.isArray(state.general?.sidebarPanelOrder)) {
                        state.general.sidebarPanelOrder = state.general.sidebarPanelOrder.filter(
                            (panel) => panel === 'queue' || panel === 'lyrics',
                        );
                    }
                    const legacyState = state as unknown as Record<string, unknown>;
                    delete legacyState.discord;
                    delete legacyState.remote;
                    delete legacyState.tagEditor;
                    delete legacyState.visualizer;
                }

                if (version < 40) {
                    const legacyGeneral = state.general as unknown as
                        Record<string, unknown> | undefined;
                    if (legacyGeneral) {
                        delete legacyGeneral.albumBackgroundBlur;
                        delete legacyGeneral.artistBackgroundBlur;
                    }
                }

                if (version < 41) {
                    const removedLightThemes = new Set([
                        'ayuLight',
                        'catppuccinLatte',
                        'everforestLight',
                        'githubLight',
                        'gruvboxLight',
                        'highContrastLight',
                        'materialLight',
                        'rosePineDawn',
                        'solarizedLight',
                        'vscodeLightPlus',
                    ]);
                    const currentTheme = state.general?.theme as string | undefined;
                    if (
                        currentTheme &&
                        currentTheme !== AppTheme.DEFAULT_DARK &&
                        currentTheme !== AppTheme.DEFAULT_LIGHT
                    ) {
                        state.general.theme = removedLightThemes.has(currentTheme)
                            ? AppTheme.DEFAULT_LIGHT
                            : AppTheme.DEFAULT_DARK;
                    }
                }

                if (version < 42) {
                    const state = persistedState as any;
                    if (!state.onlineSearch) {
                        state.onlineSearch = {
                            enabled: true,
                            mixIntoLibrary: true,
                            platforms: [...ALL_STREAMING_PLATFORMS],
                        };
                    } else if (state.onlineSearch.mixIntoLibrary === undefined) {
                        state.onlineSearch.mixIntoLibrary = true;
                    }
                    if (state.regionPreset === undefined) {
                        state.regionPreset = null;
                    }
                    if (!state.onboarding) {
                        state.onboarding = {
                            completed: true,
                            tourActive: false,
                            tourCompleted: true,
                            tourStep: 0,
                        };
                    }
                    if (state.tab === 'general') {
                        state.tab = 'appearance';
                    }
                }

                if (version < 43) {
                    const state = persistedState as any;
                    if (!state.general) {
                        state.general = {};
                    }
                    if (state.general.showVisualizerInSidebar === undefined) {
                        state.general.showVisualizerInSidebar = true;
                    }
                    if (state.general.combinedLyricsAndVisualizer === undefined) {
                        state.general.combinedLyricsAndVisualizer = false;
                    }
                    if (Array.isArray(state.general.sidebarPanelOrder)) {
                        if (!state.general.sidebarPanelOrder.includes('visualizer')) {
                            state.general.sidebarPanelOrder = [
                                ...state.general.sidebarPanelOrder,
                                'visualizer',
                            ];
                        }
                    } else {
                        state.general.sidebarPanelOrder = ['queue', 'lyrics', 'visualizer'];
                    }
                    if (!state.visualizer) {
                        state.visualizer = {
                            audiomotionanalyzer: { ...DEFAULT_AUDIOMOTION_SETTINGS },
                            type: 'audiomotionanalyzer',
                        };
                    }
                }

                if (version < 45) {
                    const state = persistedState as any;
                    const existingAma = state.visualizer?.audiomotionanalyzer;
                    const preservedColorMode =
                        existingAma?.colorMode === 'gradient' ? 'gradient' : 'cover';
                    const preservedGradient =
                        typeof existingAma?.gradient === 'string' ? existingAma.gradient : 'prism';
                    const preservedOpacity =
                        typeof existingAma?.opacity === 'number' ? existingAma.opacity : 0.9;
                    const validIds = new Set([
                        'cover-bars',
                        'cover-radial',
                        'dual-mist-envelope',
                        'fine-line-envelope',
                        'wide-led-bars',
                    ]);
                    const nextPresetId = validIds.has(existingAma?.presetId)
                        ? existingAma.presetId
                        : DEFAULT_AUDIOMOTION_PRESET_ID;

                    state.visualizer = {
                        audiomotionanalyzer: {
                            ...DEFAULT_AUDIOMOTION_SETTINGS,
                            colorMode: preservedColorMode,
                            gradient: preservedGradient,
                            opacity: preservedOpacity,
                            presetId: nextPresetId,
                        },
                        type: 'audiomotionanalyzer',
                    };
                }

                if (version < 46) {
                    const state = persistedState as any;
                    if (!state.localRecommendation) {
                        state.localRecommendation = { ...initialState.localRecommendation };
                    } else {
                        if (typeof state.localRecommendation.enabled !== 'boolean') {
                            state.localRecommendation.enabled = false;
                        }
                        if (typeof state.localRecommendation.mirrorUrl !== 'string') {
                            state.localRecommendation.mirrorUrl = '';
                        }
                    }
                }

                if (version < 47) {
                    const state = persistedState as any;
                    const defaults = createListDefaults();
                    const resetKeys: ItemListKey[] = [
                        ItemListKey.ALBUM_ARTIST,
                        ItemListKey.ARTIST,
                        ItemListKey.PLAYLIST,
                        ItemListKey.GENRE,
                        ItemListKey.ALBUM_DETAIL,
                    ];

                    if (state.lists && typeof state.lists === 'object') {
                        for (const entry of Object.values(state.lists) as any[]) {
                            if (!entry || typeof entry !== 'object') continue;
                            delete entry.detail;
                            if (entry.display === 'detail') {
                                entry.display = ListDisplayType.TABLE;
                            }
                        }

                        for (const key of resetKeys) {
                            const entry = state.lists[key];
                            const fallback = defaults[key];
                            if (!entry?.table || !fallback) continue;
                            entry.table.columns = fallback.table.columns;
                            entry.table.size = fallback.table.size;
                            entry.table.autoFitColumns = fallback.table.autoFitColumns;
                        }

                        if (!state.lists[ItemListKey.SEARCH_SONG]) {
                            state.lists[ItemListKey.SEARCH_SONG] =
                                defaults[ItemListKey.SEARCH_SONG];
                        }
                    } else {
                        state.lists = defaults;
                    }
                }

                if (version < 48) {
                    const state = persistedState as any;
                    if (state.general && typeof state.general === 'object') {
                        delete state.general.kuwo;
                        delete state.general.migu;
                    }
                    if (Array.isArray(state.onlineSearch?.platforms)) {
                        state.onlineSearch.platforms = state.onlineSearch.platforms.filter(
                            (p: unknown) => p === 'wy' || p === 'tx' || p === 'kg' || p === 'bili',
                        );
                    }
                }

                if (version < 49) {
                    const state = persistedState as SettingsState;
                    const searchList = state.lists?.[ItemListKey.SEARCH_SONG];
                    if (searchList?.table?.columns) {
                        const existing = searchList.table.columns.find(
                            (col) => col.id === TableColumn.USER_FAVORITE,
                        );
                        if (existing) {
                            existing.isEnabled = true;
                        } else {
                            searchList.table.columns.push({
                                align: 'center',
                                autoSize: false,
                                id: TableColumn.USER_FAVORITE,
                                isEnabled: true,
                                pinned: null,
                                width: 60,
                            });
                        }
                    }
                }

                if (version < 50) {
                    const scrobble = (persistedState as SettingsState).playback?.scrobble;
                    if (scrobble && typeof scrobble.streamingEnabled !== 'boolean') {
                        scrobble.streamingEnabled = scrobble.enabled ?? true;
                    }
                }

                return persistedState;
            },
            name: 'store_settings',
            version: 50,
        },
    ),
);

export const useSettingsStoreActions = () => useSettingsStore((state) => state.actions);

export const useMediaSessionEnabled = () =>
    useSettingsStore((state) => state.playback.mediaSession);

export const useGeneralSettings = () => useSettingsStore((state) => state.general, shallow);

export const usePlaybackType = () => useSettingsStore((state) => state.playback.type, shallow);

export const usePlayButtonBehavior = () =>
    useSettingsStore((state) => state.general.playButtonBehavior, shallow);

export const useWindowSettings = () => {
    const windowSettings = useSettingsStore((state) => state.window, shallow);
    const nativeStyle = getNativeWindowBarStyle();
    if (windowSettings.windowBarStyle === nativeStyle) {
        return windowSettings;
    }
    return {
        ...windowSettings,
        windowBarStyle: nativeStyle,
    };
};

export const useWindowBarStyle = () => getNativeWindowBarStyle();

export const useWindowBarTrackinfo = () =>
    useSettingsStore((state) => state.window.windowBarTrackinfo, shallow);

export const useHotkeySettings = () => useSettingsStore((state) => state.hotkeys, shallow);

export const useLayoutHotkeyBindings = () =>
    useSettingsStore(
        (state) => ({
            browserBack: state.hotkeys.bindings.browserBack,
            browserForward: state.hotkeys.bindings.browserForward,
            globalSearch: state.hotkeys.bindings.globalSearch,
            navigateHome: state.hotkeys.bindings.navigateHome,
            zoomIn: state.hotkeys.bindings.zoomIn,
            zoomOut: state.hotkeys.bindings.zoomOut,
        }),
        shallow,
    );

export const useMpvSettings = () =>
    useSettingsStore((state) => state.playback.mpvProperties, shallow);

export const useLyricsSettings = () => useSettingsStore((state) => state.lyrics, shallow);

export const useLyricsDisplaySettings = (key: string = 'default') =>
    useSettingsStore((state) => state.lyricsDisplay[key] || state.lyricsDisplay.default, shallow);

export const useFontSettings = () => useSettingsStore((state) => state.font, shallow);

export const useCssSettings = () => useSettingsStore((state) => state.css, shallow);

export const useQueryBuilderSettings = () =>
    useSettingsStore((state) => state.queryBuilder, shallow);

const getSettingsStoreVersion = () => useSettingsStore.persist.getOptions().version!;

export const useSettingsForExport = (): SettingsState & { version: number } =>
    useSettingsStore((state) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars -- actions needs to be omitted from the export as it contains store functions
        const { actions, ...otherSettings } = state;
        return {
            ...otherSettings,
            version: getSettingsStoreVersion(),
        };
    });

export const migrateSettings = (settings: SettingsState, settingsVersion: number): SettingsState =>
    useSettingsStore.persist.getOptions().migrate!(settings, settingsVersion) as SettingsState;

export const useListSettings = (type: ItemListKey) =>
    useSettingsStore(
        (state) => state.lists[type as keyof typeof state.lists],
        shallow,
    ) as ItemListSettings;

const useGeneralSetting = <K extends keyof SettingsState['general']>(key: K) =>
    useSettingsStore((state) => state.general[key], shallow);
export const usePlayerbarSlider = () => useGeneralSetting('playerbarSlider');
export const useGenreTarget = () => useGeneralSetting('genreTarget');
export const usePlaylistTarget = () => useGeneralSetting('playlistTarget');
export const useLanguage = () => useGeneralSetting('language');
export const useAccent = () => useGeneralSetting('accent');
export const useNativeAspectRatio = () => useGeneralSetting('nativeAspectRatio');

export const useImagePlaceholderPriority = () =>
    useSettingsStore((state) => state.general.imagePlaceholderPriority);
export const useButtonSize = () => useGeneralSetting('buttonSize');
export const useSkipButtons = () => useGeneralSetting('skipButtons');
export const useImageRes = () => useGeneralSetting('imageRes');

export const useAlbumGroupImageSize = () =>
    useSettingsStore((state) => state.general.albumGroupImageSize);

export const useAlbumGroupShowFavoriteRating = () =>
    useSettingsStore((state) => state.general.albumGroupShowFavoriteRating);

export const useAlbumGroupVerticalLayout = () =>
    useSettingsStore((state) => state.general.albumGroupVerticalLayout);
export const useVolumeWidth = () => useGeneralSetting('volumeWidth');
export const useFollowCurrentSong = () => useGeneralSetting('followCurrentSong');
export const useFullscreenAutoOpenTimeout = () => useGeneralSetting('fullscreenAutoOpenTimeout');
export const useSidebarImageEnabled = () => useGeneralSetting('sidebarImageEnabled');

export const useThemeSettings = () =>
    useSettingsStore(
        (state) => ({
            followSystemTheme: state.general.followSystemTheme,
            primaryShade: state.general.primaryShade,
            theme: state.general.theme,
            useThemeAccentColor: state.general.useThemeAccentColor,
            useThemePrimaryShade: state.general.useThemePrimaryShade,
        }),
        shallow,
    );
export const useSideQueueType = () => useGeneralSetting('sideQueueType');
export const useVolumeWheelStep = () => useGeneralSetting('volumeWheelStep');

export const useCollections = () => {
    const collections = useGeneralSetting('collections');

    return useMemo(
        () => [...(collections ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
        [collections],
    );
};
export const useSidebarPlaylistFolders = () => useGeneralSetting('sidebarPlaylistFolders');
export const useSidebarPlaylistFolderSeparator = () =>
    useGeneralSetting('sidebarPlaylistFolderSeparator');
export const useSidebarPlaylistFolderView = () => useGeneralSetting('sidebarPlaylistFolderView');
export const useSidebarPlaylistFolderTreeIndent = () =>
    useGeneralSetting('sidebarPlaylistFolderTreeIndent');
export const useSidebarPlaylistFolderTreeLineColor = () =>
    useGeneralSetting('sidebarPlaylistFolderTreeLineColor');
export const useSidebarPlaylistList = () => useGeneralSetting('sidebarPlaylistList');
export const useSidebarPlaylistMode = () => useGeneralSetting('sidebarPlaylistMode');
export const useSidebarPlaylistSorting = () => useGeneralSetting('sidebarPlaylistSorting');
export const useSidebarPlaylistListFilterRegex = () =>
    useGeneralSetting('sidebarPlaylistListFilterRegex');
export const useSidebarItems = () => useGeneralSetting('sidebarItems');
export const useSidebarCollapsedNavigation = () => useGeneralSetting('sidebarCollapsedNavigation');
export const usePlayerbarOpenDrawer = () => useGeneralSetting('playerbarOpenDrawer');
export const useShowRatings = () => useGeneralSetting('showRatings');
export const useShowFavorites = () => useGeneralSetting('showFavorites');
export const useArtistRadioCount = () => useGeneralSetting('artistRadioCount');

export const useArtistBackground = () =>
    useSettingsStore(
        (state) => ({
            artistBackground: state.general.artistBackground,
        }),
        shallow,
    );

export const useAlbumBackground = () =>
    useSettingsStore(
        (state) => ({
            albumBackground: state.general.albumBackground,
        }),
        shallow,
    );

export const useExternalLinks = () =>
    useSettingsStore(
        (state) => ({
            bilibili: state.general.bilibili,
            externalLinks: state.general.externalLinks,
            kugou: state.general.kugou,
            lastFM: state.general.lastFM,
            listenBrainz: state.general.listenBrainz,
            musicBrainz: state.general.musicBrainz,
            nativeSpotify: state.general.nativeSpotify,
            netease: state.general.netease,
            qobuz: state.general.qobuz,
            qqMusic: state.general.qqMusic,
            spotify: state.general.spotify,
        }),
        shallow,
    );
export const useHomeFeature = () => useGeneralSetting('homeFeature');
export const useHomeItems = () => useGeneralSetting('homeItems');
export const useAlbumGroupItems = () => useGeneralSetting('albumGroupItems');
export const useArtistItems = () => useGeneralSetting('artistItems');
export const useArtistReleaseTypeItems = () => useGeneralSetting('artistReleaseTypeItems');
export const useZoomFactor = () => useGeneralSetting('zoomFactor');

export const usePathReplace = () =>
    useSettingsStore(
        (state) => ({
            pathReplace: state.general.pathReplace,
            pathReplaceWith: state.general.pathReplaceWith,
        }),
        shallow,
    );
export const useLastfmApiKey = () => useGeneralSetting('lastfmApiKey');
export const useSidebarPanelOrder = () => useGeneralSetting('sidebarPanelOrder');
export const useShowLyricsInSidebar = () => useGeneralSetting('showLyricsInSidebar');
export const useShowQueueInSidebar = () => useGeneralSetting('showQueueInSidebar');
export const useShowVisualizerInSidebar = () => useGeneralSetting('showVisualizerInSidebar');
export const useCombinedLyricsAndVisualizer = () =>
    useGeneralSetting('combinedLyricsAndVisualizer');

export const useAudioMotionSettings = () =>
    useSettingsStore((store) => store.visualizer.audiomotionanalyzer, shallow);

export const useAutoDJSettings = () => useSettingsStore((store) => store.autoDJ, shallow);
export const useLocalRecommendationSettings = () =>
    useSettingsStore((state) => state.localRecommendation, shallow);
export const useMicrotonalPitchControls = () => useGeneralSetting('microtonalPitchControls');

export const useOnlineSearchSettings = () =>
    useSettingsStore((state) => state.onlineSearch, shallow);

export const useRegionPreset = () => useSettingsStore((state) => state.regionPreset);

export const useOnboardingSettings = () => useSettingsStore((state) => state.onboarding, shallow);
