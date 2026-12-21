import type { AppIconSelection } from '/@/shared/components/icon/icon';

export interface ExternalLinkFlags {
    bilibili?: boolean;
    externalLinks: boolean;
    kugou?: boolean;
    kuwo?: boolean;
    lastFM: boolean;
    listenBrainz: boolean;
    migu?: boolean;
    musicBrainz: boolean;
    nativeSpotify: boolean;
    netease?: boolean;
    qobuz: boolean;
    qqMusic?: boolean;
    spotify: boolean;
}

export interface ExternalLinkItem {
    href: string;
    icon: AppIconSelection;
    key: string;
    labelKey: string;
    sameTab?: boolean;
}

const joinQuery = (parts: Array<null | string | undefined>): string =>
    parts
        .map((p) => p?.trim())
        .filter(Boolean)
        .join(' ');

export function buildAlbumExternalLinks(
    flags: ExternalLinkFlags,
    args: {
        albumArtist?: string;
        albumName?: string;
        mbzId?: null | string;
        mbzReleaseGroupId?: null | string;
        platformIds?: Record<string, string>;
    },
): ExternalLinkItem[] {
    if (!flags.externalLinks) return [];
    const { albumArtist, albumName, mbzId, mbzReleaseGroupId, platformIds } = args;
    const query = joinQuery([albumArtist, albumName]);
    const encQuery = encodeURIComponent(query);
    const items: ExternalLinkItem[] = [];

    if (flags.lastFM) {
        items.push({
            href: `https://www.last.fm/music/${encodeURIComponent(albumArtist || '')}/${encodeURIComponent(albumName || '')}`,
            icon: 'brandLastfm',
            key: 'lastFM',
            labelKey: 'action.openIn.lastfm',
        });
    }
    if (flags.musicBrainz && mbzId) {
        items.push({
            href: `https://musicbrainz.org/release/${mbzId}`,
            icon: 'brandMusicBrainz',
            key: 'musicBrainz',
            labelKey: 'action.openIn.musicbrainz',
        });
    }
    if (flags.listenBrainz) {
        const href = mbzReleaseGroupId
            ? `https://listenbrainz.org/album/${mbzReleaseGroupId}`
            : query
              ? `https://listenbrainz.org/search/?search_term=${encQuery}`
              : null;
        if (href) {
            items.push({
                href,
                icon: 'brandListenBrainz',
                key: 'listenBrainz',
                labelKey: 'action.openIn.listenbrainz',
            });
        }
    }
    if (flags.qobuz && query) {
        items.push({
            href: `https://www.qobuz.com/us-en/search/albums/${encQuery}`,
            icon: 'brandQobuz',
            key: 'qobuz',
            labelKey: 'action.openIn.qobuz',
        });
    }
    if (flags.spotify) {
        items.push({
            href: flags.nativeSpotify
                ? `spotify:search:${encodeURIComponent(albumArtist || '').replaceAll('%20', '+')}+${encodeURIComponent(albumName || '').replaceAll('%20', '+')}`
                : `https://open.spotify.com/search/${encodeURIComponent(albumArtist || '')}%20${encodeURIComponent(albumName || '')}`,
            icon: 'brandSpotify',
            key: 'spotify',
            labelKey: 'action.openIn.spotify',
            sameTab: flags.nativeSpotify,
        });
    }
    appendDomesticLinks(items, flags, query, 'album', platformIds);
    return items;
}

