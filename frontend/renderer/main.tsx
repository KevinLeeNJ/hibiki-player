import {
    PersistedClient,
    Persister,
    PersistQueryClientProvider,
} from '@tanstack/react-query-persist-client';
import { del, get, set } from 'idb-keyval';
import { createRoot } from 'react-dom/client';

import { applyPlatformDocumentAttributes } from '/@/renderer/platform/platform-chrome';
import { initDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { applyPendingUserDataSnapshot } from '/@/renderer/platform/user-data-migration';

async function bootstrap() {
    const bridge = await initDesktopBridge();
    applyPlatformDocumentAttributes();
    if (bridge?.runtimeInfo.host === 'tauri') {
        await applyPendingUserDataSnapshot().catch((error) => {
            console.warn('[hibiki] Pending user data snapshot import skipped:', error);
        });
    }

    const isDesktopClient = isDesktop();
    const [{ App }, { queryClient }] = await Promise.all([
        import('/@/renderer/app'),
        import('/@/renderer/lib/react-query'),
    ]);

    const indexedDbPersister = createIDBPersister(isDesktopClient, 'feishin');

    createRoot(document.getElementById('root')!).render(
        <PersistQueryClientProvider
            client={queryClient}
            persistOptions={{
                buster: 'feishin',
                dehydrateOptions: {
                    shouldDehydrateQuery: (query) => {
                        if (isDesktopClient) {
                            return false;
                        }
                        const isSuccess = query.state.status === 'success';
                        const isLyricsQueryKey =
                            query.queryKey.includes('song') &&
                            query.queryKey.includes('lyrics') &&
                            query.queryKey.includes('select');

                        return isSuccess && isLyricsQueryKey;
                    },
                },
                hydrateOptions: {
                    defaultOptions: {
                        queries: {
                            gcTime: isDesktopClient ? 1000 * 60 * 5 : 1000 * 60 * 60 * 24,
                        },
                    },
                },
                maxAge: isDesktopClient ? 0 : 1000 * 60 * 60 * 24,
                persister: indexedDbPersister,
            }}
        >
            <App />
        </PersistQueryClientProvider>,
    );
}

function createIDBPersister(isDesktopClient: boolean, idbValidKey: IDBValidKey = 'reactQuery') {
    return {
        persistClient: async (client: PersistedClient) => {
            await set(idbValidKey, client);
        },
        removeClient: async () => {
            await del(idbValidKey);
        },
        restoreClient: async () => {
            if (isDesktopClient) {
                return undefined;
            }
            return await get<PersistedClient>(idbValidKey);
        },
    } as Persister;
}

void bootstrap();
