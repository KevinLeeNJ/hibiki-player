/* eslint-disable no-undef, @typescript-eslint/explicit-function-return-type */
// Main stage dispatcher for the Hibiki in-app E2E driver.

async function runE2eStages() {
    const { APP_VERSION, post, readStoreJson, shouldRunStep, sleep } = E2E;
    await sleep(1100);
    const stage = Number(sessionStorage.getItem('hibiki_e2e_stage') || '0');
    await post('/log', { stage, url: location.href });

    if (stage === 0) {
        localStorage.clear();
        try {
            await window.api?.browser?.clearCache?.();
        } catch {
            // Ignore cache clear errors on fresh profile
        }
        sessionStorage.setItem('hibiki_e2e_stage', '0.5');
        location.hash = '#/action-required';
        location.reload();
        return;
    }

    if (stage === 0.5) {
        localStorage.setItem('version', JSON.stringify(APP_VERSION));
        localStorage.setItem('i18nextLng', 'en');
        if (window.api?.localSettings?.setSync) {
            await window.api.localSettings.setSync('visualizer_system_audio_consent_granted', true);
        }
        let raw = localStorage.getItem('store_settings');
        if (!raw) {
            location.hash = '#/settings';
            await sleep(500);
            raw = localStorage.getItem('store_settings');
        }
        if (raw) {
            const parsed = JSON.parse(raw);
            const st = parsed.state ?? {};
            st.lyrics = {
                ...(st.lyrics ?? {}),
                enableFurigana: true,
                fetch: false,
                fetchTranslation: false,
                preferLocalLyrics: true,
            };
            st.general = { ...(st.general ?? {}), confirmQueueChanges: false, language: 'en' };
            st.visualizer = { ...(st.visualizer ?? {}), type: 'butterchurn' };
            parsed.state = st;
            localStorage.setItem('store_settings', JSON.stringify(parsed));
        } else {
            localStorage.setItem(
                'store_settings',
                JSON.stringify({
                    state: {
                        general: { confirmQueueChanges: false, language: 'en' },
                        lyrics: {
                            enableFurigana: true,
                            fetch: false,
                            fetchTranslation: false,
                            preferLocalLyrics: true,
                        },
                        visualizer: { type: 'butterchurn' },
                    },
                    version: 38,
                }),
            );
        }

        const fspRaw = localStorage.getItem('store_full_screen_player');
        const fsp = fspRaw ? JSON.parse(fspRaw) : { state: {}, version: 5 };
        fsp.state = {
            ...(fsp.state ?? {}),
            dynamicBackground: true,
            dynamicIsImage: false,
            expanded: false,
        };
        localStorage.setItem('store_full_screen_player', JSON.stringify(fsp));

        sessionStorage.setItem('hibiki_e2e_stage', '1');
        location.hash = '#/action-required';
        location.reload();
        return;
    }

    if (stage === 1) {
        try {
            await E2E.runAuthAndLibraryScenarios();
            await E2E.runPlaybackAndQueueScenarios();
            await E2E.runFavoritesAndPlaylistsScenarios();
            await E2E.runFullscreenLyricsAndVisualizerScenarios();
            await E2E.runSettingsAndNativeScenarios();
            await E2E.runLocalLibraryScenarios();
        } catch (err) {
            await post('/done', {
                fatal: err instanceof Error ? err.message : String(err),
            });
            return;
        }

        const needStage2 = shouldRunStep('settingsPersistence');
        const needStage3 = shouldRunStep('customCss');
        if (needStage2) {
            if (!shouldRunStep('settingsTabsThemeAndI18n')) {
                const sRaw = readStoreJson('store_settings') || { state: {} };
                sRaw.state.general = { ...(sRaw.state.general ?? {}), showRatings: false };
                localStorage.setItem('store_settings', JSON.stringify(sRaw));
            }
            sessionStorage.setItem('hibiki_e2e_stage', '2');
            location.reload();
            return;
        }
        if (needStage3) {
            await E2E.runStage2PersistenceAndPrepCss();
            return;
        }
        await E2E.finishE2eRun();
        return;
    }

    if (stage === 2) {
        await E2E.runStage2PersistenceAndPrepCss();
        return;
    }

    if (stage === 3) {
        await E2E.runStage3CustomCssAndFinish();
    }
}

if (document.readyState === 'loading') {
    document.addEventListener(
        'DOMContentLoaded',
        () => {
            void runE2eStages();
        },
        { once: true },
    );
} else {
    void runE2eStages();
}
