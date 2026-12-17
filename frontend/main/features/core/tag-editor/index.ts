import type {
    ArtworkOp,
    ReadLocalImageResult,
    ReadSongMetadataBatchResult,
    TagValue,
    WriteSongTagsBatchResult,
} from '/@/shared/types/tag-editor';

import { ipcMain, type WebContents } from 'electron';

import { getBackend, onBackendServiceEvent } from '/@/main/features/core/backend';
import { assertTrustedSender } from '/@/main/features/core/backend/trusted-sender';

let progressTarget: null | WebContents = null;

onBackendServiceEvent((event) => {
    if (event.type !== 'tagEditorProgress') return;
    if (progressTarget && !progressTarget.isDestroyed()) {
        progressTarget.send('batch-progress', {
            processed: event.processed,
            total: event.total,
        });
    }
});

ipcMain.handle('cancel-read-song-metadata', async (event) => {
    assertTrustedSender(event);
    try {
        const backend = await getBackend();
        await backend.request('tagEditorCancel');
    } catch {
        // Ignore cancel failures if backend is not active
    }
});

ipcMain.handle(
    'read-song-metadata-batch',
    async (event, filePaths: string[]): Promise<ReadSongMetadataBatchResult> => {
        assertTrustedSender(event);
        progressTarget = event.sender;
        try {
            const backend = await getBackend();
            const res = await backend.request('tagEditorReadBatch', { filePaths }, 120_000);
            return res.data as ReadSongMetadataBatchResult;
        } catch (err) {
            return { artworkKind: 'none', error: String(err), success: false };
        } finally {
            if (progressTarget === event.sender) progressTarget = null;
        }
    },
);

ipcMain.handle(
    'write-song-tags-batch',
    async (
        event,
        filePaths: string[],
        edits: Record<string, TagValue>,
        removed: string[],
        artworkOp?: ArtworkOp,
    ): Promise<WriteSongTagsBatchResult> => {
        assertTrustedSender(event);
        progressTarget = event.sender;
        try {
            const backend = await getBackend();
            const serializedArtwork =
                artworkOp?.type === 'set'
                    ? {
                          bytes: Array.from(artworkOp.bytes),
                          mimeType: artworkOp.mimeType,
                          type: 'set',
                      }
                    : artworkOp;
            const res = await backend.request(
                'tagEditorWriteBatch',
                { artworkOp: serializedArtwork, edits, filePaths, removed },
                120_000,
            );
            return res.data as WriteSongTagsBatchResult;
        } catch (err) {
            return { error: String(err), success: false };
        } finally {
            if (progressTarget === event.sender) progressTarget = null;
        }
    },
);

ipcMain.handle(
    'read-local-image',
    async (event, filePath: string): Promise<ReadLocalImageResult> => {
        assertTrustedSender(event);
        try {
            const backend = await getBackend();
            const res = await backend.request('tagEditorReadLocalImage', { filePath });
            return res.data as ReadLocalImageResult;
        } catch (err) {
            return { error: String(err), success: false };
        }
    },
);
