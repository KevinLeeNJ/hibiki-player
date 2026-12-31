import type { ContextModalProps } from '@mantine/modals';

// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { AddToPlaylistContextModal } from '/@/renderer/features/playlists/components/add-to-playlist-context-modal';
import { queryClient } from '/@/renderer/lib/react-query';

const mocks = vi.hoisted(() => ({
    close: vi.fn(),
    create: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    write: vi.fn(),
}));
vi.mock('/@/renderer/components/item-list/helpers/item-list-infinite-loader', () => ({
    infiniteLoaderDataQueryKey: () => ['list'],
}));
vi.mock('@mantine/modals', () => ({ closeModal: mocks.close }));
vi.mock('/@/renderer/store', () => ({ useCurrentServerId: () => 'library' }));
vi.mock('/@/renderer/features/playlists/hooks/use-recent-playlists', () => ({
    useRecentPlaylists: () => ({ addRecentPlaylist: vi.fn() }),
}));
vi.mock('/@/renderer/utils', () => ({ formatDurationString: () => '' }));
vi.mock('/@/renderer/utils/logger', () => ({ logger: {} }));
vi.mock('/@/renderer/components/item-image/item-image', () => ({ ItemImage: () => null }));
vi.mock('/@/renderer/api/controller', () => ({ controller: {} }));
vi.mock('/@/renderer/api', () => ({
    api: {
        controller: {
            addToPlaylist: mocks.write,
            createPlaylist: mocks.create,
            getPlaylistList: async () => ({ items: [] }),
            getPlaylistSongIds: async () => ({ items: [] }),
        },
    },
}));
vi.mock('/@/shared/components/toast/toast', () => ({
    toast: { error: mocks.error, info: vi.fn(), success: mocks.success },
}));
vi.mock('react-i18next', async (load) => ({
    ...(await load<typeof import('react-i18next')>()),
    useTranslation: () => ({
        t: (key: string, params?: { message?: number; numOfPlaylists?: number }) =>
            params?.message ? `${params.message}/${params.numOfPlaylists}` : key,
    }),
}));
afterEach(() => {
    cleanup();
    queryClient.clear();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
});
function submit(initialSelectedIds: string[]) {
    vi.stubGlobal('matchMedia', () => ({
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    }));
    vi.stubGlobal(
        'ResizeObserver',
        class {
            disconnect = vi.fn();
            observe = vi.fn();
            unobserve = vi.fn();
        },
    );
    const { container } = render(
        <MantineProvider env="test">
            <QueryClientProvider client={queryClient}>
                <AddToPlaylistContextModal
                    context={{} as ContextModalProps['context']}
                    id="modal"
                    innerProps={{ initialSelectedIds, songId: ['a', 'b'] }}
                />
            </QueryClientProvider>
        </MantineProvider>,
    );
    const form = container.querySelector('form')!;
    if (!initialSelectedIds.length) {
        fireEvent.change(container.querySelector('input')!, { target: { value: 'Mix' } });
        fireEvent.click(
            Array.from(container.querySelectorAll('button')).find((button) =>
                button.textContent?.includes('form.addToPlaylist.create'),
            )!,
        );
    }
    fireEvent.submit(form);
    return form;
}
it('keeps the dialog open and avoids a success toast on rejected writes', async () => {
    mocks.write.mockRejectedValue(new Error('denied'));
    submit(['one']);
    await waitFor(() =>
        expect(mocks.error).toHaveBeenCalledWith(
            expect.objectContaining({ message: expect.stringContaining('denied') }),
        ),
    );
    expect(mocks.close).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
});
it('counts only successful destinations even if another playlist fails', async () => {
    mocks.write.mockRejectedValueOnce(new Error('denied')).mockResolvedValueOnce(null);
    submit(['one', 'two']);
    await waitFor(() => expect(mocks.close).toHaveBeenCalledWith('modal'));
    expect(mocks.success).toHaveBeenCalledWith({ message: '2/1' });
    expect(mocks.error).toHaveBeenCalledTimes(1);
});

it('retries a failed prefill without creating a second playlist', async () => {
    mocks.create.mockResolvedValue({ id: 'new' });
    mocks.write.mockRejectedValueOnce(new Error('denied')).mockResolvedValueOnce(null);
    const form = submit([]);
    await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1));
    fireEvent.submit(form);
    await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.write).toHaveBeenCalledTimes(2);
    expect(mocks.write).toHaveBeenLastCalledWith({
        apiClientProps: { serverId: 'library' },
        body: { songId: ['a', 'b'] },
        query: { id: 'new' },
    });
});
