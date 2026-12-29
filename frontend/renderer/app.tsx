/* eslint-disable perfectionist/sort-imports */
import { getDesktopBridge, isDesktop } from '/@/renderer/platform/runtime';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { MotionConfig } from 'motion/react';
import '@mantine/core/styles.layer.css';
import '@mantine/notifications/styles.layer.css';
import '/styles/overlayscrollbars.css';
import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from 'react';

import i18n from '/@/i18n/i18n';
import { WebAudioContext } from '/@/renderer/features/player/context/webaudio-context';
import { useCheckForUpdates } from '/@/renderer/hooks/use-check-for-updates';
import { useFullscreenAutoOpen } from '/@/renderer/hooks/use-fullscreen-auto-open';
import { useFullscreenToggle } from '/@/renderer/hooks/use-fullscreen-toggle';
import { useNativeMenuSync } from '/@/renderer/hooks/use-native-menu-sync';
import { useSyncSettingsToMain } from '/@/renderer/hooks/use-sync-settings-to-main';
import { AppRouter } from '/@/renderer/router/app-router';
import {
    useCssSettings,
    useHotkeySettings,
    useLanguage,
    useSettingsStore,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { initCustomThemes } from '/@/renderer/store/custom-themes.store';
import { mantineCssVariablesResolver } from '/@/renderer/themes/mantine-theme';
import { useAppTheme } from '/@/renderer/themes/use-app-theme';
import { sanitizeCss } from '/@/renderer/utils/sanitize';
import { appTheme } from '/@/shared/themes/app-theme';
import { WebAudio } from '/@/shared/types/types';
import '/@/shared/styles/tokens.css';
import '/@/shared/styles/fonts.css';
import '/@/shared/styles/global.css';
import { PlayerProvider } from '/@/renderer/features/player/context/player-context';
import { AudioPlayers } from '/@/renderer/features/player/components/audio-players';
import { clearOrbTextureCache } from '/@/renderer/features/home/components/liquid-glass/ambient-backdrop-canvas';
import {
    clearBackdropLoadedImageCache,
    LiquidGlassBackdrop,
} from '/@/renderer/features/home/components/liquid-glass/liquid-glass-backdrop';
import { clearPreblurArtworkCache } from '/@/renderer/features/home/components/liquid-glass/preblur-artwork';
import { usePrefetchPlayerAssets } from '/@/renderer/features/player/hooks/use-prefetch-playback-assets';
import { clearRemoteCloudSongsCache } from '/@/renderer/features/recommendation/remote-clap-analyzer';
import { useAutoAudioAnalysis } from '/@/renderer/features/recommendation/use-auto-analysis';
import { clearLoadedImageCacheKeys } from '/@/shared/components/image/image';
import { clearCachedImageBlobs } from '/@/shared/components/image/use-native-image';
import packageJson from '../../package.json';

const ReleaseNotesModal = lazy(() =>
    import('/@/renderer/release-notes-modal').then((module) => ({
        default: module.ReleaseNotesModal,
    })),
);

const UpdateAvailableDialog = lazy(() =>
    import('./update-available-dialog').then((module) => ({
        default: module.UpdateAvailableDialog,
    })),
);

const ipc = isDesktop() ? (getDesktopBridge()?.ipc ?? null) : null;
const utils = isDesktop() ? (getDesktopBridge()?.utils ?? null) : null;

export const App = () => {
    // Only a selected custom theme needs the registry before first paint.
    const [customThemesReady, setCustomThemesReady] = useState(() => {
        if (!isDesktop()) return true;
        const { followSystemTheme, theme } = useSettingsStore.getState().general;
        return followSystemTheme || Object.hasOwn(appTheme, theme);
    });

    useEffect(() => {
        if (!isDesktop()) return;

        initCustomThemes()
            .catch((error) => console.error('Failed to load custom themes', error))
            .finally(() => setCustomThemesReady(true));
    }, []);

    if (!customThemesReady) {
        return null;
    }

    return <ThemedApp />;
};

const ThemedApp = () => {
    const { mode, theme } = useAppTheme();

    return (
        <MotionConfig reducedMotion="user">
            <MantineProvider
                cssVariablesResolver={mantineCssVariablesResolver}
                forceColorScheme={mode}
                theme={theme}
            >
                <AppShell />
            </MantineProvider>
        </MotionConfig>
    );
};

const AppShell = memo(function AppShell() {
    const [webAudio, setWebAudio] = useState<WebAudio>();

    const webAudioProvider = useMemo(() => {
        return { setWebAudio, webAudio };
    }, [webAudio]);

    const notificationStyles = useMemo(
        () => ({
            root: {
                marginBottom: 90,
            },
        }),
        [],
    );

    return (
        <>
            <AppEffects />
            <Notifications
                containerWidth="300px"
                position="bottom-center"
                styles={notificationStyles}
                zIndex={50000}
            />
            <WebAudioContext.Provider value={webAudioProvider}>
                <PlayerProvider>
                    <LiquidGlassBackdrop />
                    <PlaybackAssetsPrefetchEffect />
                    <AudioPlayers />
                    <AppRouter />
                </PlayerProvider>
            </WebAudioContext.Provider>
            <LazyReleaseNotesGate />
            <Suspense fallback={null}>
                <UpdateAvailableDialog />
            </Suspense>
        </>
    );
});

const AppEffects = () => (
    <>
        <SyncSettingsEffect />
        <UpdateCheckEffect />
        <CustomCssFileEffect />
        <CssSettingsEffect />
        <GlobalShortcutsEffect />
        <LanguageEffect />
        <NativeMenuSyncEffect />
        <FullscreenToggleEffect />
        <FullscreenAutoOpenEffect />
        <HiddenMemoryPurgeEffect />
        <AutoAudioAnalysisEffect />
    </>
);

const AutoAudioAnalysisEffect = () => {
    useAutoAudioAnalysis();
    return null;
};

const SyncSettingsEffect = () => {
    useSyncSettingsToMain();

    return null;
};

const UpdateCheckEffect = () => {
    useCheckForUpdates();

    return null;
};

const CssSettingsEffect = () => {
    const { content, enabled } = useCssSettings();
    const cssRef = useRef<HTMLStyleElement | null>(null);

    useEffect(() => {
        if (!enabled || !content) {
            if (cssRef.current) {
                cssRef.current.textContent = '';
            }

            return;
        }

        // Yes, CSS is sanitized here as well. Prevent a user from changing the
        // localStorage to bypass sanitizing.
        const sanitized = sanitizeCss(content);
        if (!cssRef.current) {
            cssRef.current = document.createElement('style');
            document.body.appendChild(cssRef.current);
        }

        cssRef.current.textContent = sanitized ? `@layer user-custom {\n${sanitized}\n}` : '';

        return () => {
            if (cssRef.current) {
                cssRef.current.textContent = '';
            }
        };
    }, [content, enabled]);

    return null;
};

const CustomCssFileEffect = () => {
    const { setSettings } = useSettingsStoreActions();
    const { content } = useCssSettings();
    const latestContentRef = useRef(content);

    useEffect(() => {
        latestContentRef.current = content;
    }, [content]);

    useEffect(() => {
        if (!isDesktop() || !utils) return;

        let disposed = false;

        const applyContent = (rawContent: string | undefined) => {
            const sanitized = sanitizeCss(`<style>${rawContent ?? ''}`);
            if (sanitized !== latestContentRef.current) {
                setSettings({
                    css: {
                        content: sanitized,
                    },
                });
            }
        };

        const loadCustomCss = async () => {
            try {
                const result = await utils.getCustomCss();

                if (disposed || !result) return;

                if (!result.exists && latestContentRef.current) {
                    await utils.saveCustomCss(latestContentRef.current);
                    return;
                }

                applyContent(result.content);
            } catch (error) {
                console.error('Failed to load custom css', error);
            }
        };

        const handleCustomCssUpdated = (data: { content?: string; exists?: boolean }) => {
            if (disposed) return;
            if (data?.exists === false) {
                applyContent('');
                return;
            }

            applyContent(data?.content);
        };

        const removeCustomCssUpdatedListener =
            utils.customCssUpdatedListener(handleCustomCssUpdated);
        loadCustomCss();

        return () => {
            disposed = true;
            removeCustomCssUpdatedListener();
        };
    }, [setSettings]);

    return null;
};

const GlobalShortcutsEffect = () => {
    const { bindings } = useHotkeySettings();

    useEffect(() => {
        if (isDesktop()) {
            ipc?.send('set-global-shortcuts', bindings);
        }
    }, [bindings]);

    return null;
};

const LanguageEffect = () => {
    const language = useLanguage();

    useEffect(() => {
        if (language) {
            i18n.changeLanguage(language);
        }
    }, [language]);

    return null;
};

const NativeMenuSyncEffect = () => {
    useNativeMenuSync();

    return null;
};

const FullscreenToggleEffect = () => {
    useFullscreenToggle();

    return null;
};

const FullscreenAutoOpenEffect = () => {
    useFullscreenAutoOpen();

    return null;
};

const PlaybackAssetsPrefetchEffect = () => {
    usePrefetchPlayerAssets();

    return null;
};

const LazyReleaseNotesGate = () => {
    const shouldMount = useMemo(() => {
        try {
            return localStorage.getItem('version') !== JSON.stringify(packageJson.version);
        } catch {
            return false;
        }
    }, []);

    if (!shouldMount) return null;

    return (
        <Suspense fallback={null}>
            <ReleaseNotesModal />
        </Suspense>
    );
};

const HIDDEN_PURGE_DELAY_MS = 60_000;

const HiddenMemoryPurgeEffect = () => {
    useEffect(() => {
        if (typeof document === 'undefined') return;
        let timer: null | ReturnType<typeof setTimeout> = null;

        const purge = () => {
            clearCachedImageBlobs();
            clearPreblurArtworkCache();
            clearBackdropLoadedImageCache();
            clearOrbTextureCache();
            clearLoadedImageCacheKeys();
            clearRemoteCloudSongsCache();
            utils?.purgeMemoryCaches?.();
        };

        const handleVisibility = () => {
            if (document.hidden) {
                if (timer === null) {
                    timer = setTimeout(() => {
                        timer = null;
                        if (document.hidden) {
                            purge();
                        }
                    }, HIDDEN_PURGE_DELAY_MS);
                }
            } else if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }
        };

        document.addEventListener('visibilitychange', handleVisibility);
        const unsubscribeMemoryPressure =
            getDesktopBridge()?.hostBridge?.backend?.onMemoryPressure?.(() => {
                purge();
            });
        return () => {
            document.removeEventListener('visibilitychange', handleVisibility);
            unsubscribeMemoryPressure?.();
            if (timer !== null) {
                clearTimeout(timer);
            }
        };
    }, []);

    return null;
};
