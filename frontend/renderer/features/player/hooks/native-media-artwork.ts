import { getItemImageRequest } from '/@/renderer/components/item-image/item-image';
import { useSettingsStore } from '/@/renderer/store';
import { MAX_MEDIA_ARTWORK_BASE64 } from '/@/shared/backend/media-session';
import { fetchImageBlob } from '/@/shared/components/image/fetch-image';
import { ExplicitStatus, LibraryItem, QueueSong } from '/@/shared/types/domain-types';

const SIZE = 192;
const JPEG_PREFIX = 'data:image/jpeg;base64,';

export async function loadNativeMediaArtwork(
    song: QueueSong,
    signal: AbortSignal,
): Promise<string | undefined> {
    if (
        useSettingsStore.getState().general.blurExplicitImages &&
        song.explicitStatus === ExplicitStatus.EXPLICIT
    )
        return;

    const request = getItemImageRequest({
        id: song.imageId,
        imageUrl: song.imageUrl,
        itemType: LibraryItem.SONG,
        serverId: song._serverId,
        size: SIZE,
    });
    if (!request) return;

    const blob = await fetchImageBlob(request, signal, 'low');
    if (blob.size > 12 * 1024 * 1024) return;
    signal.throwIfAborted();
    const bitmap = await createImageBitmap(blob);
    try {
        signal.throwIfAborted();
        const scale = Math.min(1, SIZE / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d', { alpha: false });
        if (!context) return;
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const url = canvas.toDataURL('image/jpeg', 0.8);
        const artwork = url.startsWith(JPEG_PREFIX) ? url.slice(JPEG_PREFIX.length) : '';
        if (artwork && artwork.length <= MAX_MEDIA_ARTWORK_BASE64) return artwork;
    } finally {
        bitmap.close();
    }
    return undefined;
}
