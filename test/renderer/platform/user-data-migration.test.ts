import { describe, expect, it, vi } from 'vitest';

import { applyPendingUserDataSnapshot } from '/@/renderer/platform/user-data-migration';
import { ServerType } from '/@/shared/types/domain-types';
import { PlayerRepeat, PlayerShuffle } from '/@/shared/types/types';

function createMemoryStorage(initial: Record<string, string> = {}) {
    const map = new Map(Object.entries(initial));
    return {
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => {
            map.set(key, value);
        },
    };
}

const VALID_SNAPSHOT = {
    appVersion: '0.1.0-beta.4',
    exportedAt: '2026-12-17T00:00:00.000Z',
    format: 'hibiki-user-data',
    formatVersion: 1,
    lyricsBindings: [],
    queue: {
        default: [],
        index: -1,
        priority: [],
        repeat: PlayerRepeat.NONE,
        shuffle: PlayerShuffle.NONE,
        shuffled: [],
        songs: [],
    },
    servers: [
        {
            id: 'srv-1',
            isCurrent: true,
            name: 'Home',
            type: ServerType.NAVIDROME,
            url: 'https://music.example.com',
            username: 'alice',
        },
    ],
    settings: { values: { general: { language: 'en' } }, version: 20 },
};

describe('applyPendingUserDataSnapshot', () => {
    it('imports valid snapshot once and flags re-authentication for keyring', async () => {
        let consumed = false;
        const invokeFn = vi.fn(async (cmd: string) => {
            if (cmd === 'load_pending_user_data_snapshot') {
                return consumed ? null : VALID_SNAPSHOT;
            }
            if (cmd === 'mark_user_data_snapshot_imported') {
                consumed = true;
            }
            return undefined;
        });
        const storage = createMemoryStorage();

        const first = await applyPendingUserDataSnapshot({ invokeFn, storage });
        expect(first).toEqual({ imported: true, needsReauth: true });

        const auth = JSON.parse(storage.getItem('store_authentication')!);
        expect(auth.state.currentServer.id).toBe('srv-1');
        expect(auth.state.currentServer.credential).toBe('');
        expect(storage.getItem('hibiki_migration_reauth_required')).toBe('1');
        expect(JSON.parse(storage.getItem('store_settings')!).version).toBe(20);

        const second = await applyPendingUserDataSnapshot({ invokeFn, storage });
        expect(second).toEqual({ imported: false, needsReauth: false });
    });

    it('does not overwrite existing servers already stored in WebView', async () => {
        const invokeFn = vi.fn(async (cmd: string) =>
            cmd === 'load_pending_user_data_snapshot' ? VALID_SNAPSHOT : undefined,
        );
        const existing = JSON.stringify({
            state: { serverList: { existing: { id: 'existing' } } },
            version: 2,
        });
        const storage = createMemoryStorage({ store_authentication: existing });

        const result = await applyPendingUserDataSnapshot({ invokeFn, storage });
        expect(result).toEqual({ imported: false, needsReauth: false });
        expect(storage.getItem('store_authentication')).toBe(existing);
    });
});
