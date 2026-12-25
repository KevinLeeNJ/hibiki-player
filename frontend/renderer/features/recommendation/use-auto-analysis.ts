import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { queryKeys } from '/@/renderer/api/query-keys';
import { refreshLibraryClassifications } from '/@/renderer/features/recommendation/classification-store';
import {
    fetchCloudLibrarySongs,
    isCloudRecommendationServer,
    startRemoteLibraryAnalysis,
} from '/@/renderer/features/recommendation/remote-clap-analyzer';
import { getDesktopBridge } from '/@/renderer/platform/runtime';
import { useCurrentServer, useLocalRecommendationSettings } from '/@/renderer/store';
import { ServerType } from '/@/shared/types/domain-types';

const STATUS_POLL_MS = 2500;
const GENRE_BACKFILL_POLL_MS = 3500;

/**
 * Hydrates `classification-store`, triggers incremental `genre-v2` background backfill
 * for the active library (local or cloud), and — when CLAP is enabled and ready —
 * runs incremental audio analysis while refreshing genre queries live.
 */
export function useAutoAudioAnalysis(): void {
    const server = useCurrentServer();
    const { enabled } = useLocalRecommendationSettings();
    const queryClient = useQueryClient();
    const triggeredRef = useRef<null | string>(null);
    const genreBackfillTriggeredRef = useRef<null | string>(null);
    const serverId = server?.id;
    const serverType = server?.type;
    const analyzable = Boolean(
        serverId && (serverType === ServerType.LOCAL || isCloudRecommendationServer(server)),
    );

    useEffect(() => {
        if (!serverId) return undefined;
        let cancelled = false;
        void refreshLibraryClassifications(serverId).catch(() => {});

        const bridge = getDesktopBridge()?.hostBridge?.recommendation;
        let backfillTimer: number | undefined;

        if (analyzable && server && bridge?.startGenreBackfill) {
            const startGenreScan = async () => {
                if (genreBackfillTriggeredRef.current === serverId) return;
                genreBackfillTriggeredRef.current = serverId;
                try {
                    const tracks =
                        server.type === ServerType.LOCAL
                            ? undefined
                            : (await fetchCloudLibrarySongs(serverId)).map((s) => ({
                                  album: s.album?.trim() || null,
                                  artist: s.artistName?.trim() || null,
                                  durationMs:
                                      typeof s.duration === 'number' && s.duration > 0
                                          ? Math.round(s.duration)
                                          : null,
                                  embeddedGenres: (s.genres ?? [])
                                      .map((g) => g.name?.trim() || g.id?.trim() || '')
                                      .filter(Boolean),
                                  title: s.name,
                                  trackId: s.id,
                              }));
                    if (cancelled) return;
                    const started = await bridge.startGenreBackfill({
                        libraryId: serverId,
                        ...(tracks ? { tracks } : {}),
                    });
                    if (cancelled || !started?.started) return;
                    backfillTimer = window.setInterval(() => {
                        void (async () => {
                            try {
                                const st = await bridge.genreBackfillStatus?.();
                                if (cancelled) return;
                                await refreshLibraryClassifications(serverId);
                                void queryClient.invalidateQueries({
                                    queryKey: ['recommendation', 'genres', serverId],
                                });
                                void queryClient.invalidateQueries({
                                    queryKey: queryKeys.genres.list(serverId),
                                });
                                if (st && !st.running && backfillTimer !== undefined) {
                                    window.clearInterval(backfillTimer);
                                    backfillTimer = undefined;
                                }
                            } catch {
                                // Ignore transient polling failures.
                            }
                        })();
                    }, GENRE_BACKFILL_POLL_MS);
                } catch {
                    genreBackfillTriggeredRef.current = null;
                }
            };
            void startGenreScan();
        }

        if (!enabled || !analyzable || !server || !bridge) {
            return () => {
                cancelled = true;
                if (backfillTimer !== undefined) window.clearInterval(backfillTimer);
            };
        }

        const runAutoStart = async () => {
            try {
                const status = await bridge.modelStatus({ libraryId: serverId });
                if (cancelled || status.model.state !== 'ready') {
                    return;
                }
                if (
                    status.clap.state !== 'running' &&
                    status.clap.state !== 'paused' &&
                    triggeredRef.current !== serverId
                ) {
                    triggeredRef.current = serverId;
                    if (server.type === ServerType.LOCAL) {
                        await bridge.modelControl({ action: 'start', libraryId: serverId });
                    } else {
                        await startRemoteLibraryAnalysis(server, { clearFirst: false });
                    }
                }
            } catch {
                // Ignore transient IPC errors; user can trigger from Settings.
            }
        };

        void runAutoStart();

        const timer = window.setInterval(() => {
            void (async () => {
                try {
                    const status = await bridge.modelStatus({ libraryId: serverId });
                    if (cancelled) return;
                    if (status.clap.state === 'running' || status.clap.state === 'completed') {
                        await refreshLibraryClassifications(serverId);
                        void queryClient.invalidateQueries({
                            queryKey: ['recommendation', 'genres', serverId],
                        });
                        void queryClient.invalidateQueries({
                            queryKey: queryKeys.genres.list(serverId),
                        });
                    }
                } catch {
                    // Ignore transient polling failures.
                }
            })();
        }, STATUS_POLL_MS);

        return () => {
            cancelled = true;
            window.clearInterval(timer);
            if (backfillTimer !== undefined) window.clearInterval(backfillTimer);
        };
    }, [analyzable, enabled, queryClient, server, serverId]);
}
