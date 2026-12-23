import type { Song } from '/@/shared/types/domain-types';

type Vector = Map<string, number>;

export function styleNeighbors(seed: Song, candidates: Song[], onlySimilar: boolean): Song[] {
    const seen = new Set([seed.id]);
    const pool = candidates.filter((song) => {
        if (!song.id || song.missing || song._serverId !== seed._serverId || seen.has(song.id)) {
            return false;
        }
        seen.add(song.id);
        return true;
    });
    const target = features(seed);
    const vectors = pool.map(features);
    normalize([target, ...vectors]);
    return pool
        .map((song, index) => ({ score: cosine(target, vectors[index]), song }))
        .filter(({ score }) => !onlySimilar || score > 0)
        .sort((a, b) => b.score - a.score)
        .map(({ song }) => song);
}

function cosine(seed: Vector, candidate: Vector) {
    let score = 0;
    for (const [key, value] of seed) score += value * (candidate.get(key) ?? 0);
    return score;
}

function features(song: Song): Vector {
    const vector: Vector = new Map();
    const add = (kind: string, value: string, weight: number) => {
        if (typeof value !== 'string') return;
        const key = value.normalize('NFKC').trim().toLowerCase();
        if (key) vector.set(`${kind}:${key}`, weight);
    };
    for (const genre of song.genres ?? []) add('genre', genre.name, 4);
    for (const [tag, values] of Object.entries(song.tags ?? {})) {
        if (Array.isArray(values) && /^(mood|style|genre)$/i.test(tag)) {
            for (const value of values) add(tag.toLowerCase(), value, 4);
        }
    }
    for (const artist of [...(song.artists ?? []), ...(song.albumArtists ?? [])]) {
        add('artist', artist.name, 2);
    }
    if (!song.artists?.length) add('artist', song.artistName, 2);
    if (song.albumId) add('album', song.albumId, 1);

    // Overlapping bins keep nearby tempos close even across a bucket boundary.
    if (song.bpm && Number.isFinite(song.bpm) && song.bpm > 0) {
        const tempo = song.bpm / 10;
        const lower = Math.floor(tempo);
        vector.set(`tempo:${lower}`, 2 * (lower + 1 - tempo));
        if (tempo > lower) vector.set(`tempo:${lower + 1}`, 2 * (tempo - lower));
    }
    return vector;
}

// Fit smoothed inverse document frequencies on this library sample. Cap the
// boost so a rare album cannot dominate genre and mood in a small sample.
function normalize(vectors: Vector[]) {
    const counts: Vector = new Map();
    for (const vector of vectors) {
        for (const key of vector.keys()) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const vector of vectors) {
        let squaredNorm = 0;
        for (const [key, weight] of vector) {
            const idf = 1 + Math.log((1 + vectors.length) / (1 + counts.get(key)!));
            const value = weight * Math.min(idf, 2);
            squaredNorm += value * value;
            vector.set(key, value);
        }
        const norm = Math.sqrt(squaredNorm);
        for (const [key, value] of vector) vector.set(key, value / norm);
    }
}