export function buildArtistExternalLinks(
    flags: ExternalLinkFlags,
    args: {
        artistName?: string;
        mbzId?: null | string;
        platformIds?: Record<string, string>;
    },
): ExternalLinkItem[] {
    if (!flags.externalLinks) return [];
    const { artistName, mbzId, platformIds } = args;
    const query = joinQuery([artistName]);
    const encQuery = encodeURIComponent(query);
    const items: ExternalLinkItem[] = [];

    if (flags.lastFM) {
        items.push({
            href: `https://www.last.fm/music/${encodeURIComponent(artistName || '')}`,
            icon: 'brandLastfm',
            key: 'lastFM',
            labelKey: 'action.openIn.lastfm',
        });
    }
    if (flags.musicBrainz && mbzId) {
        items.push({
            href: `https://musicbrainz.org/artist/${mbzId}`,
            icon: 'brandMusicBrainz',
            key: 'musicBrainz',
            labelKey: 'action.openIn.musicbrainz',
        });
    }
    if (flags.listenBrainz) {
        const href = mbzId
            ? `https://listenbrainz.org/artist/${mbzId}`
            : query
              ? `https://listenbrainz.org/search/?search_term=${encQuery}`
              : null;
        if (href) {
            items.push({
                href,
                icon: 'brandListenBrainz',
                key: 'listenBrainz',
                labelKey: 'action.openIn.listenbrainz',
            });
        }
    }
    if (flags.qobuz && query) {
        items.push({
            href: `https://www.qobuz.com/us-en/search/artists/${encQuery}`,
            icon: 'brandQobuz',
            key: 'qobuz',
            labelKey: 'action.openIn.qobuz',
        });
    }
    if (flags.spotify) {
        items.push({
            href: flags.nativeSpotify
                ? `spotify:search:${encodeURIComponent(artistName || '').replaceAll('%20', '+')}`
                : `https://open.spotify.com/search/${encodeURIComponent(artistName || '')}`,
            icon: 'brandSpotify',
            key: 'spotify',
            labelKey: 'action.openIn.spotify',
            sameTab: flags.nativeSpotify,
        });
    }
    appendDomesticLinks(items, flags, query, 'artist', platformIds);
    return items;
}

function appendDomesticLinks(
    items: ExternalLinkItem[],
    flags: ExternalLinkFlags,
    query: string,
    kind: 'album' | 'artist',
    platformIds?: Record<string, string>,
): void {
    const enc = encodeURIComponent(query);
    if (flags.netease && (platformIds?.wy || query)) {
        const id = platformIds?.wy;
        const href = id
            ? `https://music.163.com/#/${kind}?id=${encodeURIComponent(id)}`
            : `https://music.163.com/#/search/m/?s=${enc}&type=${kind === 'album' ? 10 : 100}`;
        items.push({
            href,
            icon: 'brandNetease',
            key: 'netease',
            labelKey: 'action.openIn.netease',
        });
    }
    if (flags.qqMusic && (platformIds?.tx || query)) {
        const id = platformIds?.tx;
        const href = id
            ? `https://y.qq.com/n/ryqq/${kind === 'album' ? 'albumDetail' : 'singer'}/${encodeURIComponent(id)}`
            : `https://y.qq.com/n/ryqq/search?w=${enc}&t=${kind === 'album' ? 'album' : 'song'}`;
        items.push({
            href,
            icon: 'brandQqMusic',
            key: 'qqMusic',
            labelKey: 'action.openIn.qqMusic',
        });
    }
    if (flags.kuwo && query) {
        items.push({
            href: `https://www.kuwo.cn/search/list?key=${enc}`,
            icon: 'brandKuwo',
            key: 'kuwo',
            labelKey: 'action.openIn.kuwo',
        });
    }
    if (flags.kugou && query) {
        items.push({
            href: `https://www.kugou.com/yy/html/search.html#searchType=song&searchKeyWord=${enc}`,
            icon: 'brandKugou',
            key: 'kugou',
            labelKey: 'action.openIn.kugou',
        });
    }
    if (flags.migu && query) {
        items.push({
            href: `https://music.migu.cn/v3/search?keyword=${enc}`,
            icon: 'brandMigu',
            key: 'migu',
            labelKey: 'action.openIn.migu',
        });
    }
    if (flags.bilibili && query) {
        items.push({
            href: `https://search.bilibili.com/all?keyword=${enc}`,
            icon: 'brandBilibili',
            key: 'bilibili',
            labelKey: 'action.openIn.bilibili',
        });
    }
}
