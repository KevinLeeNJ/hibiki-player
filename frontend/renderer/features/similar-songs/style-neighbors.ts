import type { AudioFeatures } from '/@/shared/backend/audio';
import type { Song } from '/@/shared/types/domain-types';

type Vector = Map<string, number>;

export function meaningfulArtist(name?: string) {
    return (
        name &&
        !/^(various artists?|v\.?a\.?|unknown( artist)?|群星|未知艺术家|未知歌手)$/i.test(
            name.trim(),
        )
    );
}

export function styleNeighbors(
    seed: Song,
    candidates: Map<string, Song> | Song[],
    onlySimilar: boolean,
    audio?: ReadonlyMap<string, AudioFeatures>,
): Song[] {
    const target = features(seed);
    const reference = audio?.get(seed.id);
    const pool = Array.isArray(candidates) ? uniqueCandidates(seed, candidates) : candidates;
    return [...pool.values()]
        .map((song) => {
            const metadata = overlap(target, features(song));
            const sound = audioSimilarity(reference, audio?.get(song.id));
            const tempo = seed.bpm && song.bpm ? proximity(seed.bpm, song.bpm) : 0;
            const preference =
                (song.userFavorite ? 0.03 : 0) +
                0.005 * Math.min(4, Math.log2(1 + Math.max(0, song.playCount ?? 0)));
            // Missing audio is neutral between a clear mismatch and a strong match.
            const score = 0.8 * (sound ?? 0.5) + 0.12 * metadata + 0.03 * tempo + preference;
            const similar = sound === undefined ? metadata > 0 : sound >= 0.65;
            return { score, similar, song };
        })
        .filter(({ similar }) => !onlySimilar || similar)
        .sort((a, b) => b.score - a.score)
        .map(({ song }) => song);
}

export function uniqueCandidates(seed: Song, candidates: Song[]) {
    const seen = new Map<string, Song>();
    for (const song of candidates) {
        if (!song.id || song.id === seed.id || song.missing || song._serverId !== seed._serverId) {
            continue;
        }
        const previous = seen.get(song.id);
        if (!previous || richness(song) > richness(previous)) seen.set(song.id, song);
    }
    return seen;
}

function audioSimilarity(a?: AudioFeatures, b?: AudioFeatures) {
    if (!a || !b) return undefined;
    const timbre = intersection(a.timbre, b.timbre);
    if (timbre === undefined) return undefined;
    const rhythm = intersection(a.rhythm, b.rhythm);
    const chroma = intersection(a.chroma, b.chroma);
    const tempoWeight = a.bpm && b.bpm ? 0.08 * Math.min(a.confidence, b.confidence) : 0;
    const score =
        0.42 * timbre +
        0.2 * (rhythm ?? 0) +
        0.16 * (chroma ?? 0) +
        0.08 * (1 - Math.abs(a.energy - b.energy)) +
        0.06 * (1 - Math.abs(a.dynamics - b.dynamics)) +
        tempoWeight * proximity(a.bpm, b.bpm);
    return (
        score /
        (0.56 + (rhythm === undefined ? 0 : 0.2) + (chroma === undefined ? 0 : 0.16) + tempoWeight)
    );
}

function features(song: Song): Vector {
    const vector: Vector = new Map();
    const add = (kind: string, value: string, weight: number) => {
        if (typeof value !== 'string') return;
        const key = value.normalize('NFKC').trim().toLowerCase();
        if (key) vector.set(`${kind}:${key}`, weight);
    };
    for (const genre of song.genres ?? []) add('genre', genre.name, 0.15);
    for (const [tag, values] of Object.entries(song.tags ?? {})) {
        if (Array.isArray(values) && /^(mood|style|genre)$/i.test(tag)) {
            const kind = tag.toLowerCase();
            for (const value of values) add(kind, value, kind === 'genre' ? 0.15 : 0.35);
        }
    }
    for (const artist of [...(song.artists ?? []), ...(song.albumArtists ?? [])]) {
        if (meaningfulArtist(artist.name)) add('artist', artist.name, 0.5);
    }
    if (!song.artists?.length && meaningfulArtist(song.artistName))
        add('artist', song.artistName, 0.5);
    if (song.albumId) add('album', song.albumId, 0.25);
    return vector;
}

// Histogram intersection after L1 normalization, independent of overall gain.
function intersection(a: number[], b: number[]) {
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

function overlap(seed: Vector, candidate: Vector) {
    let score = 0;
    for (const [key, value] of seed) {
        if (candidate.has(key)) score += value;
    }
    return Math.min(1, score);
}

function proximity(a: number, b: number) {
    return Math.exp(-Math.abs(a - b) / 15);
}

function richness(song: Song) {
    return (
        (song.artists?.length ?? 0) +
        (song.albumArtists?.length ?? 0) +
        (song.genres?.length ?? 0) +
        Object.keys(song.tags ?? {}).length +
        Number(Boolean(song.bpm)) +
        Number(Boolean(song.albumId)) +
        Number(Boolean(song.artistName)) +
        Number(Boolean(song.size)) +
        Number(Boolean(song.userFavorite)) +
        Number(Boolean(song.playCount))
    );
}
