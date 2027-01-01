import set from 'lodash/set';

import type { PlayerFilter, SettingsState } from './settings.store';

import { sanitizeCss } from '/@/renderer/utils/sanitize';
import { IMAGE_PLACEHOLDER_PRIORITIES } from '/@/shared/utils/image-hash';

const PLAYER_FILTER_FIELDS = new Set([
    'albumArtist',
    'artist',
    'duration',
    'favorite',
    'genre',
    'name',
    'note',
    'path',
    'playCount',
    'rating',
    'year',
]);

const PLAYER_FILTER_OPERATORS = new Set([
    'after',
    'afterDate',
    'before',
    'beforeDate',
    'contains',
    'endsWith',
    'gt',
    'inTheLast',
    'inTheRange',
    'inTheRangeDate',
    'is',
    'isNot',
    'lt',
    'notContains',
    'notInTheLast',
    'regex',
    'startsWith',
]);

function isValidPlayerFilter(item: unknown): item is PlayerFilter {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const o = item as Record<string, unknown>;
    if (typeof o.id !== 'string') return false;
    if (typeof o.field !== 'string' || !PLAYER_FILTER_FIELDS.has(o.field)) return false;
    if (typeof o.operator !== 'string' || !PLAYER_FILTER_OPERATORS.has(o.operator)) return false;
    if (!isValidPlayerFilterValue(o.value)) return false;
    if (o.isEnabled !== undefined && typeof o.isEnabled !== 'boolean') return false;
    return true;
}

function isValidPlayerFilterValue(value: unknown): boolean {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return true;
    }
    if (!Array.isArray(value)) return false;
    return value.every((v) => typeof v === 'string' || typeof v === 'number');
}

function parsePlaybackFiltersJson(raw: string): unknown {
    const t = raw.trim();
    if (t === '') return undefined;
    try {
        const v = JSON.parse(t) as unknown;
        if (!Array.isArray(v)) return undefined;
        if (!v.every(isValidPlayerFilter)) return undefined;
        return v;
    } catch {
        return undefined;
    }
}

const APP_THEMES = new Set(['defaultDark', 'defaultLight']);

const LYRICS_ALIGNMENTS = new Set(['center', 'left', 'right']);
const FONT_TYPES = new Set(['builtIn', 'custom', 'system']);
const SIDE_QUEUE_TYPES = new Set(['sideDrawerQueue', 'sideQueue']);
const SIDEBAR_PLAYLIST_FOLDER_VIEWS = new Set(['navigation', 'single', 'tree']);
const SIDEBAR_PLAYLIST_MODES = new Set(['compact', 'expanded']);
const AUTO_DJ_MODES = new Set(['albums', 'songs']);
const AUTO_DJ_STRATEGIES = new Set(['library_random', 'similar']);

export type EnvSettingsOverrides = DeepPartial<
    Pick<
        SettingsState,
        'autoDJ' | 'css' | 'font' | 'general' | 'lyrics' | 'lyricsDisplay' | 'playback'
    >
>;

