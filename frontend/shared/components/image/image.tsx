import clsx from 'clsx';
import {
    ForwardedRef,
    forwardRef,
    HTMLAttributes,
    type ImgHTMLAttributes,
    memo,
    ReactNode,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';

import {
    clearLoadedImageCache,
    getBestLoadedFallbackUrl,
    getReusableLoadedUrl,
    isImageCacheKeyFailed,
    isImageCacheKeyLoaded,
    recordFailedImage,
    recordLoadedImage,
} from './image-cache-registry';
import {
    type ImageLoadPriority,
    type ScheduledImageHandle,
    scheduleImageLoad,
} from './image-scheduler';
import styles from './image.module.css';
import { requiresAuthenticatedFetch, useNativeImage } from './use-native-image';

import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';
import { useInViewport } from '/@/shared/hooks/use-in-viewport';
import { ImageRequest } from '/@/shared/types/domain-types';

export interface ImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
    containerClassName?: string;
    enableAnimation?: boolean;
    enableDebounce?: boolean;
    enableViewport?: boolean;
    fetchPriority?: 'auto' | 'high' | 'low';
    hashUrl?: null | string;
    imageContainerProps?: Omit<ImageContainerProps, 'children'>;
    imageRequest?: ImageRequest;
    includeLoader?: boolean;
    includeUnloader?: boolean;
    isExplicit?: boolean;
    isLoading?: boolean;
    placeholderSrc?: string;
    src: string | undefined;
    unloaderIcon?: keyof typeof AppIcon;
}

interface ImageContainerProps extends HTMLAttributes<HTMLDivElement> {
    children: ReactNode;
    hashUrl?: null | string;
    isExplicit?: boolean;
}

interface ImageLoaderProps {
    className?: string;
}

interface ImageUnloaderProps {
    className?: string;
    icon?: keyof typeof AppIcon;
}

