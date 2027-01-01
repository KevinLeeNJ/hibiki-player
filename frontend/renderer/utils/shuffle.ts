const MAX_CRYPTO_UINT32_CHUNK = 16384; // 65,536 bytes WebCrypto spec limit

/**
 * Returns up to `limit` uniformly sampled items in shuffled order without mutating `items`.
 * Performs only O(min(limit, items.length)) swaps and a single batched WebCrypto call.
 */
export function sampleShuffled<T>(items: readonly T[], limit: number): T[] {
    const len = items.length;
    if (limit <= 0 || len === 0) {
        return [];
    }

    const count = Math.min(limit, len);
    if (count >= len) {
        return shuffleInPlace(items.slice());
    }

    const pool = items.slice();
    const randoms = fillRandomUint32(count);
    for (let i = 0; i < count; i++) {
        const j = i + Math.floor((randoms[i] / 0x100000000) * (len - i));
        const tmp = pool[i];
        pool[i] = pool[j];
        pool[j] = tmp;
    }
    return pool.slice(0, count);
}

export function shuffle<T>(array: T[]): T[] {
    return shuffleInPlace(array.slice());
}

export function shuffleInPlace<T>(array: T[]): T[] {
    const len = array.length;
    if (len <= 1) {
        return array;
    }

    const randoms = fillRandomUint32(len - 1);
    for (let i = len - 1, r = 0; i > 0; i--, r++) {
        const j = Math.floor((randoms[r] / 0x100000000) * (i + 1));
        const tmp = array[i];
        array[i] = array[j];
        array[j] = tmp;
    }
    return array;
}

function fillRandomUint32(length: number): Uint32Array {
    const buffer = new Uint32Array(length);
    for (let offset = 0; offset < length; offset += MAX_CRYPTO_UINT32_CHUNK) {
        const end = Math.min(length, offset + MAX_CRYPTO_UINT32_CHUNK);
        crypto.getRandomValues(buffer.subarray(offset, end));
    }
    return buffer;
}
