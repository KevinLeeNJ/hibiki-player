import axios from 'axios';

import { getServerUrl } from '/@/renderer/utils/normalize-server-url';
import {
    PlaylistSongListResponse,
    ServerListItemWithCredential,
} from '/@/shared/types/domain-types';

export const numericSortCollator = new Intl.Collator(undefined, { numeric: true });
export const collator = new Intl.Collator();

export function assertStatus<T extends { status: number }, S extends number = 200>(
    res: T,
    errorMessage: string,
    expectedStatus: S = 200 as S,
): asserts res is Extract<T, { status: S }> extends never
    ? T & { status: S }
    : Extract<T, { status: S }> {
    if (res.status !== expectedStatus) {
        throw new Error(errorMessage);
    }
}

export const playlistSongIds = ({ items, ...page }: PlaylistSongListResponse) => ({
    ...page,
    items: items.map((song) => song.id),
});

export function createCountQuery<Q extends { limit?: number; startIndex?: number }>(
    list: (args: { apiClientProps: any; query: Q }) => Promise<{ totalRecordCount: null | number }>,
) {
    return async ({
        apiClientProps,
        query,
    }: {
        apiClientProps: any;
        query: Q;
    }): Promise<number> => {
        const res = await list({
            apiClientProps,
            query: {
                ...query,
                limit: 1,
                startIndex: 0,
            },
        });
        return res.totalRecordCount ?? 0;
    };
}

export function getFirstLibraryId(musicFolderId?: string | string[]): string | undefined {
    return Array.isArray(musicFolderId) ? musicFolderId[0] : musicFolderId;
}

export function getLibraryIds(musicFolderId?: string | string[]): string[] | undefined {
    if (!musicFolderId) {
        return undefined;
    }

    return Array.isArray(musicFolderId) ? musicFolderId : [musicFolderId];
}

export async function uploadMultipartImage({
    apiClientProps,
    errorMessage,
    image,
    path,
}: {
    apiClientProps: {
        forceRemoteUrl?: boolean;
        server?: null | ServerListItemWithCredential;
        signal?: AbortSignal;
    };
    errorMessage: string;
    image: Uint8Array;
    path: string;
}): Promise<boolean> {
    const server = apiClientProps.server;
    const serverUrl = getServerUrl(server, apiClientProps.forceRemoteUrl);

    if (!serverUrl) {
        throw new Error('Server is required');
    }

    const form = new FormData();
    const bytes = image as Uint8Array<ArrayBuffer>;
    const fileLike =
        typeof File !== 'undefined'
            ? new File([bytes], 'image', { type: 'application/octet-stream' })
            : new Blob([bytes], { type: 'application/octet-stream' });
    form.append('image', fileLike as any);

    const res = await axios.post(`${serverUrl}${path}`, form, {
        headers: {
            'Content-Type': 'multipart/form-data',
            ...(server?.ndCredential && {
                'x-nd-authorization': `Bearer ${server.ndCredential}`,
            }),
        },
        signal: apiClientProps.signal,
        timeout: 30_000,
    });

    assertStatus(res, errorMessage);
    return res.data?.status === 'ok';
}
