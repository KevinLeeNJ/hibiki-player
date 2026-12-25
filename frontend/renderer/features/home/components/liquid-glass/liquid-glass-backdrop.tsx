import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';

import {
    type AmbientBackdropRenderer,
    createAmbientBackdropRenderer,
} from './ambient-backdrop-canvas';
import styles from './liquid-glass.module.css';
import { preblurArtwork, type PreblurColorScheme } from './preblur-artwork';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { useFastAverageColor } from '/@/renderer/hooks';
import { useRenderPowerState } from '/@/renderer/hooks/use-render-power-state';
import { useFullScreenPlayerStore, usePlayerSong, usePlayerStatus } from '/@/renderer/store';
import {
    isDefaultPlaceholderImageUrl,
    useAmbientBackdropStore,
} from '/@/renderer/store/ambient-backdrop.store';
import { deriveAdaptiveAccents } from '/@/renderer/themes/adaptive-accent';
import { LibraryItem } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';
import { BoundedCache } from '/@/shared/utils/bounded-cache';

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

const loadedImageCache = new BoundedCache<HTMLImageElement>(12);
const inFlightImageLoads = new Map<string, Promise<HTMLImageElement | null>>();

export const clearBackdropLoadedImageCache = (): void => {
    loadedImageCache.clear();
};

const loadImageElement = (src: string): Promise<HTMLImageElement | null> => {
    const cached = loadedImageCache.get(src);
    if (cached) return Promise.resolve(cached);

    const inFlight = inFlightImageLoads.get(src);
    if (inFlight) return inFlight;

    const promise = new Promise<HTMLImageElement | null>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            inFlightImageLoads.delete(src);
            loadedImageCache.set(src, img);
            resolve(img);
        };
        img.onerror = () => {
            inFlightImageLoads.delete(src);
            resolve(null);
        };
        img.src = src;
    });

    inFlightImageLoads.set(src, promise);
    return promise;
};

const useLoadedImage = (url: string | undefined, enabled: boolean): HTMLImageElement | null => {
    const [imageEl, setImageEl] = useState<HTMLImageElement | null>(() =>
        enabled && url ? (loadedImageCache.get(url) ?? null) : null,
    );

    useEffect(() => {
        if (!enabled || !url) {
            setImageEl(null);
            return;
        }
        const cached = loadedImageCache.get(url);
        if (cached) {
            setImageEl(cached);
            return;
        }
        let cancelled = false;
        void loadImageElement(url).then((img) => {
            if (!cancelled) setImageEl(img);
        });
        return () => {
            cancelled = true;
        };
    }, [enabled, url]);

    return imageEl;
};

