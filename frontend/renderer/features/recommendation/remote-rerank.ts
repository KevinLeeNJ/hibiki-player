import type { AudioFeatures } from '/@/shared/backend/audio';
import type {
    RecommendProfile,
    RecommendWeightsAndConstraints,
} from '/@/shared/backend/recommendation';
import type { Song } from '/@/shared/types/domain-types';

import { strictSongDedupeKey } from '/@/renderer/features/recommendation/dedupe';
import { isOnlineSong } from '/@/renderer/features/search/utils/streaming-track-to-song';
import {
    eraProximity,
    extractMetadataVector,
    meaningfulArtist,
    metadataOverlap,
    type MetadataVector,
    songRichness,
} from '/@/renderer/features/similar-songs/style-neighbors';

export const RECOMMEND_PROFILES: Record<RecommendProfile, RecommendWeightsAndConstraints> = {
    auto_dj: {
        artistCooldown: 3,
        clapWeight: 0.4,
        exploreRatio: 0.1,
        item2vecWeight: 0.3,
        maxPerAlbum: 1,
        metaWeight: 0.2,
        mmrLambda: 0.65,
        recentCooldownHours: 24,
        rediscoveryWeight: 0.05,
    },
    home_hero: {
        artistCooldown: 1,
        clapWeight: 0.3,
        exploreRatio: 0.15,
        item2vecWeight: 0.35,
        maxPerAlbum: 1,
        metaWeight: 0.15,
        mmrLambda: 0.55,
        recentCooldownHours: 168,
        rediscoveryWeight: 0.2,
    },
    related: {
        artistCooldown: 1,
        clapWeight: 0.55,
        exploreRatio: 0.05,
        item2vecWeight: 0.15,
        maxPerAlbum: 2,
        metaWeight: 0.3,
        mmrLambda: 0.8,
        recentCooldownHours: 0,
        rediscoveryWeight: 0,
    },
};

export interface RerankOptions {
    allowCrossServer?: boolean;
    artistCooldown?: number;
    audioFeatures?: ReadonlyMap<string, AudioFeatures>;
    baseScores?: ReadonlyMap<string, number>;
    excludeKeys?: Iterable<string>;
    excludeTrackIds?: Iterable<string>;
    limit?: number;
    maxPerAlbum?: number;
    mmrLambda?: number;
    onlySimilar?: boolean;
    profile?: RecommendProfile;
}

interface ScoredItem {
    artistKey: string;
    meta: MetadataVector;
    relevance: number;
    song: Song;
}

export function rerankRemoteCandidates(
    seed: Song | undefined,
    candidates: Song[],
    options: RerankOptions = {},
): Song[] {
    const preset = RECOMMEND_PROFILES[options.profile ?? 'related'];
    const limit = options.limit ?? candidates.length;
    if (limit <= 0 || candidates.length === 0) return [];

    const excluded = new Set(options.excludeTrackIds);
    if (seed?.id) excluded.add(seed.id);
    const excludedKeys = new Set<string>();
    if (options.excludeKeys) {
        for (const key of options.excludeKeys) {
            if (key) excludedKeys.add(key);
        }
    }
    const seedKey = strictSongDedupeKey(seed);
    if (seedKey) excludedKeys.add(seedKey);

    const deduped = dedupeCandidates(
        seed,
        candidates,
        excluded,
        excludedKeys,
        options.allowCrossServer,
    );
    if (deduped.length === 0) return [];

    const scored = scoreCandidates(seed, deduped, options);
    const artistCooldown = Math.max(0, options.artistCooldown ?? preset.artistCooldown);
    const maxPerAlbum = Math.max(1, options.maxPerAlbum ?? preset.maxPerAlbum);
    const mmrLambda = Math.min(1, Math.max(0, options.mmrLambda ?? preset.mmrLambda));

    return selectWithMmr(scored, {
        artistCooldown,
        audioFeatures: options.audioFeatures,
        limit,
        maxPerAlbum,
        mmrLambda,
    });
}

