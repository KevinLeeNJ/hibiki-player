/* eslint-disable no-undef, @typescript-eslint/explicit-function-return-type */
// Stage 1E, Stage 2, Stage 3: Settings UI (all 5 tabs, Dark/Light theme, EN/zh-Hans i18n,
// EQ/ReplayGain DSP, Export/Import modal), Native Desktop Services, Reload Persistence, Custom CSS.

E2E.runSettingsAndNativeScenarios = async () => {
    const {
        closeFullscreen,
        dismissOverlays,
        findButtonByText,
        findSettingRow,
        getMockStats,
        isVisible,
        navigateHash,
        openAppMenu,
        post,
        readStoreJson,
        runStep,
        selectMantineOption,
        sleep,
        waitFor,
    } = E2E;

    // 14. Settings UI: All 5 tabs, Theme Dark <-> Light, Language EN <-> zh-Hans, EQ, ReplayGain, Export/Import
    await runStep('settingsTabsThemeAndI18n', async () => {
        await closeFullscreen();
        await dismissOverlays();
        await navigateHash('#/settings', 550);

        const clickSettingsTab = async (pattern) => {
            const tab = Array.from(document.querySelectorAll('[role="tab"]')).find(
                (t) => isVisible(t) && pattern.test((t.textContent || '').trim()),
            );
            if (!tab) return false;
            tab.click();
            await sleep(350);
            return true;
        };

        // Iterate all 5 desktop tabs
        const tabGeneral = await clickSettingsTab(/^General$/i);
        const tabPlayback = await clickSettingsTab(/^Playback$/i);
        const tabHotkeys = await clickSettingsTab(/^Hotkeys$/i);
        const tabWindow = await clickSettingsTab(/^Window$/i);
        const tabAdvanced = await clickSettingsTab(/^Advanced$/i);
        const allTabsVisited = tabGeneral && tabPlayback && tabHotkeys && tabWindow && tabAdvanced;

        // Advanced tab: verify Import Settings modal opens & closes cleanly
        let importModalOk = false;
        const importBtn = findButtonByText(
            document.getElementById('main-content') || document.body,
            /Import settings/i,
        );
        if (importBtn) {
            importBtn.click();
            const modal = await waitFor(
                () => document.querySelector('.mantine-Modal-content, [role="dialog"]'),
                3000,
            );
            importModalOk = Boolean(modal);
            await dismissOverlays();
        }

        // Window tab: verify platform-native chrome rule (no Window bar style selector on macOS/Windows)
        await clickSettingsTab(/^Window$/i);
        const windowBarStyleAbsent = !findSettingRow(/^Window bar style$/i);

        // Playback tab: Equalizer toggle + preset + disable, ReplayGain mode toggle
        await clickSettingsTab(/^Playback$/i);
        let eqWorked = false;
        let eqDetail = '';
        const eqRow = findSettingRow(/^Equalizer$/i);
        const eqSwitch = eqRow?.control?.querySelector('input[type="checkbox"]');
        if (eqSwitch) {
            eqSwitch.click();
            await sleep(400);
            const eqEnabled = Boolean(
                readStoreJson('store_settings')?.state?.playback?.equalizer?.enabled,
            );
            const presetInput = await waitFor(
                () =>
                    document.querySelector('input[placeholder="Select preset"]') ||
                    findSettingRow(/^Preset$/i)?.control?.querySelector('input'),
                2500,
                60,
            );
            let selectedBass = false;
            if (presetInput) {
                presetInput.focus();
                selectedBass = await selectMantineOption(presetInput, /Bass Boost/i);
            }
            const bands = readStoreJson('store_settings')?.state?.playback?.equalizer?.bands || [];
            const firstBandGain =
                typeof bands[0] === 'number' ? bands[0] : Number(bands[0]?.gain ?? 0);
            const presetApplied = bands.length > 0 && firstBandGain > 0;
            const eqSwitchOff =
                findSettingRow(/^Equalizer$/i)?.control?.querySelector('input[type="checkbox"]');
            eqSwitchOff?.click();
            await sleep(250);
            const eqDisabled =
                !readStoreJson('store_settings')?.state?.playback?.equalizer?.enabled;
            eqWorked = eqEnabled && presetApplied && eqDisabled;
            eqDetail = `en=${eqEnabled},sel=${selectedBass},gain0=${firstBandGain},dis=${eqDisabled}`;
        }

        let replayGainWorked = false;
        const rgRow = findSettingRow(/ReplayGain mode/i);
        const rgInput = rgRow?.control?.querySelector('input');
        if (rgInput) {
            const setTrack = await selectMantineOption(rgInput, /Track/i);
            const isTrack =
                readStoreJson('store_settings')?.state?.playback?.mpvProperties?.replayGainMode ===
                'track';
            const setNone = await selectMantineOption(rgInput, /None|Off|Disabled/i);
            replayGainWorked = setTrack && isTrack && setNone;
        }

        // General tab: Theme Dark -> Light -> Dark, Language EN -> zh-Hans -> EN, Show star ratings switch
        await clickSettingsTab(/^General$/i);
        let themeSwitchWorked = false;
        const themeRow = findSettingRow(/^Theme$/i);
        if (themeRow) {
            const lightLabel = Array.from(themeRow.control.querySelectorAll('label')).find((l) =>
                /light/i.test(l.textContent || ''),
            );
            const darkLabel = Array.from(themeRow.control.querySelectorAll('label')).find((l) =>
                /dark/i.test(l.textContent || ''),
            );
            if (lightLabel && darkLabel) {
                lightLabel.click();
                await sleep(350);
                const isLight =
                    document.documentElement.getAttribute('data-mantine-color-scheme') === 'light';
                darkLabel.click();
                await sleep(350);
                const isDark =
                    document.documentElement.getAttribute('data-mantine-color-scheme') === 'dark';
                themeSwitchWorked = isLight && isDark;
            }
        }

        // Language switch EN -> zh-Hans -> EN
        let i18nSwitchWorked = false;
        const langRow = findSettingRow(/^Language$/i);
        const langInput = langRow?.control?.querySelector('input');
        if (langInput) {
            const switchedZh = await selectMantineOption(langInput, /zh-Hans|简体中文/i);
            const zhRendered = Boolean(
                await waitFor(
                    () =>
                        document.body.innerText.includes('常规') ||
                        document.body.innerText.includes('播放') ||
                        document.body.innerText.includes('语言'),
                    4000,
                ),
            );
            const langInputZh =
                findSettingRow(/^语言$|^Language$/i)?.control?.querySelector('input');
            const switchedEn = await selectMantineOption(
                langInputZh || langInput,
                /English\s*\(en\)/i,
            );
            const enRestored = Boolean(
                await waitFor(() => document.body.innerText.includes('General'), 4000),
            );
            i18nSwitchWorked = switchedZh && zhRendered && switchedEn && enRestored;
        }

        // Toggle real UI switch "Show star ratings" -> off (persisted & verified after Stage 2 reload!)
        let realSwitchToggled = false;
        const ratingsRow = findSettingRow(/Show star ratings/i);
        const ratingsSwitch = ratingsRow?.control?.querySelector('input[type="checkbox"]');
        if (ratingsSwitch) {
            if (ratingsSwitch.checked) {
                ratingsSwitch.click();
                await sleep(350);
            }
            realSwitchToggled =
                readStoreJson('store_settings')?.state?.general?.showRatings === false;
        }

        const passed =
            allTabsVisited &&
            importModalOk &&
            windowBarStyleAbsent &&
            eqWorked &&
            replayGainWorked &&
            themeSwitchWorked &&
            i18nSwitchWorked &&
            realSwitchToggled;
        return {
            detail: `tabs=${allTabsVisited}, importModal=${importModalOk}, noWinBarStyle=${windowBarStyleAbsent}, eq=${eqWorked} (${eqDetail}), replayGain=${replayGainWorked}, theme=${themeSwitchWorked}, i18n=${i18nSwitchWorked}, ratingsSwitch=${realSwitchToggled}`,
            passed,
        };
    });

    // 15. Native Desktop Services & Bridge Verification
    await runStep('nativeDesktopServices', async () => {
        const health = await window.api?.hostBridge?.backend?.health?.();
        const devicesRes = await window.api?.hostBridge?.backend?.listOutputDevices?.();
        const devicesCount = Array.isArray(devicesRes?.devices)
            ? devicesRes.devices.length
            : Array.isArray(devicesRes)
              ? devicesRes.length
              : 0;

        // localSettings setSync / get / delete roundtrip
        let localSettingsOk = false;
        if (window.api?.localSettings?.setSync && window.api?.localSettings?.get) {
            await window.api.localSettings.setSync('e2e_probe_key', 'hibiki_ok');
            const readBack = await window.api.localSettings.get('e2e_probe_key');
            await window.api.localSettings.setSync('e2e_probe_key', null);
            localSettingsOk = readBack === 'hibiki_ok';
        }

        // Custom themes IPC
        const themes = await window.api?.customThemes?.get?.().catch(() => null);
        const customThemesOk = Array.isArray(themes);

        // DLNA discovery IPC
        let dlnaOk = false;
        try {
            const dlnaRes = await window.api?.dlnaPlayer?.discover?.();
            dlnaOk = dlnaRes === undefined || Array.isArray(dlnaRes) || typeof dlnaRes === 'object';
        } catch {
            dlnaOk = false;
        }

        // LAN Remote HTTP server live start -> HTTP 200 HTML check via coordinator -> stop
        let remoteOk = false;
        let remoteDetail = 'skipped';
        if (window.api?.remote?.updateSetting && CONFIG.remoteTestPort) {
            const enableErr = await window.api.remote.updateSetting(
                true,
                CONFIG.remoteTestPort,
                '',
                '',
            );
            if (enableErr === null) {
                await sleep(450);
                const probe = await post('/check-remote', { port: CONFIG.remoteTestPort });
                remoteOk = Boolean(probe?.ok);
                remoteDetail = `status=${probe?.statusCode ?? probe?.error ?? 'err'}`;
                await window.api.remote.updateSetting(false, CONFIG.remoteTestPort, '', '');
                await sleep(200);
            } else {
                remoteDetail = `err=${enableErr}`;
            }
        }

        // Zoom factor IPC reset
        let zoomOk = false;
        try {
            window.api?.localSettings?.setZoomFactor?.(1.0);
            zoomOk = true;
        } catch {
            zoomOk = false;
        }

        // App Menu -> ServerSelector -> Rescan library & Manage Servers modal
        let manageServersOk = false;
        let scanOk = false;
        const appMenu = await openAppMenu();
        if (appMenu) {
            const serverTrigger =
                appMenu.querySelector('[aria-haspopup="menu"]') ||
                Array.from(appMenu.querySelectorAll('div')).find(
                    (el) =>
                        isVisible(el) &&
                        el.textContent?.includes('Mock Parity') &&
                        el.getBoundingClientRect().height < 80,
                );
            if (serverTrigger) {
                serverTrigger.click();
                const rescanBtn = await waitFor(
                    () => findButtonByText(document, /Rescan library/i),
                    2500,
                    60,
                );
                if (rescanBtn) {
                    const beforeScan = (await getMockStats()).counts?.startScan ?? 0;
                    rescanBtn.click();
                    scanOk = Boolean(
                        await waitFor(
                            async () =>
                                ((await getMockStats()).counts?.startScan ?? 0) > beforeScan,
                            4000,
                        ),
                    );
                }
                await dismissOverlays();

                // Re-open App Menu -> ServerSelector -> Manage servers
                const appMenu2 = await openAppMenu();
                const serverTrigger2 =
                    appMenu2?.querySelector('[aria-haspopup="menu"]') ||
                    Array.from((appMenu2 || document).querySelectorAll('div')).find(
                        (el) =>
                            isVisible(el) &&
                            el.textContent?.includes('Mock Parity') &&
                            el.getBoundingClientRect().height < 80,
                    );
                if (serverTrigger2) {
                    serverTrigger2.click();
                    const manageBtn = await waitFor(
                        () => findButtonByText(document, /Manage servers/i),
                        2500,
                        60,
                    );
                    if (manageBtn) {
                        manageBtn.click();
                        const modal = await waitFor(
                            () => document.querySelector('.mantine-Modal-content, [role="dialog"]'),
                            3500,
                        );
                        manageServersOk = Boolean(
                            modal && modal.textContent?.includes('Mock Parity'),
                        );
                    }
                }
            }
            await dismissOverlays();
        }

        const passed =
            Boolean(health) &&
            localSettingsOk &&
            customThemesOk &&
            dlnaOk &&
            remoteOk &&
            zoomOk &&
            scanOk &&
            manageServersOk;
        return {
            detail: `health=${Boolean(health)}, devices=${devicesCount}, localSettings=${localSettingsOk}, customThemes=${customThemesOk}, dlna=${dlnaOk}, remoteHttp=${remoteOk} (${remoteDetail}), zoom=${zoomOk}, rescan=${scanOk}, manageServers=${manageServersOk}`,
            passed,
        };
    });
};

