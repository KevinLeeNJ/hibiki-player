import { FastAverageColor, FastAverageColorIgnoredColor } from 'fast-average-color';
import { useEffect, useRef, useState } from 'react';

interface CachedAverageColor {
    background: string;
    isDark: boolean;
    isLight: boolean;
}

const MAX_AVERAGE_COLOR_CACHE_SIZE = 200;
const DOMINANT_SAMPLE_STEP = 4;
const averageColorCache = new Map<string, CachedAverageColor>();
const inFlightColorRequests = new Map<string, Promise<CachedAverageColor>>();
let sharedFac: FastAverageColor | null = null;

const getSharedFac = (): FastAverageColor => {
    if (!sharedFac) {
        sharedFac = new FastAverageColor();
    }
    return sharedFac;
};

const getAverageColorCacheKey = (
    algorithm: 'dominant' | 'simple' | 'sqrt' | undefined,
    src: string,
): string => `${algorithm || 'dominant'}:${src}`;

const getCachedAverageColor = (key: string): CachedAverageColor | undefined => {
    const cached = averageColorCache.get(key);
    if (!cached) return undefined;
    averageColorCache.delete(key);
    averageColorCache.set(key, cached);
    return cached;
};

const setCachedAverageColor = (key: string, value: CachedAverageColor): void => {
    if (averageColorCache.has(key)) {
        averageColorCache.delete(key);
    } else if (averageColorCache.size >= MAX_AVERAGE_COLOR_CACHE_SIZE) {
        const oldestKey = averageColorCache.keys().next().value;
        if (oldestKey !== undefined) {
            averageColorCache.delete(oldestKey);
        }
    }
    averageColorCache.set(key, value);
};

export const clearFastAverageColorCache = (): void => {
    averageColorCache.clear();
    inFlightColorRequests.clear();
    if (sharedFac) {
        sharedFac.destroy();
        sharedFac = null;
    }
};

const ignoredColors: FastAverageColorIgnoredColor = [
    [255, 255, 255, 255, 90], // White
    [255, 255, 255, 255, 50], // Light gray
    [255, 255, 255, 255, 30], // Very light gray
    [255, 255, 255, 255, 10], // Very very light gray
    [0, 0, 0, 255, 30], // Black
    [0, 0, 0, 0, 40], // Transparent
];

const fetchAverageColor = (
    src: string,
    algorithm: 'dominant' | 'simple' | 'sqrt' | undefined,
): Promise<CachedAverageColor> => {
    const resolvedAlgorithm = algorithm || 'dominant';
    const key = getAverageColorCacheKey(resolvedAlgorithm, src);
    const cached = getCachedAverageColor(key);
    if (cached) {
        return Promise.resolve(cached);
    }

    const inFlight = inFlightColorRequests.get(key);
    if (inFlight) {
        return inFlight;
    }

    const request = getSharedFac()
        .getColorAsync(src, {
            algorithm: resolvedAlgorithm,
            ignoredColor: ignoredColors,
            mode: 'speed',
            step: DOMINANT_SAMPLE_STEP,
        })
        .then((color) => {
            const resolved: CachedAverageColor = {
                background: color.rgb,
                isDark: color.isDark,
                isLight: color.isLight,
            };
            setCachedAverageColor(key, resolved);
            inFlightColorRequests.delete(key);
            return resolved;
        })
        .catch((error) => {
            inFlightColorRequests.delete(key);
            throw error;
        });

    inFlightColorRequests.set(key, request);
    return request;
};

export const getFastAverageColor = async (args: {
    algorithm?: 'dominant' | 'simple' | 'sqrt';
    src: string;
}) => {
    const result = await fetchAverageColor(args.src, args.algorithm);
    return result.background;
};

export const useFastAverageColor = (args: {
    algorithm?: 'dominant' | 'simple' | 'sqrt';
    default?: string;
    id?: string;
    src?: null | string;
    srcLoaded?: boolean;
}) => {
    const { algorithm, default: defaultColor, id, src, srcLoaded } = args;
    const idRef = useRef<string | undefined>(id);
    const processingSrcRef = useRef<null | string | undefined>(null);

    const [isLoading, setIsLoading] = useState(false);
    const cacheKey = src ? getAverageColorCacheKey(algorithm, src) : null;
    const cachedInitial = cacheKey && srcLoaded ? getCachedAverageColor(cacheKey) : undefined;

    const [background, setBackground] = useState<{
        background: string | undefined;
        isDark: boolean;
        isLight: boolean;
    }>(
        () =>
            cachedInitial ?? {
                background: defaultColor,
                isDark: true,
                isLight: false,
            },
    );

    useEffect(() => {
        let isMounted = true;

        if (!src || !srcLoaded) {
            setIsLoading(false);
            processingSrcRef.current = null;
        }

        if (src && srcLoaded) {
            const key = getAverageColorCacheKey(algorithm, src);
            const cached = getCachedAverageColor(key);
            if (cached) {
                idRef.current = id;
                setBackground(cached);
                setIsLoading(false);
                processingSrcRef.current = null;
                return undefined;
            }

            processingSrcRef.current = src;
            setIsLoading(true);

            fetchAverageColor(src, algorithm)
                .then((resolved) => {
                    if (isMounted && processingSrcRef.current === src) {
                        idRef.current = id;
                        setBackground(resolved);
                        setIsLoading(false);
                        processingSrcRef.current = null;
                    }
                })
                .catch((e) => {
                    if (isMounted && processingSrcRef.current === src) {
                        console.error('Error fetching average color', e);
                        idRef.current = id;
                        setBackground({
                            background: 'rgba(0, 0, 0, 0)',
                            isDark: true,
                            isLight: false,
                        });
                        setIsLoading(false);
                        processingSrcRef.current = null;
                    }
                });
        } else if (srcLoaded) {
            if (isMounted) {
                idRef.current = id;
                setBackground({
                    background: 'var(--theme-colors-foreground-muted)',
                    isDark: true,
                    isLight: false,
                });
                setIsLoading(false);
                processingSrcRef.current = null;
            }
        }

        return () => {
            isMounted = false;
            processingSrcRef.current = null;
        };
    }, [algorithm, srcLoaded, src, id]);

    return {
        background: background.background,
        colorId: idRef.current,
        isDark: background.isDark,
        isLight: background.isLight,
        isLoading,
    };
};

export const useWaitForColorCalculation = (args: {
    hasImage: boolean;
    isLoading: boolean;
    routeId: string;
    showBlurredImage: boolean;
    timeoutMs?: number;
}) => {
    const { hasImage, isLoading, routeId, showBlurredImage, timeoutMs = 1000 } = args;
    const [timeoutReached, setTimeoutReached] = useState(false);

    const shouldWaitForColor = hasImage && !showBlurredImage;

    useEffect(() => {
        setTimeoutReached(false);

        if (!shouldWaitForColor) {
            return;
        }

        const timeoutId = setTimeout(() => {
            setTimeoutReached(true);
        }, timeoutMs);

        return () => {
            clearTimeout(timeoutId);
        };
    }, [shouldWaitForColor, routeId, timeoutMs]);

    const isReady = !shouldWaitForColor || !isLoading || timeoutReached;

    return { isReady };
};