function artistKeyOf(song: Song): string {
    const raw = song.artistName || song.artists?.[0]?.name || song.albumArtistName || '';
    if (!meaningfulArtist(raw)) return '';
    return raw.normalize('NFKC').trim().toLowerCase();
}

function audioSimilarity(a?: AudioFeatures, b?: AudioFeatures): number | undefined {
    if (!a || !b) return undefined;
    const timbre = histogramIntersection(a.timbre, b.timbre);
    if (timbre === undefined) return undefined;
    const rhythm = histogramIntersection(a.rhythm, b.rhythm);
    const chroma = histogramIntersection(a.chroma, b.chroma);
    const tempoWeight = a.bpm && b.bpm ? 0.08 * Math.min(a.confidence, b.confidence) : 0;
    const num =
        0.42 * timbre +
        0.2 * (rhythm ?? 0) +
        0.16 * (chroma ?? 0) +
        0.08 * (1 - Math.abs(a.energy - b.energy)) +
        0.06 * (1 - Math.abs(a.dynamics - b.dynamics)) +
        tempoWeight * Math.exp(-Math.abs(a.bpm - b.bpm) / 15);
    const den =
        0.56 + (rhythm === undefined ? 0 : 0.2) + (chroma === undefined ? 0 : 0.16) + tempoWeight;
    return num / den;
}

function candidateSimilarity(
    a: ScoredItem,
    b: ScoredItem,
    audioFeatures?: ReadonlyMap<string, AudioFeatures>,
): number {
    let sim = 0;
    if (a.artistKey && a.artistKey === b.artistKey) sim += 0.45;
    if (a.song.albumId && a.song.albumId === b.song.albumId) sim += 0.3;
    const meta = Math.max(metadataOverlap(a.meta, b.meta), metadataOverlap(b.meta, a.meta));
    sim += 0.25 * meta;
    const audio = audioSimilarity(audioFeatures?.get(a.song.id), audioFeatures?.get(b.song.id));
    if (audio !== undefined) sim = 0.65 * Math.min(1, sim) + 0.35 * audio;
    return Math.min(1, sim);
}

function dedupeCandidates(
    seed: Song | undefined,
    candidates: Song[],
    excluded: Set<string>,
    excludedKeys: Set<string>,
    allowCrossServer?: boolean,
): Song[] {
    const byId = new Map<string, Song>();
    const byKey = new Map<string, Song>();

    for (const song of candidates) {
        if (!song.id || song.missing || excluded.has(song.id)) continue;
        if (!allowCrossServer && seed?._serverId && song._serverId !== seed._serverId) continue;

        const key = strictSongDedupeKey(song);
        if (key && excludedKeys.has(key)) continue;

        const prevById = byId.get(song.id);
        if (prevById) {
            if (songRichness(song) > songRichness(prevById)) byId.set(song.id, song);
            continue;
        }
        if (key) {
            const prevByKey = byKey.get(key);
            if (prevByKey) {
                const prevOnline = isOnlineSong(prevByKey);
                const nextOnline = isOnlineSong(song);
                const preferNext =
                    (prevOnline && !nextOnline) ||
                    (prevOnline === nextOnline && songRichness(song) > songRichness(prevByKey));
                if (preferNext) {
                    byId.delete(prevByKey.id);
                    byId.set(song.id, song);
                    byKey.set(key, song);
                }
                continue;
            }
            byKey.set(key, song);
        }
        byId.set(song.id, song);
    }

    return [...byId.values()];
}

function histogramIntersection(a: number[], b: number[]): number | undefined {
    if (!a.length || a.length !== b.length) return undefined;
    let left = 0;
    let right = 0;
    for (let i = 0; i < a.length; i++) {
        left += a[i];
        right += b[i];
    }
    if (!(left > 0 && right > 0)) return undefined;
    let common = 0;
    for (let i = 0; i < a.length; i++) common += Math.min(a[i] / left, b[i] / right);
    return common;
}