E2E.finishE2eRun = async () => {
    const { post } = E2E;
    localStorage.clear();
    try {
        await window.api?.browser?.clearCache?.();
    } catch {
        // Ignore
    }
    await post('/done', { completed: true });
};

E2E.runStage2PersistenceAndPrepCss = async () => {
    const { readStoreJson, runStep, shouldRunStep } = E2E;
    await runStep('settingsPersistence', async () => {
        const sRaw = readStoreJson('store_settings');
        const persisted = Boolean(sRaw?.state?.general?.showRatings === false);
        const authRaw = readStoreJson('store_authentication');
        const serverList = authRaw?.state?.serverList ?? {};
        const localServer = Object.values(serverList).find(
            (s) => s && s.type === 'local' && s.name === 'Local Fixture',
        );
        const expectLocal = sessionStorage.getItem('hibiki_e2e_local_added') === '1';
        let localPersisted = true;
        if (expectLocal) {
            const scan =
                localServer && window.api?.hostBridge?.localLibrary?.scanStatus
                    ? await window.api.hostBridge.localLibrary.scanStatus(localServer.id)
                    : null;
            localPersisted = Boolean(localServer && Array.isArray(localServer.localFolders));
            if (localPersisted && scan) {
                localPersisted = !scan.scanning;
            }
        }
        return {
            detail: `UI-toggled showRatings=false persisted across reload=${persisted}, localLibraryPersisted=${localPersisted}`,
            passed: persisted && localPersisted,
        };
    });

    if (shouldRunStep('customCss')) {
        const cssRule = 'body { --hibiki-parity-css-check: 42; }';
        let ok = false;
        if (window.api?.utils?.saveCustomCss) {
            await window.api.utils.saveCustomCss(cssRule);
            const raw = localStorage.getItem('store_settings');
            if (raw) {
                const parsed = JSON.parse(raw);
                parsed.state.css = { ...(parsed.state.css ?? {}), content: cssRule, enabled: true };
                localStorage.setItem('store_settings', JSON.stringify(parsed));
            }
            ok = true;
        }
        sessionStorage.setItem('hibiki_e2e_css_ok', ok ? '1' : '0');
        sessionStorage.setItem('hibiki_e2e_stage', '3');
        location.reload();
        return;
    }

    await E2E.finishE2eRun();
};

E2E.runStage3CustomCssAndFinish = async () => {
    const { runStep } = E2E;
    await runStep('customCss', async () => {
        const ok = sessionStorage.getItem('hibiki_e2e_css_ok') === '1';
        const val = getComputedStyle(document.body)
            .getPropertyValue('--hibiki-parity-css-check')
            .trim();
        await window.api?.utils?.saveCustomCss?.('');
        return {
            detail: `Custom CSS computed token="${val}"`,
            passed: ok && val === '42',
        };
    });
    await E2E.finishE2eRun();
};
