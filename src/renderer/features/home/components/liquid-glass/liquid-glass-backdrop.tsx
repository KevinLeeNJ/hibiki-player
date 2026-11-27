import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import styles from './liquid-glass.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { useFastAverageColor } from '/@/renderer/hooks';
import { useDocumentVisible } from '/@/renderer/hooks/use-document-visible';
import { useFullScreenPlayerStore, usePlayerSong } from '/@/renderer/store';
import { useAmbientBackdropStore } from '/@/renderer/store/ambient-backdrop.store';
import { LibraryItem } from '/@/shared/types/domain-types';

interface LiquidGlassBackdropProps {
    embedded?: boolean;
    fallbackImageId?: null | string;
}

const CROSSFADE_MS = 950;

export const LiquidGlassBackdrop = ({
    embedded = false,
    fallbackImageId,
}: LiquidGlassBackdropProps) => {
    const currentSong = usePlayerSong();
    const storeFallbackImageId = useAmbientBackdropStore((state) => state.fallbackImageId);
    const isDocumentVisible = useDocumentVisible();
    const { expanded, visualizerExpanded } = useFullScreenPlayerStore(
        useShallow((state) => ({
            expanded: state.expanded,
            visualizerExpanded: state.visualizerExpanded,
        })),
    );
    const isPaused = !isDocumentVisible || (!embedded && (expanded || visualizerExpanded));

    useEffect(() => {
        if (embedded) return;

        document.documentElement.dataset.liquidGlass = 'true';
        document.documentElement.dataset.liquidGlassHome = 'true';
        return () => {
            delete document.documentElement.dataset.liquidGlass;
            delete document.documentElement.dataset.liquidGlassHome;
        };
    }, [embedded]);

    const resolvedFallbackId = fallbackImageId ?? storeFallbackImageId;
    const activeImageId = currentSong?.imageId || resolvedFallbackId || undefined;
    const activeItemType = currentSong?.imageId ? LibraryItem.SONG : LibraryItem.ALBUM;

    const imageUrl = useItemImageUrl({
        id: activeImageId,
        itemType: activeItemType,
        type: 'itemCard',
    });

    const [baseUrl, setBaseUrl] = useState<string | undefined>(imageUrl);
    const [incomingUrl, setIncomingUrl] = useState<string | undefined>(undefined);
    const [incomingVisible, setIncomingVisible] = useState(false);
    const baseUrlRef = useRef<string | undefined>(imageUrl);

    useEffect(() => {
        if (!imageUrl || imageUrl === baseUrlRef.current) {
            return;
        }

        if (!baseUrlRef.current) {
            baseUrlRef.current = imageUrl;
            setBaseUrl(imageUrl);
            return;
        }

        let cancelled = false;
        let commitTimer: ReturnType<typeof setTimeout> | undefined;
        let rafId: number | undefined;

        const preload = new Image();
        preload.onload = () => {
            if (cancelled) return;
            setIncomingUrl(imageUrl);
            setIncomingVisible(false);
            rafId = requestAnimationFrame(() => {
                if (cancelled) return;
                setIncomingVisible(true);
                commitTimer = setTimeout(() => {
                    if (cancelled) return;
                    baseUrlRef.current = imageUrl;
                    setBaseUrl(imageUrl);
                    setIncomingUrl(undefined);
                    setIncomingVisible(false);
                }, CROSSFADE_MS);
            });
        };
        preload.src = imageUrl;

        return () => {
            cancelled = true;
            if (rafId !== undefined) cancelAnimationFrame(rafId);
            if (commitTimer !== undefined) clearTimeout(commitTimer);
        };
    }, [imageUrl]);

    const { background: dominantColor } = useFastAverageColor({
        algorithm: 'dominant',
        default: '#38bdf8',
        src: imageUrl || null,
        srcLoaded: Boolean(imageUrl),
    });

    const accent = dominantColor || '#38bdf8';
    const layerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (embedded) return;

        document.documentElement.style.setProperty('--lg-ambient-accent', accent);
        return () => {
            document.documentElement.style.removeProperty('--lg-ambient-accent');
        };
    }, [accent, embedded]);

    useEffect(() => {
        if (embedded || isPaused) return;

        let rafId: number | undefined;
        let nextX = 50;
        let nextY = 35;

        const handlePointerMove = (event: PointerEvent) => {
            const width = window.innerWidth || 1;
            const height = window.innerHeight || 1;
            nextX = (event.clientX / width) * 100;
            nextY = (event.clientY / height) * 100;

            if (rafId !== undefined) return;
            rafId = requestAnimationFrame(() => {
                rafId = undefined;
                const node = layerRef.current;
                if (!node) return;
                node.style.setProperty('--lg-pointer-x', `${nextX.toFixed(1)}%`);
                node.style.setProperty('--lg-pointer-y', `${nextY.toFixed(1)}%`);
            });
        };

        window.addEventListener('pointermove', handlePointerMove, { passive: true });
        return () => {
            window.removeEventListener('pointermove', handlePointerMove);
            if (rafId !== undefined) cancelAnimationFrame(rafId);
        };
    }, [embedded, isPaused]);

    return (
        <div
            aria-hidden="true"
            className={clsx(styles.backdropLayer, embedded && styles.backdropLayerEmbedded)}
            data-paused={isPaused ? 'true' : undefined}
            ref={layerRef}
        >
            <div className={styles.backdropArtworkStage}>
                {baseUrl && (
                    <div
                        className={styles.backdropArtwork}
                        style={{ backgroundImage: `url(${baseUrl})` }}
                    />
                )}
                {incomingUrl && (
                    <div
                        className={clsx(
                            styles.backdropArtwork,
                            styles.backdropArtworkIncoming,
                            incomingVisible && styles.backdropArtworkIncomingVisible,
                        )}
                        style={{ backgroundImage: `url(${incomingUrl})` }}
                    />
                )}
            </div>
            <div
                className={clsx(styles.backdropOrb, styles.backdropOrbPrimary)}
                style={{ backgroundColor: accent }}
            />
            <div
                className={clsx(styles.backdropOrb, styles.backdropOrbSecondary)}
                style={{
                    backgroundColor: `color-mix(in srgb, ${accent} 78%, #ffffff)`,
                }}
            />
            <div
                className={clsx(styles.backdropOrb, styles.backdropOrbTertiary)}
                style={{
                    backgroundColor: `color-mix(in srgb, ${accent} 72%, #121212)`,
                }}
            />
            <div className={styles.backdropVignette} />
            {!embedded && <div className={styles.backdropSpecular} />}
            <div className={styles.backdropNoise} data-testid="liquid-glass-noise" />
        </div>
    );
};