function scoreCandidates(
    seed: Song | undefined,
    pool: Song[],
    options: RerankOptions,
): ScoredItem[] {
    const seedMeta = seed ? extractMetadataVector(seed) : new Map<string, number>();
    const seedAudio = seed ? options.audioFeatures?.get(seed.id) : undefined;
    const total = pool.length;
    const scored: ScoredItem[] = [];

    pool.forEach((song, idx) => {
        const meta = extractMetadataVector(song);
        const overlap = seed ? metadataOverlap(seedMeta, meta) : 0;
        const era = seed
            ? eraProximity(seed.releaseYear ?? seed.year, song.releaseYear ?? song.year)
            : 0;
        const metaScore = Math.min(1, overlap * 0.88 + era * 0.12);
        const sound = audioSimilarity(seedAudio, options.audioFeatures?.get(song.id));
        const hint = options.baseScores?.get(song.id) ?? 0;
        const tempo = seed?.bpm && song.bpm ? Math.exp(-Math.abs(seed.bpm - song.bpm) / 15) : 0;
        const pref =
            (song.userFavorite ? 0.03 : 0) +
            0.005 * Math.min(4, Math.log2(1 + Math.max(0, song.playCount ?? 0)));
        const rankPrior = hint > 0 ? hint : Math.max(0.2, 1 - idx / Math.max(total, 1)) * 0.1;

        const isSimilar =
            !seed || hint > 0 || overlap >= 0.15 || (sound !== undefined && sound >= 0.72);
        if (options.onlySimilar && !isSimilar) return;

        const relevance =
            0.42 * metaScore + 0.28 * rankPrior + 0.22 * (sound ?? 0.5) + 0.04 * tempo + pref;
        scored.push({ artistKey: artistKeyOf(song), meta, relevance, song });
    });

    return scored.sort((a, b) => b.relevance - a.relevance);
}

function selectWithMmr(
    candidates: ScoredItem[],
    cfg: {
        artistCooldown: number;
        audioFeatures?: ReadonlyMap<string, AudioFeatures>;
        limit: number;
        maxPerAlbum: number;
        mmrLambda: number;
    },
): Song[] {
    const remaining = [...candidates];
    const selected: ScoredItem[] = [];
    const albumCounts = new Map<string, number>();

    while (selected.length < cfg.limit && remaining.length > 0) {
        const recentArtists = new Set(
            cfg.artistCooldown > 0
                ? selected
                      .slice(-cfg.artistCooldown)
                      .map((item) => item.artistKey)
                      .filter(Boolean)
                : [],
        );

        let bestIdx = -1;
        let bestScore = -Infinity;

        for (let i = 0; i < remaining.length; i++) {
            const cand = remaining[i];
            const albumId = cand.song.albumId;
            if (albumId && (albumCounts.get(albumId) ?? 0) >= cfg.maxPerAlbum) continue;
            if (cand.artistKey && recentArtists.has(cand.artistKey)) continue;

            let maxSim = 0;
            for (const chosen of selected) {
                const sim = candidateSimilarity(cand, chosen, cfg.audioFeatures);
                if (sim > maxSim) maxSim = sim;
            }
            const mmr = cfg.mmrLambda * cand.relevance - (1 - cfg.mmrLambda) * maxSim;
            if (mmr > bestScore) {
                bestScore = mmr;
                bestIdx = i;
            }
        }

        if (bestIdx === -1) break;
        const [picked] = remaining.splice(bestIdx, 1);
        selected.push(picked);
        if (picked.song.albumId) {
            albumCounts.set(picked.song.albumId, (albumCounts.get(picked.song.albumId) ?? 0) + 1);
        }
    }

    return selected.map((item) => item.song);
}