export function BaseImage({
    className,
    containerClassName,
    enableAnimation = false,
    enableDebounce = false,
    enableViewport = true,
    fetchPriority = 'auto',
    hashUrl,
    imageContainerProps,
    imageRequest,
    includeLoader = true,
    includeUnloader = true,
    isExplicit = false,
    isLoading = false,
    onError,
    onLoad,
    placeholderSrc,
    src,
    unloaderIcon = 'emptyImage',
    ...props
}: ImageProps) {
    const viewport = useInViewport();
    const { inViewport, ref } = enableViewport ? viewport : { inViewport: true, ref: undefined };
    const { className: containerPropsClassName, ...restContainerProps } = imageContainerProps || {};

    const rawImageRequest = useMemo(
        () => imageRequest ?? (src ? { cacheKey: src, url: src } : undefined),
        [imageRequest, src],
    );

    const resolvedRawRequest = useMemo(() => {
        if (!rawImageRequest) {
            return undefined;
        }
        if (
            isImageCacheKeyLoaded(rawImageRequest.cacheKey) ||
            requiresAuthenticatedFetch(rawImageRequest)
        ) {
            return rawImageRequest;
        }
        const reusable = getReusableLoadedUrl(rawImageRequest.assetKey, rawImageRequest.size);
        if (!reusable) {
            return rawImageRequest;
        }
        return {
            ...rawImageRequest,
            cacheKey: reusable.cacheKey,
            size: reusable.size,
            url: reusable.url,
        };
    }, [rawImageRequest]);

    const isInSessionCache = isImageCacheKeyLoaded(resolvedRawRequest?.cacheKey);
    const [debouncedImageRequest] = useDebouncedValue(resolvedRawRequest, 50, {
        waitForInitial: false,
    });
    const effectiveImageRequest =
        isInSessionCache || !enableDebounce ? resolvedRawRequest : debouncedImageRequest;
    const isFailedInSession = isImageCacheKeyFailed(effectiveImageRequest?.cacheKey);

    const [hasLoadedInInstance, setHasLoadedInInstance] = useState(false);
    const [imgError, setImgError] = useState(false);
    const notifiedFailedKeyRef = useRef<string | undefined>(undefined);

    useEffect(() => {
        setHasLoadedInInstance(false);
        setImgError(false);
    }, [effectiveImageRequest?.cacheKey]);

    useEffect(() => {
        const cacheKey = effectiveImageRequest?.cacheKey;
        if (!isFailedInSession || !src || !cacheKey) {
            return;
        }
        if (notifiedFailedKeyRef.current === cacheKey) {
            return;
        }
        notifiedFailedKeyRef.current = cacheKey;
        (onError as ((event: undefined) => void) | undefined)?.(undefined);
    }, [effectiveImageRequest?.cacheKey, isFailedInSession, onError, src]);

    const shouldWantLoad = Boolean(
        effectiveImageRequest &&
        !isFailedInSession &&
        (!enableViewport || isInSessionCache || inViewport || hasLoadedInInstance),
    );
    const loadPriority: ImageLoadPriority =
        fetchPriority === 'high' ? 'high' : fetchPriority === 'low' ? 'low' : 'normal';
    const requestKey = effectiveImageRequest?.cacheKey ?? effectiveImageRequest?.url;
    const [grantedKey, setGrantedKey] = useState<null | string>(null);
    const scheduleHandleRef = useRef<null | ScheduledImageHandle>(null);

    useEffect(() => {
        if (!shouldWantLoad || !requestKey) {
            scheduleHandleRef.current?.cancel();
            scheduleHandleRef.current = null;
            setGrantedKey(null);
            return;
        }
        if (isInSessionCache || hasLoadedInInstance) {
            scheduleHandleRef.current?.cancel();
            scheduleHandleRef.current = null;
            setGrantedKey(requestKey);
            return;
        }

        let cancelled = false;
        const handle = scheduleImageLoad(loadPriority, () => {
            if (!cancelled) {
                setGrantedKey(requestKey);
            }
        });
        scheduleHandleRef.current = handle;

        return () => {
            cancelled = true;
            handle.cancel();
            if (scheduleHandleRef.current === handle) {
                scheduleHandleRef.current = null;
            }
        };
    }, [hasLoadedInInstance, isInSessionCache, loadPriority, requestKey, shouldWantLoad]);

    const shouldLoadImage = Boolean(
        shouldWantLoad && (isInSessionCache || hasLoadedInInstance || grantedKey === requestKey),
    );

    const effectivePlaceholderSrc =
        placeholderSrc ||
        (!isInSessionCache && effectiveImageRequest?.assetKey
            ? getBestLoadedFallbackUrl(effectiveImageRequest.assetKey, effectiveImageRequest.size)
            : undefined);
    const backgroundPlaceholder = effectivePlaceholderSrc || hashUrl;

    const nativeImage = useNativeImage({
        enabled: shouldLoadImage,
        fetchPriority,
        onFetchError: src
            ? () => {
                  scheduleHandleRef.current?.release();
                  scheduleHandleRef.current = null;
                  (onError as ((event: undefined) => void) | undefined)?.(undefined);
              }
            : undefined,
        request: effectiveImageRequest,
    });

    const handleImageLoad = (event: React.SyntheticEvent<HTMLImageElement>) => {
        scheduleHandleRef.current?.release();
        scheduleHandleRef.current = null;
        if (effectiveImageRequest?.cacheKey) {
            recordLoadedImage({
                assetKey: effectiveImageRequest.assetKey,
                cacheKey: effectiveImageRequest.cacheKey,
                size: effectiveImageRequest.size,
                url: effectiveImageRequest.url,
            });
        }
        setHasLoadedInInstance(true);
        onLoad?.(event);
    };

    useEffect(() => {
        setImgError(false);
    }, [nativeImage.displaySrc]);

    const handleImageError = (event: React.SyntheticEvent<HTMLImageElement>) => {
        scheduleHandleRef.current?.release();
        scheduleHandleRef.current = null;
        notifiedFailedKeyRef.current = effectiveImageRequest?.cacheKey;
        recordFailedImage(effectiveImageRequest?.cacheKey);
        setImgError(true);
        onError?.(event);
    };

    const showUnloader =
        !isLoading && (!src || isFailedInSession || nativeImage.isError || imgError);
    const isImageReady = isInSessionCache || hasLoadedInInstance;
    const showLoadingOverlay =
        !showUnloader && !isImageReady && !backgroundPlaceholder && includeLoader;
    const imgVisibilityClass = isInSessionCache
        ? styles.instant
        : hasLoadedInInstance
          ? styles.loadedFade
          : styles.pending;

    return (
        <ImageContainer
            className={clsx(containerClassName, containerPropsClassName)}
            {...restContainerProps}
            hashUrl={backgroundPlaceholder}
            isExplicit={isExplicit}
            ref={ref}
        >
            {showLoadingOverlay && <ImageLoader overlay />}
            {showUnloader ? (
                includeUnloader ? (
                    <ImageUnloader className={className} icon={unloaderIcon} />
                ) : null
            ) : nativeImage.displaySrc ? (
                <img
                    className={clsx(
                        styles.image,
                        className,
                        enableAnimation && !isInSessionCache
                            ? styles.loadedFade
                            : imgVisibilityClass,
                    )}
                    decoding="async"
                    fetchPriority={fetchPriority}
                    loading={
                        fetchPriority === 'high' || isInSessionCache || !enableViewport
                            ? 'eager'
                            : 'lazy'
                    }
                    onError={handleImageError}
                    onLoad={handleImageLoad}
                    src={nativeImage.displaySrc}
                    {...props}
                />
            ) : null}
        </ImageContainer>
    );
}

export function clearLoadedImageCacheKeys(): void {
    clearLoadedImageCache();
}

export const Image = memo(BaseImage);

const ImageContainer = forwardRef(
    (
        { children, className, hashUrl, isExplicit, ...props }: ImageContainerProps,
        ref: ForwardedRef<HTMLDivElement>,
    ) => {
        return (
            <div
                className={clsx(styles.imageContainer, className, {
                    [styles.censored]: isExplicit,
                })}
                ref={ref}
                {...props}
            >
                {hashUrl && (
                    <div
                        aria-hidden
                        className={styles.hash}
                        style={{ backgroundImage: `url(${hashUrl})` }}
                    />
                )}
                {children}
            </div>
        );
    },
);

interface ImageLoaderProps {
    className?: string;
    overlay?: boolean;
}

export function ImageLoader({ className, overlay = false }: ImageLoaderProps) {
    return (
        <Skeleton
            className={clsx(styles.skeleton, styles.loader, className)}
            containerClassName={overlay ? styles.loaderOverlay : styles.skeletonContainer}
        />
    );
}

export function ImageUnloader({ className, icon = 'emptyImage' }: ImageUnloaderProps) {
    return (
        <div className={clsx(styles.unloader, className)} data-testid="image-placeholder">
            <Icon color="default" icon={icon} size="45%" />
        </div>
    );
}
