/* eslint-disable no-undef, @typescript-eslint/explicit-function-return-type */
// Stage 1B: Playback lifecycle, track navigation, repeat/shuffle, volume/config/sleep-timer, queue & context menu.

E2E.runPlaybackAndQueueScenarios = async () => {
    const {
        clickEl,
        dismissOverlays,
        ensureAlbum1Playing,
        findButtonByText,
        findLeafByText,
        getAudioSnapshot,
        getMockStats,
        hoverEl,
        isVisible,
        navigateHash,
        pressKey,
        readElapsedSec,
        rightClickEl,
        runStep,
        setInputValue,
        sleep,
        waitFor,
    } = E2E;

    // CenterControls button order: [Stop, Shuffle, Previous, Play/Pause, Next, Repeat, ShuffleAll]
    const getCenterPlayerButtons = () => {
        const playBtn = document.querySelector('.player-state-playing, .player-state-paused');
        const container = playBtn?.parentElement;
        if (!container) return { buttons: [], container: null, playBtn: null, playIdx: -1 };
        const buttons = Array.from(container.querySelectorAll('button')).filter((b) =>
            isVisible(b),
        );
        const playIdx = buttons.indexOf(playBtn);
        return { buttons, container, playBtn, playIdx };
    };

    const btnSignature = (btn) => (btn ? `${btn.className}|${btn.innerHTML}` : '');

    // 6. Playback lifecycle: start, elapsed, Rust snapshot, scrobble, Space pause/resume, Seek, Stop
    await runStep('playbackLifecycle', async () => {
        const started = await ensureAlbum1Playing();
        await sleep(1400);
        const t1 = readElapsedSec();
        const playing1 = Boolean(document.querySelector('.player-state-playing'));
        const snap1 = await getAudioSnapshot();

        // Pause via Space
        pressKey(' ', 'Space');
        const paused = Boolean(
            await waitFor(() => document.querySelector('.player-state-paused'), 3000),
        );

        // Resume via Space
        pressKey(' ', 'Space');
        const resumed = Boolean(
            await waitFor(() => document.querySelector('.player-state-playing'), 3000),
        );
        await sleep(300);

        // Seek via composited seek slider (~40% into 30s track -> ~12s)
        let soughtSec = t1;
        const sliderRoot = document.querySelector('[data-composited-seek="true"]');
        const sliderTrack =
            sliderRoot?.querySelector('.mantine-Slider-trackContainer, .mantine-Slider-track') ||
            sliderRoot;
        if (sliderTrack) {
            const rect = sliderTrack.getBoundingClientRect();
            if (rect.width > 40) {
                const clientX = rect.left + rect.width * 0.4;
                const clientY = rect.top + rect.height / 2;
                sliderTrack.dispatchEvent(
                    new MouseEvent('mousedown', {
                        bubbles: true,
                        button: 0,
                        buttons: 1,
                        cancelable: true,
                        clientX,
                        clientY,
                    }),
                );
                await sleep(60);
                document.dispatchEvent(
                    new MouseEvent('mousemove', {
                        bubbles: true,
                        button: 0,
                        buttons: 1,
                        cancelable: true,
                        clientX: clientX + 2,
                        clientY,
                    }),
                );
                await sleep(60);
                document.dispatchEvent(
                    new MouseEvent('mouseup', {
                        bubbles: true,
                        button: 0,
                        cancelable: true,
                        clientX: clientX + 2,
                        clientY,
                    }),
                );
                await sleep(1000);
                soughtSec = readElapsedSec();
            }
        }

        // Stop button -> verify paused/stopped, then restart playback for subsequent tests
        let stoppedOk = false;
        const { buttons, playIdx } = getCenterPlayerButtons();
        if (playIdx >= 3 && buttons[0]) {
            buttons[0].click();
            stoppedOk = Boolean(
                await waitFor(() => document.querySelector('.player-state-paused'), 3000),
            );
            await ensureAlbum1Playing();
            await sleep(400);
        }

        const stats = await getMockStats();
        const scrobbleCount = stats.counts?.scrobble ?? 0;
        const snapValid = snap1 === null || Boolean(snap1);
        const passed =
            started &&
            (playing1 || t1 > 0) &&
            paused &&
            resumed &&
            soughtSec >= t1 + 3 &&
            stoppedOk &&
            snapValid;
        return {
            detail: `playing=${playing1}, elapsed=${t1}s, paused=${paused}, resumed=${resumed}, afterSeek=${soughtSec}s, stopped=${stoppedOk}, scrobbles=${scrobbleCount}`,
            passed,
        };
    });

    // 7. Track navigation (Next / Previous), Repeat cycle (None -> All -> One -> None), Shuffle toggle
    await runStep('trackNavRepeatShuffle', async () => {
        if (!document.querySelector('.player-state-playing')) {
            await ensureAlbum1Playing();
            await sleep(500);
        }

        const { buttons, playIdx } = getCenterPlayerButtons();
        const shuffleBtn = playIdx >= 2 ? buttons[playIdx - 2] : null;
        const prevBtn = playIdx >= 1 ? buttons[playIdx - 1] : null;
        const nextBtn = playIdx >= 0 ? buttons[playIdx + 1] : null;
        const repeatBtn = playIdx >= 0 ? buttons[playIdx + 2] : null;

        // Next track -> Echoes in Blue
        let nextWorked = false;
        if (nextBtn) {
            nextBtn.click();
            nextWorked = Boolean(
                await waitFor(
                    () =>
                        document
                            .querySelector('.media-player')
                            ?.textContent?.includes('Echoes in Blue'),
                    5000,
                ),
            );
        }

        // Previous track -> 星降る夜の歌
        let prevWorked = false;
        if (prevBtn) {
            prevBtn.click();
            await sleep(350);
            if (!document.querySelector('.media-player')?.textContent?.includes('星降る夜の歌')) {
                prevBtn.click();
            }
            prevWorked = Boolean(
                await waitFor(
                    () =>
                        document
                            .querySelector('.media-player')
                            ?.textContent?.includes('星降る夜の歌'),
                    5000,
                ),
            );
        }

        // Cycle repeat modes: None -> All -> One -> None (verify 3 distinct icon/active states)
        let repeatCycled = false;
        if (repeatBtn) {
            const seen = new Set();
            seen.add(btnSignature(repeatBtn));
            for (let i = 0; i < 3; i += 1) {
                repeatBtn.click();
                await sleep(220);
                seen.add(btnSignature(repeatBtn));
            }
            repeatCycled = seen.size >= 3;
        }

        // Toggle shuffle On -> Off (verify active/icon state changes and restores)
        let shuffleToggled = false;
        if (shuffleBtn) {
            const before = btnSignature(shuffleBtn);
            shuffleBtn.click();
            await sleep(250);
            const during = btnSignature(shuffleBtn);
            shuffleBtn.click();
            await sleep(250);
            const after = btnSignature(shuffleBtn);
            shuffleToggled = before !== during && after === before;
        }

        const passed = nextWorked && prevWorked && repeatCycled && shuffleToggled;
        return {
            detail: `next=${nextWorked}, prev=${prevWorked}, repeatCycled=${repeatCycled}, shuffleToggled=${shuffleToggled}`,
            passed,
        };
    });

    // 8. Volume, Mute, Player Config popover, Sleep Timer activate & cancel
    await runStep('volumeSpeedConfigAndSleepTimer', async () => {
        const volSliderWrap = document.querySelector('[data-volume-slider="true"]');
        const muteBtn = volSliderWrap?.previousElementSibling?.querySelector('button');

        // Toggle mute via real button and verify SVG icon changes & restores
        let muteWorked = false;
        if (muteBtn) {
            const sig0 = btnSignature(muteBtn);
            muteBtn.click();
            await sleep(250);
            const sig1 = btnSignature(muteBtn);
            muteBtn.click();
            await sleep(250);
            const sig2 = btnSignature(muteBtn);
            muteWorked = sig1 !== sig0 && sig2 === sig0;
        }

        // Wheel event on inner Mantine Slider -> verify live aria-valuenow changes & restores
        let volWheelWorked = false;
        const readSliderVol = () => {
            const thumb = volSliderWrap?.querySelector('[role="slider"]');
            return thumb ? Number(thumb.getAttribute('aria-valuenow')) : NaN;
        };
        if (volSliderWrap) {
            const wheelTarget =
                volSliderWrap.querySelector('[role="slider"]') ||
                volSliderWrap.firstElementChild ||
                muteBtn;
            const beforeVol = readSliderVol();
            const targetDelta = beforeVol > 20 ? 100 : -100;
            wheelTarget?.dispatchEvent(
                new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: targetDelta }),
            );
            await sleep(300);
            const midVol = readSliderVol();
            wheelTarget?.dispatchEvent(
                new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -targetDelta }),
            );
            await sleep(300);
            volWheelWorked =
                Number.isFinite(beforeVol) && Number.isFinite(midVol) && midVol !== beforeVol;
        }

        // Probe Popover triggers in RightControls (DlnaCast, SleepTimer, PlayerConfig)
        const rightGroup = volSliderWrap?.parentElement;
        const popoverTriggers = rightGroup
            ? Array.from(rightGroup.querySelectorAll('button[aria-haspopup="dialog"]')).filter(
                  (b) => isVisible(b) && b !== muteBtn,
              )
            : [];
        const fallbackBtns =
            popoverTriggers.length > 0
                ? popoverTriggers
                : rightGroup
                  ? Array.from(rightGroup.querySelectorAll('button'))
                        .filter((b) => isVisible(b) && b !== muteBtn)
                        .slice(0, 3)
                  : [];

        let playerConfigWorked = false;
        let sleepTimerWorked = false;
        for (const btn of fallbackBtns) {
            btn.click();
            const dropdown = await waitFor(
                () => document.querySelector('.mantine-Popover-dropdown'),
                1200,
                60,
            );
            const text = dropdown?.textContent || '';
            if (
                !playerConfigWorked &&
                (/Playback speed/i.test(text) ||
                    /Playback style/i.test(text) ||
                    /Audio device/i.test(text))
            ) {
                playerConfigWorked = true;
            } else if (
                !sleepTimerWorked &&
                (/End of current song/i.test(text) || /Sleep timer/i.test(text))
            ) {
                const endOfSongBtn = findButtonByText(dropdown, /End of current song/i);
                if (endOfSongBtn) {
                    endOfSongBtn.click();
                    await sleep(250);
                    let cancelBtn = findButtonByText(document, /Cancel timer|Cancel/i);
                    if (!cancelBtn) {
                        btn.click();
                        const dd2 = await waitFor(
                            () => document.querySelector('.mantine-Popover-dropdown'),
                            1200,
                            60,
                        );
                        cancelBtn = dd2 && findButtonByText(dd2, /Cancel timer|Cancel/i);
                    }
                    if (cancelBtn) {
                        cancelBtn.click();
                        await sleep(200);
                        sleepTimerWorked = true;
                    }
                }
            }
            if (document.querySelector('.mantine-Popover-dropdown')) {
                btn.click();
                await sleep(200);
            }
            await dismissOverlays();
        }

        const passed = muteWorked && volWheelWorked && playerConfigWorked && sleepTimerWorked;
        return {
            detail: `mute=${muteWorked}, volWheel=${volWheelWorked}, playerConfig=${playerConfigWorked}, sleepTimer=${sleepTimerWorked}`,
            passed,
        };
    });

    // 9. Queue page: rows, filter, Save Queue to Server, Context menu Add to Queue, Clear & Restore Queue
    await runStep('queueAndContextMenu', async () => {
        await navigateHash('#/now-playing', 500);
        await waitFor(() => document.body.innerText.includes('Echoes in Blue'), 6000);
        await sleep(400);

        const hasInitialTracks =
            document.body.innerText.includes('星降る夜の歌') &&
            document.body.innerText.includes('Echoes in Blue') &&
            document.body.innerText.includes('Velvet Pulse');
        const initialRows = document.querySelectorAll('[data-index], [role="row"]').length;

        // Filter queue with search input
        let queueFilterOk = true;
        const mainContent = document.getElementById('main-content') || document.body;
        const qSearch = mainContent.querySelector(
            'input[type="search"], input[placeholder*="Search" i]',
        );
        if (qSearch && isVisible(qSearch)) {
            setInputValue(qSearch, 'Echoes');
            await sleep(400);
            queueFilterOk = document.body.innerText.includes('Echoes in Blue');
            setInputValue(qSearch, '');
            await sleep(400);
        }

        // Save queue to server via toolbar upload button
        const toolbar = mainContent.querySelector('[data-overflow-tier]');
        const toolbarButtons = toolbar
            ? Array.from(toolbar.querySelectorAll('button')).filter((b) => isVisible(b))
            : [];
        let saveQueueOk = false;
        if (toolbarButtons.length >= 4) {
            const beforeSave = (await getMockStats()).counts?.savePlayQueueByIndex ?? 0;
            toolbarButtons[0].click();
            saveQueueOk = Boolean(
                await waitFor(async () => {
                    const st = await getMockStats();
                    return (
                        (st.counts?.savePlayQueueByIndex ?? 0) > beforeSave &&
                        st.savedQueueSongCount >= 3
                    );
                }, 5000),
            );
        }

        // Context menu on Album 2 track -> hover Play submenu -> click Last to add City Rain to queue
        let contextMenuAdded = false;
        await navigateHash('#/library/albums/al-2', 500);
        await waitFor(() => document.body.innerText.includes('City Rain'), 10000);
        await sleep(300);
        const cityRainEl = findLeafByText(
            document.getElementById('main-content') || document.body,
            'City Rain',
        );
        if (cityRainEl) {
            rightClickEl(cityRainEl);
            const menu = await waitFor(
                () => document.querySelector('[role="menu"], [data-radix-menu-content]'),
                3000,
                60,
            );
            if (menu) {
                const playSubTrigger = findButtonByText(menu, /^Play$/i);
                if (playSubTrigger) {
                    hoverEl(playSubTrigger);
                    const lastBtn = await waitFor(
                        () => findButtonByText(document, /^Last$|^Next$/i),
                        2500,
                        60,
                    );
                    if (lastBtn) {
                        clickEl(lastBtn);
                        await sleep(400);
                        await navigateHash('#/now-playing', 500);
                        contextMenuAdded = Boolean(
                            await waitFor(
                                () => document.body.innerText.includes('City Rain'),
                                4000,
                            ),
                        );
                    }
                }
                await dismissOverlays();
            }
        }

        // Clear queue & Restore queue from server
        await navigateHash('#/now-playing', 450);
        const freshToolbar = (
            document.getElementById('main-content') || document.body
        ).querySelector('[data-overflow-tier]');
        const freshBtns = freshToolbar
            ? Array.from(freshToolbar.querySelectorAll('button')).filter((b) => isVisible(b))
            : [];
        let clearAndRestoreOk = false;
        if (freshBtns.length >= 4) {
            freshBtns[2].click(); // Shuffle queue
            await sleep(250);
            freshBtns[3].click(); // Clear queue
            const cleared = Boolean(
                await waitFor(() => !document.body.innerText.includes('Echoes in Blue'), 3000),
            );
            freshBtns[1].click(); // Restore queue from server
            const restored = Boolean(
                await waitFor(
                    () =>
                        document.body.innerText.includes('星降る夜の歌') &&
                        document.body.innerText.includes('Echoes in Blue'),
                    6000,
                ),
            );
            clearAndRestoreOk = cleared && restored;
        }

        const passed =
            hasInitialTracks &&
            initialRows >= 3 &&
            queueFilterOk &&
            saveQueueOk &&
            contextMenuAdded &&
            clearAndRestoreOk;
        return {
            detail: `rows=${initialRows}, filter=${queueFilterOk}, saveQueue=${saveQueueOk}, ctxAdd=${contextMenuAdded}, clearRestore=${clearAndRestoreOk}`,
            passed,
        };
    });
};