export const LiquidGlassBackdrop = ({
    embedded = false,
    fallbackImageId,
}: LiquidGlassBackdropProps) => {
    const currentSong = usePlayerSong();
    const playerStatus = usePlayerStatus();
    const storeFallbackImageId = useAmbientBackdropStore((state) => state.fallbackImageId);
    const detailOverride = useAmbientBackdropStore((state) => state.detailOverride);
    const powerState = useRenderPowerState();
    const { expanded } = { expanded: useFullScreenPlayerStore((state) => state.expanded) };
    const isWindowActive = powerState === 'active';
    const isPaused = !isWindowActive || playerStatus !== PlayerStatus.PLAYING;
    const isFullscreenBackdrop = !embedded && expanded;
    const [colorScheme, setColorScheme] = useState<PreblurColorScheme>(getDocumentColorScheme);
    const effectiveScheme: PreblurColorScheme = embedded ? 'dark' : colorScheme;

    useEffect(() => {
        if (embedded) return;

        document.documentElement.dataset.liquidGlass = 'true';
        document.documentElement.dataset.liquidGlassHome = 'true';
        return () => {
            delete document.documentElement.dataset.liquidGlass;
            delete document.documentElement.dataset.liquidGlassHome;
        };
    }, [embedded]);

    useEffect(() => {
        if (embedded) return;

        if (isFullscreenBackdrop) {
            document.documentElement.dataset.liquidGlassFullscreen = 'true';
        } else {
            delete document.documentElement.dataset.liquidGlassFullscreen;
        }
        return () => {
            delete document.documentElement.dataset.liquidGlassFullscreen;
        };
    }, [embedded, isFullscreenBackdrop]);

    const resolvedFallbackId = fallbackImageId ?? storeFallbackImageId;
    const activeImageId = currentSong?.imageId || resolvedFallbackId || undefined;
    const activeItemType = currentSong?.imageId ? LibraryItem.SONG : LibraryItem.ALBUM;

    const defaultImageUrl = useItemImageUrl({
        id: activeImageId,
        imageUrl: currentSong?.imageId ? undefined : currentSong?.imageUrl || undefined,
        itemType: activeItemType,
        serverId: currentSong?.imageId ? currentSong._serverId : undefined,
        type: 'itemCard',
    });

    const activeOverride = !isFullscreenBackdrop && !embedded ? detailOverride : null;
    const rawOverrideUrl = useItemImageUrl({
        id: activeOverride?.imageId,
        imageUrl: activeOverride?.imageUrl,
        itemType: activeOverride?.itemType ?? LibraryItem.ALBUM,
        serverId: activeOverride?.serverId,
        type: 'itemCard',
    });
    const overrideImageUrl =
        activeOverride && !isDefaultPlaceholderImageUrl(rawOverrideUrl)
            ? rawOverrideUrl
            : undefined;
    const [failedOverrideUrl, setFailedOverrideUrl] = useState<null | string>(null);
    const usableOverrideUrl =
        overrideImageUrl && overrideImageUrl !== failedOverrideUrl ? overrideImageUrl : undefined;
    const imageUrl = usableOverrideUrl || defaultImageUrl;

    useEffect(() => {
        if (!overrideImageUrl) {
            setFailedOverrideUrl(null);
            return;
        }
        let cancelled = false;
        void loadImageElement(overrideImageUrl).then((img) => {
            if (!cancelled && !img) {
                setFailedOverrideUrl(overrideImageUrl);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [overrideImageUrl]);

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

            void preblurArtwork(imageUrl, effectiveScheme).then((preblurredUrl) => {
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
            const preblurredUrl = await preblurArtwork(imageUrl, effectiveScheme);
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
    }, [effectiveScheme, imageUrl]);

    const { background: dominantColor, secondaryHex } = useFastAverageColor({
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
    const transitionRef = useRef<{
        image: HTMLImageElement | null;
        startMs: number | undefined;
    }>({ image: null, startMs: undefined });
    const [canvasSupported, setCanvasSupported] = useState(false);
    const baseImageEl = useLoadedImage(baseLayer?.url, canvasSupported);
    const incomingImageEl = useLoadedImage(incomingLayer?.url, canvasSupported);
    const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
        typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
            : false,
    );

    useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
        const onChange = (event: MediaQueryListEvent) => setPrefersReducedMotion(event.matches);
        setPrefersReducedMotion(mql.matches);
        mql.addEventListener('change', onChange);
        return () => mql.removeEventListener('change', onChange);
    }, []);

    const animateFlow = !prefersReducedMotion;

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const renderer = createAmbientBackdropRenderer(canvas);
        if (!renderer.isSupported) return;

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
        const renderer = rendererRef.current;
        if (!canvasSupported || !renderer) return;

        const hasActiveTransition = Boolean(incomingVisible && incomingImageEl);
        let crossfadeStartMs: number | undefined;
        let crossfadeProgress = 0;

        if (hasActiveTransition && incomingImageEl) {
            if (isWindowActive) {
                if (transitionRef.current.image !== incomingImageEl) {
                    transitionRef.current = {
                        image: incomingImageEl,
                        startMs:
                            typeof performance !== 'undefined' ? performance.now() : Date.now(),
                    };
                }
                crossfadeStartMs = transitionRef.current.startMs;
                crossfadeProgress = 0.01;
            } else {
                transitionRef.current = { image: incomingImageEl, startMs: undefined };
                crossfadeProgress = 1;
            }
        } else {
            transitionRef.current = { image: null, startMs: undefined };
        }

        renderer.setState({
            accent,
            animateFlow,
            baseImage: baseImageEl,
            basePreblurred: Boolean(baseLayer?.preblurred),
            colorScheme: effectiveScheme,
            crossfadeDurationMs: CROSSFADE_MS,
            crossfadeProgress,
            crossfadeStartMs,
            embedded,
            fullscreen: isFullscreenBackdrop,
            incomingImage: incomingImageEl,
            incomingPreblurred: Boolean(incomingLayer?.preblurred),
            paused: isPaused,
        });
    }, [
        accent,
        animateFlow,
        baseImageEl,
        baseLayer?.preblurred,
        canvasSupported,
        effectiveScheme,
        embedded,
        incomingImageEl,
        incomingLayer?.preblurred,
        incomingVisible,
        isFullscreenBackdrop,
        isPaused,
        isWindowActive,
    ]);

    useEffect(() => {
        if (embedded) return;

        const adaptiveAccents = deriveAdaptiveAccents(accent, secondaryHex);
        const rootStyle = document.documentElement.style;
        rootStyle.setProperty('--lg-ambient-accent', accent);
        rootStyle.setProperty('--lg-theme-accent-dark', adaptiveAccents.dark);
        rootStyle.setProperty('--lg-theme-accent-light', adaptiveAccents.light);
        return () => {
            rootStyle.removeProperty('--lg-ambient-accent');
            rootStyle.removeProperty('--lg-theme-accent-dark');
            rootStyle.removeProperty('--lg-theme-accent-light');
        };
    }, [accent, embedded, secondaryHex]);

    useEffect(() => {
        if (embedded || !isWindowActive) return;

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
    }, [embedded, isWindowActive]);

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
                </>
            )}
            <div className={styles.backdropVignette} />
            {!embedded && <div className={styles.backdropSpecular} ref={specularRef} />}
        </div>
    );
};