type DeepPartial<T> = {
    [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};

const RGB_ACCENT_REGEX = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/;

type Parser = (raw: string) => unknown;
const text = (raw: string) => raw;
const nonEmpty = (raw: string) => raw || undefined;
const oneOf =
    (allowed: ReadonlySet<string>): Parser =>
    (raw) => {
        const value = raw.trim();
        return allowed.has(value) ? value : undefined;
    };
const rounded =
    (min: number, max: number): Parser =>
    (raw) => {
        const n = parseNum(raw);
        return n === undefined ? undefined : Math.min(max, Math.max(min, Math.round(n)));
    };

const ENV_SETTING_SPECS: [key: string, path: string, parse: Parser][] = [
    ['FS_GENERAL_ACCENT', 'general.accent', (s) => (RGB_ACCENT_REGEX.test(s) ? s : undefined)],
    ['FS_GENERAL_ALBUM_BACKGROUND', 'general.albumBackground', parseBool],
    ['FS_GENERAL_ARTIST_BACKGROUND', 'general.artistBackground', parseBool],
    ['FS_GENERAL_BLUR_EXPLICIT_IMAGES', 'general.blurExplicitImages', parseBool],
    ['FS_GENERAL_ENABLE_GRID_MULTI_SELECT', 'general.enableGridMultiSelect', parseBool],
    ['FS_GENERAL_FOLLOW_CURRENT_SONG', 'general.followCurrentSong', parseBool],
    ['FS_GENERAL_HOME_FEATURE', 'general.homeFeature', parseBool],
    [
        'FS_GENERAL_IMAGE_PLACEHOLDER_PRIORITY',
        'general.imagePlaceholderPriority',
        oneOf(new Set(IMAGE_PLACEHOLDER_PRIORITIES)),
    ],
    ['FS_GENERAL_LANGUAGE', 'general.language', nonEmpty],
    ['FS_GENERAL_PRIMARY_SHADE', 'general.primaryShade', rounded(0, 9)],
    ['FS_GENERAL_THEME', 'general.theme', oneOf(APP_THEMES)],
    ['FS_GENERAL_FOLLOW_SYSTEM_THEME', 'general.followSystemTheme', parseBool],
    ['FS_GENERAL_PATH_REPLACE', 'general.pathReplace', text],
    ['FS_GENERAL_PATH_REPLACE_WITH', 'general.pathReplaceWith', text],
    ['FS_GENERAL_LASTFM_API_KEY', 'general.lastfmApiKey', text],
    ['FS_GENERAL_LAST_FM', 'general.lastFM', parseBool],
    ['FS_GENERAL_LISTEN_BRAINZ', 'general.listenBrainz', parseBool],
    ['FS_GENERAL_MUSIC_BRAINZ', 'general.musicBrainz', parseBool],
    ['FS_GENERAL_QOBUZ', 'general.qobuz', parseBool],
    ['FS_GENERAL_SPOTIFY', 'general.spotify', parseBool],
    ['FS_GENERAL_SPOTIFY_NATIVE_APP', 'general.nativeSpotify', parseBool],
    ['FS_GENERAL_NATIVE_ASPECT_RATIO', 'general.nativeAspectRatio', parseBool],
    ['FS_GENERAL_PLAYERBAR_OPEN_DRAWER', 'general.playerbarOpenDrawer', parseBool],
    ['FS_GENERAL_EXTERNAL_LINKS', 'general.externalLinks', parseBool],
    ['FS_GENERAL_FULLSCREEN_AUTO_OPEN_TIMEOUT', 'general.fullscreenAutoOpenTimeout', parseNum],
    ['FS_GENERAL_SHOW_LYRICS_IN_SIDEBAR', 'general.showLyricsInSidebar', parseBool],
    ['FS_GENERAL_SHOW_FAVORITES', 'general.showFavorites', parseBool],
    ['FS_GENERAL_SHOW_QUEUE_IN_SIDEBAR', 'general.showQueueInSidebar', parseBool],
    ['FS_GENERAL_SHOW_RATINGS', 'general.showRatings', parseBool],
    ['FS_GENERAL_SIDEBAR_COLLAPSED_NAVIGATION', 'general.sidebarCollapsedNavigation', parseBool],
    ['FS_GENERAL_SIDEBAR_IMAGE_EXPAND', 'general.sidebarImageEnabled', parseBool],
    ['FS_GENERAL_SIDEBAR_PLAYLIST_FOLDERS', 'general.sidebarPlaylistFolders', parseBool],
    [
        'FS_GENERAL_SIDEBAR_PLAYLIST_FOLDER_SEPARATOR',
        'general.sidebarPlaylistFolderSeparator',
        nonEmpty,
    ],
    [
        'FS_GENERAL_SIDEBAR_PLAYLIST_FOLDER_TREE_INDENT',
        'general.sidebarPlaylistFolderTreeIndent',
        rounded(0, 64),
    ],
    [
        'FS_GENERAL_SIDEBAR_PLAYLIST_FOLDER_TREE_LINE_COLOR',
        'general.sidebarPlaylistFolderTreeLineColor',
        text,
    ],
    [
        'FS_GENERAL_SIDEBAR_PLAYLIST_FOLDER_VIEW',
        'general.sidebarPlaylistFolderView',
        oneOf(SIDEBAR_PLAYLIST_FOLDER_VIEWS),
    ],
    ['FS_GENERAL_SIDEBAR_PLAYLIST_LIST', 'general.sidebarPlaylistList', parseBool],
    [
        'FS_GENERAL_SIDEBAR_PLAYLIST_MODE',
        'general.sidebarPlaylistMode',
        oneOf(SIDEBAR_PLAYLIST_MODES),
    ],
    ['FS_GENERAL_SIDEBAR_PLAYLIST_SORTING', 'general.sidebarPlaylistSorting', parseBool],
    ['FS_GENERAL_SIDE_QUEUE_TYPE', 'general.sideQueueType', oneOf(SIDE_QUEUE_TYPES)],
    ['FS_GENERAL_RESUME', 'general.resume', parseBool],
    ['FS_GENERAL_USE_THEME_ACCENT_COLOR', 'general.useThemeAccentColor', parseBool],
    ['FS_GENERAL_USE_THEME_PRIMARY_SHADE', 'general.useThemePrimaryShade', parseBool],
    ['FS_GENERAL_ZOOM_FACTOR', 'general.zoomFactor', parseNum],
    ['FS_PLAYBACK_MEDIA_SESSION', 'playback.mediaSession', parseBool],
    ['FS_PLAYBACK_WEB_AUDIO', 'playback.webAudio', parseBool],
    ['FS_PLAYBACK_AUDIO_FADE_ON_STATUS_CHANGE', 'playback.audioFadeOnStatusChange', parseBool],
    ['FS_PLAYBACK_PRESERVE_PITCH', 'playback.preservePitch', parseBool],
    ['FS_PLAYBACK_SCROBBLE_ENABLED', 'playback.scrobble.enabled', parseBool],
    ['FS_PLAYBACK_SCROBBLE_NOTIFY', 'playback.scrobble.notify', parseBool],
    ['FS_PLAYBACK_SCROBBLE_AT_DURATION', 'playback.scrobble.scrobbleAtDuration', parseNum],
    ['FS_PLAYBACK_SCROBBLE_AT_PERCENTAGE', 'playback.scrobble.scrobbleAtPercentage', parseNum],
    ['FS_PLAYBACK_TRANSCODE_ENABLED', 'playback.transcode.enabled', parseBool],
    ['FS_PLAYBACK_TRANSCODE_FORMAT', 'playback.transcode.format', nonEmpty],
    ['FS_PLAYBACK_TRANSCODE_BITRATE', 'playback.transcode.bitrate', parseNum],
    ['FS_PLAYBACK_FILTERS', 'playback.filters', parsePlaybackFiltersJson],
    ['FS_LYRICS_FETCH', 'lyrics.fetch', parseBool],
    ['FS_LYRICS_DELAY_MS', 'lyrics.delayMs', parseNum],
    ['FS_LYRICS_FOLLOW_SCROLL_ALIGNMENT', 'lyrics.followScrollAlignment', rounded(-50, 50)],
    ['FS_LYRICS_PREFER_LOCAL', 'lyrics.preferLocalLyrics', parseBool],
    ['FS_LYRICS_SHOW_MATCH', 'lyrics.showMatch', parseBool],
    ['FS_LYRICS_SHOW_PROVIDER', 'lyrics.showProvider', parseBool],
    ['FS_LYRICS_ENABLE_AUTO_TRANSLATION', 'lyrics.enableAutoTranslation', parseBool],
    ['FS_LYRICS_TRANSLATION_API_KEY', 'lyrics.translationApiKey', text],
    ['FS_LYRICS_TRANSLATION_TARGET_LANGUAGE', 'lyrics.translationTargetLanguage', nonEmpty],
    ['FS_LYRICS_ALIGNMENT', 'lyrics.alignment', oneOf(LYRICS_ALIGNMENTS)],
    ['FS_LYRICS_PADDING_LEFT', 'lyricsDisplay.default.paddingLeft', rounded(0, 20)],
    ['FS_LYRICS_PADDING_RIGHT', 'lyricsDisplay.default.paddingRight', rounded(0, 20)],
    ['FS_AUTO_DJ_ALBUM_STRATEGY', 'autoDJ.albumStrategy', oneOf(AUTO_DJ_STRATEGIES)],
    ['FS_AUTO_DJ_ALLOW_DUPLICATES', 'autoDJ.allowDuplicates', parseBool],
    ['FS_AUTO_DJ_ENABLED', 'autoDJ.enabled', parseBool],
    ['FS_AUTO_DJ_ITEM_COUNT', 'autoDJ.itemCount', parseNum],
    ['FS_AUTO_DJ_MODE', 'autoDJ.mode', oneOf(AUTO_DJ_MODES)],
    ['FS_AUTO_DJ_ONLY_SIMILAR', 'autoDJ.onlySimilar', parseBool],
    ['FS_AUTO_DJ_SONG_STRATEGY', 'autoDJ.songStrategy', oneOf(AUTO_DJ_STRATEGIES)],
    ['FS_AUTO_DJ_TIMING', 'autoDJ.timing', parseNum],
    [
        'FS_CSS_CONTENT',
        'css.content',
        (s) => (s.trim() === '' ? undefined : sanitizeCss(`<style>${s}`)),
    ],
    ['FS_CSS_ENABLED', 'css.enabled', parseBool],
    ['FS_FONT_TYPE', 'font.type', oneOf(FONT_TYPES)],
    ['FS_FONT_BUILT_IN', 'font.builtIn', nonEmpty],
    ['FS_FONT_SYSTEM', 'font.system', (s) => (s === '' ? null : s)],
];

export function getEnvSettingsOverrides(): EnvSettingsOverrides {
    const overrides: EnvSettingsOverrides = {};
    if (typeof window === 'undefined') return overrides;

    for (const [key, path, parse] of ENV_SETTING_SPECS) {
        const raw: unknown = Reflect.get(window, key);
        if (typeof raw !== 'string' || isUnsubstitutedPlaceholder(raw)) continue;
        const value = parse(raw);
        if (value !== undefined) set(overrides, path, value);
    }
    return overrides;
}

function isUnsubstitutedPlaceholder(s: string): boolean {
    return s.length > 0 && s.startsWith('${FS_') && s.endsWith('}');
}

function parseBool(s: string): boolean | undefined {
    if (s === '') return undefined;
    const lower = s.toLowerCase();
    if (lower === 'true' || lower === '1') return true;
    if (lower === 'false' || lower === '0') return false;
    return undefined;
}

function parseNum(s: string): number | undefined {
    if (s === '') return undefined;
    const n = Number(s);
    return Number.isFinite(n) ? n : undefined;
}
