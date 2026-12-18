import { invoke } from '@tauri-apps/api/core';

import { type UserDataExport, userDataExportSchema } from '/@/shared/user-data/user-data-export';

const AUTH_STORAGE_KEY = 'store_authentication';
const SETTINGS_STORAGE_KEY = 'store_settings';
const PLAYER_STORAGE_KEY = 'player-store';
const REAUTH_FLAG_KEY = 'hibiki_migration_reauth_required';

export interface SnapshotMigrationDeps {
    invokeFn?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
    storage?: Pick<Storage, 'getItem' | 'setItem'>;
}

export interface SnapshotMigrationResult {
    imported: boolean;
    needsReauth: boolean;
}

/**
 * Import a pending `hibiki-user-data.json` snapshot into browser storage before Zustand
 * stores initialize on Tauri (compensating for WebView origin change after Electron upgrade).
 */
export async function applyPendingUserDataSnapshot(
    deps: SnapshotMigrationDeps = {},
): Promise<SnapshotMigrationResult> {
    const invokeFn = deps.invokeFn ?? invoke;
    const storage = deps.storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!storage) {
        return { imported: false, needsReauth: false };
    }

    const raw = await invokeFn('load_pending_user_data_snapshot');
    if (raw === null || raw === undefined) {
        return { imported: false, needsReauth: false };
    }

    const parsed = userDataExportSchema.safeParse(raw);
    if (!parsed.success) {
        return { imported: false, needsReauth: false };
    }

    let imported = false;
    let needsReauth = false;
    if (!hasExistingServers(storage)) {
        needsReauth = seedAuthStorage(storage, parsed.data.servers);
        seedSettingsStorage(storage, parsed.data.settings);
        seedQueueStorage(storage, parsed.data.queue);
        if (needsReauth) {
            storage.setItem(REAUTH_FLAG_KEY, '1');
        }
        imported = true;
    }

    for (const record of parsed.data.lyricsBindings) {
        await invokeFn('backend_request', {
            method: 'lyricsBindingPut',
            params: { binding: record.binding, scope: record.scope },
        }).catch(() => undefined);
    }

    await invokeFn('mark_user_data_snapshot_imported');
    return { imported, needsReauth };
}

function hasExistingServers(storage: Pick<Storage, 'getItem'>): boolean {
    const raw = storage.getItem(AUTH_STORAGE_KEY);
    if (!raw) {
        return false;
    }
    try {
        const parsed = JSON.parse(raw) as { state?: { serverList?: Record<string, unknown> } };
        return Object.keys(parsed?.state?.serverList ?? {}).length > 0;
    } catch {
        return false;
    }
}

function seedAuthStorage(
    storage: Pick<Storage, 'setItem'>,
    servers: UserDataExport['servers'],
): boolean {
    if (servers.length === 0) {
        return false;
    }
    const serverList: Record<string, unknown> = {};
    let currentServer: unknown = null;

    for (const server of servers) {
        const { isCurrent, ...rest } = server;
        const entry = { ...rest, credential: '', savePassword: false };
        serverList[server.id] = entry;
        if (isCurrent) {
            currentServer = entry;
        }
    }

    storage.setItem(
        AUTH_STORAGE_KEY,
        JSON.stringify({ state: { currentServer, serverList }, version: 2 }),
    );
    return true;
}

function seedQueueStorage(
    storage: Pick<Storage, 'getItem' | 'setItem'>,
    queue: UserDataExport['queue'],
): void {
    if (storage.getItem(PLAYER_STORAGE_KEY) || queue.songs.length === 0) {
        return;
    }
    const songs = Object.fromEntries(queue.songs.map((song) => [song._uniqueId, song]));
    storage.setItem(
        PLAYER_STORAGE_KEY,
        JSON.stringify({
            state: {
                player: {
                    index: queue.index,
                    repeat: queue.repeat,
                    shuffle: queue.shuffle,
                },
                queue: {
                    default: queue.default,
                    priority: queue.priority,
                    shuffled: queue.shuffled,
                    songs,
                },
            },
            version: 4,
        }),
    );
}

function seedSettingsStorage(
    storage: Pick<Storage, 'getItem' | 'setItem'>,
    settings: UserDataExport['settings'],
): void {
    if (storage.getItem(SETTINGS_STORAGE_KEY)) {
        return;
    }
    storage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({ state: settings.values, version: settings.version }),
    );
}
