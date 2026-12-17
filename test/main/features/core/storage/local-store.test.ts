import { expect, it, vi } from 'vitest';

import { LocalStore, StoreClient } from '/@/main/features/core/storage/local-store';

const scope = { accountId: 'a', mediaVersion: 'v', serverId: 's', songId: '1' };

const clientWith = (handle: (method: string, params: any) => unknown) => {
    const request = vi.fn(async (method: string, params?: unknown) => handle(method, params));
    return { client: { request } as unknown as StoreClient, request };
};

it('opens once per backend process and again after a restart', async () => {
    const result = (method: string) => ({ entry: null, method });
    const first = clientWith(result);
    const second = clientWith(result);
    let current = first.client;
    const store = new LocalStore(
        async () => current,
        () => 'C:\\data\\store.sqlite3',
    );
    await Promise.all([store.getLyricsCache(scope), store.getLyricsCache(scope)]);
    const opens = (request: typeof first.request) =>
        request.mock.calls.filter(([method]) => method === 'storeOpen');
    expect(opens(first.request)).toEqual([['storeOpen', { path: 'C:\\data\\store.sqlite3' }]]);

    current = second.client;
    await store.getLyricsCache(scope);
    expect(opens(second.request)).toHaveLength(1);
});

it('retries a failed open on the next call', async () => {
    let failures = 1;
    const { client, request } = clientWith((method) => {
        if (method === 'storeOpen' && failures-- > 0) throw new Error('STORE_ERROR');
        return { binding: null, method };
    });
    const store = new LocalStore(
        async () => client,
        () => 'store',
    );
    await expect(store.getLyricsBinding(scope)).rejects.toThrow('STORE_ERROR');
    await expect(store.getLyricsBinding(scope)).resolves.toBeNull();
    expect(request.mock.calls.map(([method]) => method)).toEqual([
        'storeOpen',
        'storeOpen',
        'lyricsBindingGet',
    ]);
});

it('reads every page of bindings', async () => {
    const record = { binding: { offsetMs: 1, selection: null }, scope };
    const { client } = clientWith((method, params) => ({
        bindings: Array.from({ length: params?.offset ? 1 : 100 }, () => record),
        method,
    }));
    const store = new LocalStore(
        async () => client,
        () => 'store',
    );
    expect(await store.listLyricsBindings()).toHaveLength(101);
});
