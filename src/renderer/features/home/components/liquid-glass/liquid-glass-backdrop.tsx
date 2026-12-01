import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import {
    type AmbientBackdropRenderer,
    createAmbientBackdropRenderer,
    getMonochromeNoiseDataUrl,
} from './ambient-backdrop-canvas';
import styles from './liquid-glass.module.css';
import { preblurArtwork, type PreblurColorScheme } from './preblur-artwork';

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

interface ArtworkLayerState {
    preblurred: boolean;
    sourceUrl: string;
    url: string;
}

const getDocumentColorScheme = (): PreblurColorScheme =>
    typeof document !== 'undefined' &&
    document.documentElement.dataset.mantineColorScheme === 'light'
        ? 'light'
        : 'dark';

const loadImageElement = (src: string): Promise<HTMLImageElement | null> =>
    new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
    });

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
    const isPaused = !isDocumentVisible || (!embedded && visualizerExpanded);
    const isFullscreenBackdrop = !embedded && expanded;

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

    const [colorScheme, setColorScheme] = useState<PreblurColorScheme>(getDocumentColorScheme);

    useEffect(() => {
        if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
            return;
        }

        const root = document.documentElement;
        const syncScheme = () => setColorScheme(getDocumentColorScheme());
        syncScheme();

        const observer = new MutationObserver(syncScheme);
        observer.observe(root, {
            attributeFilter: ['data-mantine-color-scheme'],
            attributes: true,
        });

        return () => observer.disconnect();
    }, []);

    const [baseLayer, setBaseLayer] = useState<ArtworkLayerState | undefined>(() =>
        imageUrl ? { preblurred: false, sourceUrl: imageUrl, url: imageUrl } : undefined,
    );
    const [incomingLayer, setIncomingLayer] = useState<ArtworkLayerState | undefined>(undefined);
    const [incomingVisible, setIncomingVisible] = useState(false);
    const baseSourceRef = useRef<string | undefined>(imageUrl);

    useEffect(() => {
        if (!imageUrl) {
            return;
        }

        let cancelled = false;
        let commitTimer: ReturnType<typeof setTimeout> | undefined;
        let rafId: number | undefined;

        const isSameSource = imageUrl === baseSourceRef.current;

        if (!baseSourceRef.current || isSameSource) {
            if (!baseSourceRef.current) {
                baseSourceRef.current = imageUrl;
                setBaseLayer({ preblurred: false, sourceUrl: imageUrl, url: imageUrl });
            }

            void preblurArtwork(imageUrl, colorScheme).then((preblurredUrl) => {
                if (cancelled || !preblurredUrl || baseSourceRef.current !== imageUrl) {
                    return;
                }
                setBaseLayer({
                    preblurred: true,
                    sourceUrl: imageUrl,
                    url: preblurredUrl,
                });
            });

            return () => {
                cancelled = true;
            };
        }

        void (async () => {
            const preblurredUrl = await preblurArtwork(imageUrl, colorScheme);
            if (cancelled) return;

            const nextLayer: ArtworkLayerState = preblurredUrl
                ? { preblurred: true, sourceUrl: imageUrl, url: preblurredUrl }
                : { preblurred: false, sourceUrl: imageUrl, url: imageUrl };

            if (!preblurredUrl) {
                const loaded = await loadImageElement(imageUrl);
                if (cancelled || !loaded) return;
            }

            setIncomingLayer(nextLayer);
            setIncomingVisible(false);
            rafId = requestAnimationFrame(() => {
                if (cancelled) return;
                setIncomingVisible(true);
                commitTimer = setTimeout(() => {
                    if (cancelled) return;
                    baseSourceRef.current = imageUrl;
                    setBaseLayer(nextLayer);
                    setIncomingLayer(undefined);
                    setIncomingVisible(false);
                }, CROSSFADE_MS);
            });
        })();

        return () => {
            cancelled = true;
            if (rafId !== undefined) cancelAnimationFrame(rafId);
            if (commitTimer !== undefined) clearTimeout(commitTimer);
        };
    }, [colorScheme, imageUrl]);

    const { background: dominantColor } = useFastAverageColor({
        algorithm: 'dominant',
        default: '#38bdf8',
        src: imageUrl || null,
        srcLoaded: Boolean(imageUrl),
    });

    const accent = dominantColor || '#38bdf8';
    const layerRef = useRef<HTMLDivElement>(null);
    const specularRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const rendererRef = useRef<AmbientBackdropRenderer | null>(null);
    const [canvasSupported, setCanvasSupported] = useState(false);
    const [baseImageEl, setBaseImageEl] = useState<HTMLImageElement | null>(null);
    const [incomingImageEl, setIncomingImageEl] = useState<HTMLImageElement | null>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const renderer = createAmbientBackdropRenderer(canvas);
        if (!renderer.isSupported) {
            return;
        }

        rendererRef.current = renderer;
        setCanvasSupported(true);

        return () => {
            renderer.dispose();
            if (rendererRef.current === renderer) {
                rendererRef.current = null;
            }
        };
    }, []);

    useEffect(() => {
        if (!baseLayer?.url) {
            setBaseImageEl(null);
            return;
        }
        let cancelled = false;
        void loadImageElement(baseLayer.url).then((img) => {
            if (!cancelled) setBaseImageEl(img);
        });
        return () => {
            cancelled = true;
        };
    }, [baseLayer?.url]);

    useEffect(() => {
        if (!incomingLayer?.url) {
            setIncomingImageEl(null);
            return;
        }
        let cancelled = false;
        void loadImageElement(incomingLayer.url).then((img) => {
            if (!cancelled) setIncomingImageEl(img);
        });
        return () => {
            cancelled = true;
        };
    }, [incomingLayer?.url]);

    useEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;

        renderer.setState({
            accent,
            baseImage: baseImageEl,
            colorScheme,
            crossfadeProgress: incomingVisible ? 1 : 0,
            embedded: embedded || expanded,
            incomingImage: incomingImageEl,
            paused: isPaused,
        });

        if (!incomingImageEl || !incomingVisible) {
            return;
        }

        const start = performance.now();
        let rafId: number | undefined;
        let cancelled = false;

        const step = (now: number) => {
            if (cancelled) return;
            const progress = Math.min(1, (now - start) / CROSSFADE_MS);
            renderer.setState({ crossfadeProgress: progress });
            if (progress < 1) {
                rafId = requestAnimationFrame(step);
            }
        };

        renderer.setState({ crossfadeProgress: 0 });
        rafId = requestAnimationFrame(step);

        return () => {
            cancelled = true;
            if (rafId !== undefined) cancelAnimationFrame(rafId);
        };
    }, [
        accent,
        baseImageEl,
        colorScheme,
        embedded,
        expanded,
        incomingImageEl,
        incomingVisible,
        isPaused,
    ]);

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
        let nextX = 0;
        let nextY = 0;

        const handlePointerMove = (event: PointerEvent) => {
            nextX = event.clientX;
            nextY = event.clientY;

            if (rafId !== undefined) return;
            rafId = requestAnimationFrame(() => {
                rafId = undefined;
                const node = specularRef.current;
                if (!node) return;
                node.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
            });
        };

        window.addEventListener('pointermove', handlePointerMove, { passive: true });
        return () => {
            window.removeEventListener('pointermove', handlePointerMove);
            if (rafId !== undefined) cancelAnimationFrame(rafId);
        };
    }, [embedded, isPaused]);

    const noiseDataUrl = getMonochromeNoiseDataUrl();

    return (
        <div
            aria-hidden="true"
            className={clsx(styles.backdropLayer, embedded && styles.backdropLayerEmbedded)}
            data-fullscreen={isFullscreenBackdrop ? 'true' : undefined}
            data-paused={isPaused ? 'true' : undefined}
            ref={layerRef}
        >
            <canvas
                className={styles.backdropCanvas}
                ref={canvasRef}
                style={canvasSupported ? undefined : { display: 'none' }}
            />
            {!canvasSupported && (
                <>
                    <div className={styles.backdropArtworkStage}>
                        {baseLayer && (
                            <div
                                className={styles.backdropArtwork}
                                data-preblurred={baseLayer.preblurred ? 'true' : undefined}
                                style={{ backgroundImage: `url(${baseLayer.url})` }}
                            />
                        )}
                        {incomingLayer && (
                            <div
                                className={clsx(
                                    styles.backdropArtwork,
                                    styles.backdropArtworkIncoming,
                                    incomingVisible && styles.backdropArtworkIncomingVisible,
                                )}
                                data-preblurred={incomingLayer.preblurred ? 'true' : undefined}
                                style={{ backgroundImage: `url(${incomingLayer.url})` }}
                            />
                        )}
                    </div>
                    <div
                        className={clsx(styles.backdropOrb, styles.backdropOrbPrimary)}
                        style={{ '--lg-orb-color': accent } as React.CSSProperties}
                    />
                    <div
                        className={clsx(styles.backdropOrb, styles.backdropOrbSecondary)}
                        style={
                            {
                                '--lg-orb-color': `color-mix(in srgb, ${accent} 78%, #ffffff)`,
                            } as React.CSSProperties
                        }
                    />
                    <div
                        className={clsx(styles.backdropOrb, styles.backdropOrbTertiary)}
                        style={
                            {
                                '--lg-orb-color': `color-mix(in srgb, ${accent} 72%, #121212)`,
                            } as React.CSSProperties
                        }
                    />
                    <div className={styles.backdropVignette} />
                </>
            )}
            {!embedded && <div className={styles.backdropSpecular} ref={specularRef} />}
            <div
                className={styles.backdropNoise}
                data-testid="liquid-glass-noise"
                style={noiseDataUrl ? { backgroundImage: `url(${noiseDataUrl})` } : undefined}
            />
        </div>
    );
};
