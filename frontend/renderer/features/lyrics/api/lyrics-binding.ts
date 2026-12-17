import { buildLyricsScope, getLyricsService } from './lyrics-service';

import { logger } from '/@/renderer/utils/logger';
import { LyricsOverride, QueueSong } from '/@/shared/types/domain-types';

/** The user's manual choice for one song, as held by the lyrics query. */
export interface BindingState {
    /** False while a change still has to reach the store; undefined before the store answered. */
    bindingSaved?: boolean;
    overrideSelection: LyricsOverride | null;
    selectedOffsetMs: null | number;
}

/**
 * The store is authoritative, because it separates accounts and media revisions. Choices it has
 * not received yet, including those persisted by earlier versions, are written to it first.
 */
export async function resolveLyricsBinding(
    serverId: string,
    song: QueueSong,
    previous: BindingState | undefined,
): Promise<BindingState> {
    const kept: BindingState = {
        overrideSelection: previous?.overrideSelection ?? null,
        selectedOffsetMs: previous?.selectedOffsetMs ?? null,
    };
    const isPending =
        previous?.bindingSaved === false ||
        (!previous?.bindingSaved &&
            (kept.overrideSelection !== null || kept.selectedOffsetMs !== null));
    if (isPending) {
        return { ...kept, bindingSaved: await saveLyricsBinding(serverId, song, kept) };
    }

    const service = getLyricsService();
    if (!service) return kept;
    try {
        const binding = await service.getLyricsBinding(buildLyricsScope(serverId, song));
        return {
            bindingSaved: true,
            overrideSelection: binding?.selection ?? null,
            selectedOffsetMs: binding?.offsetMs ?? null,
        };
    } catch (error) {
        logger.warn('Lyrics binding could not be read', { error });
        return { ...kept, bindingSaved: previous?.bindingSaved };
    }
}

/** Save the binding. Returns false, keeping the change pending, when the store is unavailable. */
export async function saveLyricsBinding(
    serverId: string,
    song: QueueSong,
    { overrideSelection, selectedOffsetMs }: BindingState,
): Promise<boolean> {
    const service = getLyricsService();
    if (!service) return false;
    try {
        await service.setLyricsBinding(buildLyricsScope(serverId, song), {
            offsetMs: selectedOffsetMs,
            selection: overrideSelection,
        });
        return true;
    } catch (error) {
        logger.warn('Lyrics binding could not be saved', { error });
        return false;
    }
}
