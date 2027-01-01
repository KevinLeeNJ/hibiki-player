import '/@/shared/styles/layers.css';

import { QueryClientProvider } from '@tanstack/react-query';
import {
    PersistedClient,
    Persister,
    PersistQueryClientProvider,
} from '@tanstack/react-query-persist-client';
import { del, get, set } from 'idb-keyval';
import { createRoot } from 'react-dom/client';

import { applyPlatformDocumentAttributes } from '/@/renderer/platform/platform-chrome';
import { initDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';

async function bootstrap() {
    await initDesktopBridge();
    applyPlatformDocumentAttributes();

    const isDesktopClient = isDesktop();
    const [{ App }, { queryClient }] = await Promise.all([
        import('/@/renderer/app'),
        import('/@/renderer/lib/react-query'),
    ]);

    const root = createRoot(document.getElementById('root')!);
    if (isDesktopClient) {
        // Desktop never persists queries. Avoid restoring or serializing an empty cache.
        root.render(
            <QueryClientProvider client={queryClient}>
                <App />
            </QueryClientProvider>,
        );
        return;
    }

    root.render(
        <PersistQueryClientProvider
            client={queryClient}
            persistOptions={{
                buster: 'feishin',
                dehydrateOptions: {
                    shouldDehydrateQuery: ({ queryKey, state }) =>
                        state.status === 'success' &&
                        queryKey.includes('song') &&
                        queryKey.includes('lyrics') &&
                        queryKey.includes('select'),
                },
                hydrateOptions: { defaultOptions: { queries: { gcTime: DAY } } },
                maxAge: DAY,
                persister: lyricsCache,
            }}
        >
            <App />
        </PersistQueryClientProvider>,
    );
}

const DAY = 24 * 60 * 60 * 1000;
const lyricsCache: Persister = {
    persistClient: (client) => set('feishin', client),
    removeClient: () => del('feishin'),
    restoreClient: () => get<PersistedClient>('feishin'),
};

void bootstrap();
