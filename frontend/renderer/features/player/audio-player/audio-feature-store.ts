import type { AudioFeatures } from '/@/shared/backend/audio';

import { promisifyRequest } from 'idb-keyval';

import { audioFeaturesSchema } from '/@/shared/backend/audio';

const VERSION = 1;
const MAX_TRACKS = 4096;
const SUMMARY = 'summary';
const ONSETS = 'onsets';
let database: Promise<IDBDatabase> | undefined;

export async function deleteFeatures(prefix?: string) {
    const db = await openDatabase();
    const tx = db.transaction([SUMMARY, ONSETS], 'readwrite');
    for (const name of [SUMMARY, ONSETS]) {
        const store = tx.objectStore(name);
        if (prefix) {
            // Server prefixes end in ':', immediately before ';' in IndexedDB string order.
            store.delete(IDBKeyRange.bound(prefix, prefix.slice(0, -1) + ';', false, true));
        } else {
            store.clear();
        }
    }
    return promisifyRequest(tx);
}

export async function readFeatures(keys: string[], withOnsets: boolean) {
    const db = await openDatabase();
    const tx = db.transaction(withOnsets ? [SUMMARY, ONSETS] : SUMMARY);
    const summaries = tx.objectStore(SUMMARY);
    const onsets = withOnsets ? tx.objectStore(ONSETS) : undefined;
    return Promise.all(
        keys.map(async (key) => {
            const [row, bytes] = await Promise.all([
                promisifyRequest(summaries.get(key)),
                onsets && promisifyRequest(onsets.get(key)),
            ]);
            if (!row?.features) return undefined;
            if (bytes !== undefined && (!(bytes instanceof Uint8Array) || bytes.length > 15000)) {
                return undefined;
            }
            return audioFeaturesSchema.safeParse({
                ...row.features,
                onsets: bytes ? Array.from(bytes) : [],
            }).data;
        }),
    );
}

export async function writeFeatures(key: string, features: AudioFeatures) {
    const db = await openDatabase();
    const tx = db.transaction([SUMMARY, ONSETS], 'readwrite');
    const summaries = tx.objectStore(SUMMARY);
    const onsets = tx.objectStore(ONSETS);
    summaries.put({ features: { ...features, onsets: [] }, written: Date.now() }, key);
    if (features.onsets.length) onsets.put(Uint8Array.from(features.onsets), key);
    else onsets.delete(key);

    // Evict in the same transaction, without loading any feature vectors.
    const count = summaries.count();
    count.onsuccess = () => {
        if (count.result <= MAX_TRACKS) return;
        const oldest = summaries.index('written').getAllKeys(undefined, count.result - MAX_TRACKS);
        oldest.onsuccess = () => {
            for (const expired of oldest.result) {
                summaries.delete(expired);
                onsets.delete(expired);
            }
        };
    };
    return promisifyRequest(tx);
}

// Both stores contain derived data. Bump VERSION to discard incompatible analyses.
function openDatabase() {
    if (database) return database;
    const request = indexedDB.open('hibiki-audio-features', VERSION);
    request.onupgradeneeded = () => {
        const db = request.result;
        for (const name of [SUMMARY, ONSETS]) {
            if (db.objectStoreNames.contains(name)) db.deleteObjectStore(name);
        }
        db.createObjectStore(SUMMARY).createIndex('written', 'written');
        db.createObjectStore(ONSETS);
    };
    database = promisifyRequest(request).then(
        (db) => {
            db.onclose = () => {
                database = undefined;
            };
            db.onversionchange = () => {
                db.close();
                database = undefined;
            };
            return db;
        },
        (error: unknown) => {
            database = undefined;
            throw error;
        },
    );
    return database;
}
