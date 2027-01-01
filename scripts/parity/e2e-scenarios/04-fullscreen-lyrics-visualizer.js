/* eslint-disable no-undef */
// Stage 1D: Fullscreen Player, AMLL word-synced lyrics, Furigana, overlay controls,
// unsynchronized fallback, Ambient Fluid Backdrop, FPS, WebGL leak & Memory probes.

E2E.runFullscreenLyricsAndVisualizerScenarios = async () => {
    const {
        closeFullscreen,
        dblClickEl,
        dismissOverlays,
        ensureAlbum1Playing,
        findLeafByText,
        measureRafFps,
        navigateHash,
        openFullscreenTab,
        post,
        pressKey,
        probeAmllWaapi,
        probeCanvas,
        runStep,
        sleep,
        waitFor,
    } = E2E;
    // 12. Fullscreen Player, Tabs (Up Next / Related / Lyrics), AMLL + Furigana + Offset + Unsynced fallback
    await runStep('fullscreenLyricsAndOverlays', async () => {
        await ensureAlbum1Playing();
        await sleep(500);

        // Open Fullscreen -> Up Next tab
        const queueTabOk = await openFullscreenTab('queue', /up next|queue/i);
        await sleep(450);
        const queueTabVisible = queueTabOk && document.body.innerText.includes('Echoes in Blue');

        // Related / Similar songs tab
        const relatedTabOk = await openFullscreenTab('related', /related|similar/i);
        await sleep(500);

        // Lyrics tab
        await openFullscreenTab('lyrics', /lyrics/i);
        await sleep(1000);
        const fsOpen = Boolean(document.querySelector('[data-state="open"]'));
        const lyricsText = document.body.innerText;
        const lyricsRendered =
            fsOpen &&
            (lyricsText.includes('星') ||
                lyricsText.includes('静か') ||
                lyricsText.includes('遠い'));
        const rubyCount = document.querySelectorAll('ruby').length;
        const controlsCount = document.querySelectorAll(
            '.full-screen-player-controls-container button[aria-label]',
        ).length;

        // Platform chrome invariants
        let chromeOk = fsOpen;
        let chromeDetail = `expanded=${fsOpen}`;
        if (CONFIG.platform === 'darwin') {
            const isMacFlag = Boolean(window.api?.utils?.isMacOS?.());
            const windowsBtnCount = document.querySelectorAll('[class*="windows-button"]').length;
            const hasDiscrepancyToast = document.body.innerText.includes(
                'Discrepancies were found',
            );
            const fsRect = document.querySelector('[data-state="open"]')?.getBoundingClientRect();
            const belowWindowBar = Boolean(fsRect && fsRect.top >= 29);
            chromeOk = isMacFlag && windowsBtnCount === 0 && !hasDiscrepancyToast && belowWindowBar;
            chromeDetail = `isMacOS=${isMacFlag}, winBtns=${windowsBtnCount}, discrepancyToast=${hasDiscrepancyToast}, fsTop=${fsRect ? Math.round(fsRect.top) : -1}`;
        } else if (CONFIG.platform === 'win32') {
            const isWinFlag = Boolean(window.api?.utils?.isWindows?.());
            const windowsBtnCount = document.querySelectorAll('[class*="windows-button"]').length;
            const hasDiscrepancyToast = document.body.innerText.includes(
                'Discrepancies were found',
            );
            chromeOk = fsOpen && isWinFlag && windowsBtnCount >= 3 && !hasDiscrepancyToast;
            chromeDetail = `isWindows=${isWinFlag}, winBtns=${windowsBtnCount}, discrepancyToast=${hasDiscrepancyToast}, expanded=${fsOpen}`;
        }

        // Test LyricsActions offset +/- controls
        let offsetWorked = false;
        const incBtn = document.querySelector('button[aria-label="Increase lyric offset"]');
        const decBtn = document.querySelector('button[aria-label="Decrease lyric offset"]');
        const offsetInput = document.querySelector('input[aria-label="Lyric offset"]');
        if (incBtn && decBtn && offsetInput) {
            const beforeVal = Number(offsetInput.value || 0);
            incBtn.click();
            await sleep(250);
            const afterInc = Number(offsetInput.value || 0);
            decBtn.click();
            await sleep(250);
            const afterDec = Number(offsetInput.value || 0);
            offsetWorked = afterInc === beforeVal + 50 && afterDec === beforeVal;
        }

        // Test translation overlay toggle button if present
        let translationToggleOk = true;
        const transBtn = document.querySelector('button[aria-label*="translation" i]');
        if (transBtn) {
            const labelBefore = transBtn.getAttribute('aria-label') || '';
            transBtn.click();
            await sleep(250);
            const labelMid = transBtn.getAttribute('aria-label') || '';
            transBtn.click();
            await sleep(250);
            translationToggleOk = labelMid !== labelBefore;
        }

        // Open & close Fullscreen Player Settings modal (2nd button in top-left controls: [minimize, configure])
        let fsSettingsModalOk = false;
        const topLeftGroup = document.querySelector(
            '[data-state="open"] .full-screen-player-controls-container',
        );
        const topLeftBtns = topLeftGroup ? Array.from(topLeftGroup.querySelectorAll('button')) : [];
        const fsSettingsBtn = topLeftBtns[1] || null;
        if (fsSettingsBtn) {
            fsSettingsBtn.click();
            const modal = await waitFor(
                () => document.querySelector('.mantine-Modal-content, [role="dialog"]'),
                3000,
            );
            fsSettingsModalOk = Boolean(modal);
            await dismissOverlays();
        }

        // Test unsynchronized lyrics fallback by playing sg-3 (Velvet Pulse)
        let unsyncedOk = false;
        await closeFullscreen();
        await navigateHash('#/library/albums/al-1', 450);
        const sg3Leaf = findLeafByText(
            document.getElementById('main-content') || document.body,
            'Velvet Pulse',
        );
        if (sg3Leaf) {
            dblClickEl(sg3Leaf);
            await sleep(700);
            await openFullscreenTab('lyrics', /lyrics/i);
            unsyncedOk = Boolean(
                await waitFor(
                    () =>
                        document.body.innerText.includes('Velvet pulse under quiet city lights') ||
                        document.body.innerText.includes('Unsynchronized lyric line two'),
                    6000,
                ),
            );
        }

        const passed =
            queueTabVisible &&
            relatedTabOk &&
            lyricsRendered &&
            chromeOk &&
            offsetWorked &&
            translationToggleOk &&
            fsSettingsModalOk &&
            unsyncedOk;
        return {
            detail: `AMLL=${lyricsRendered}, ruby=${rubyCount}, controls=${controlsCount}, ${chromeDetail}, queueTab=${queueTabVisible}, relatedTab=${relatedTabOk}, offset=${offsetWorked}, transToggle=${translationToggleOk}, fsSettings=${fsSettingsModalOk}, unsynced=${unsyncedOk}`,
            passed,
        };
    });

    // 13. Ambient Fluid Backdrop, WAAPI, FPS & Memory Probes
    await runStep('visualizersAndProbes', async () => {
        // A. Idle memory on Home (paused)
        await closeFullscreen();
        await navigateHash('#/', 600);
        if (document.querySelector('.player-state-playing')) {
            pressKey(' ', 'Space');
            await sleep(450);
        }
        const idleRes = CONFIG.skipProbes
            ? { skipped: true }
            : await post('/sample-memory', { phase: 'idle' });

        // B. Playing memory (fresh playback of sg-1 from 0s)
        await ensureAlbum1Playing();
        await sleep(700);
        const playingRes = CONFIG.skipProbes
            ? { skipped: true }
            : await post('/sample-memory', { phase: 'playing' });

        // C. Fullscreen AMLL + WAAPI + Ambient Fluid Backdrop + FPS + Memory
        if (!document.querySelector('.player-state-playing')) {
            pressKey(' ', 'Space');
            await waitFor(() => document.querySelector('.player-state-playing'), 2500);
        }
        await openFullscreenTab('lyrics', /lyrics/i);
        await sleep(1100);
        const amllWaapi = await probeAmllWaapi(900);
        const amllBgCanvas = await probeCanvas(
            'amll-bg',
            'canvas[class*="backdrop-canvas"], [data-state="open"] canvas',
            550,
        );
        const rafStats = CONFIG.skipProbes
            ? { durationMs: 0, fps: 0, frames: 0, skipped: true }
            : await measureRafFps(5000);
        const fullscreenRes = CONFIG.skipProbes
            ? { skipped: true }
            : await post('/sample-memory', { phase: 'fullscreenAmll' });

        // D. 10x Fullscreen enter/exit WebGL context leak check
        await closeFullscreen();
        await sleep(250);
        const initialCanvasCount = document.querySelectorAll('canvas').length;
        const cycles = CONFIG.skipProbes ? 3 : 10;
        for (let i = 0; i < cycles; i += 1) {
            await openFullscreenTab('lyrics', /lyrics/i);
            await closeFullscreen();
        }
        const afterCycleCanvasCount = document.querySelectorAll('canvas').length;
        const leakCheckPassed = afterCycleCanvasCount <= initialCanvasCount;

        await post('/probes', {
            amllBackgroundNonBlank: Boolean(amllBgCanvas?.nonBlank),
            amllBgCanvas,
            amllWaapi,
            amllWaapiActive: amllWaapi.active,
            measuredFps: rafStats.fps,
            rafStats,
            resources: { fullscreenAmll: fullscreenRes, idle: idleRes, playing: playingRes },
            webglContextLeakCheck: {
                afterCycleCanvasCount,
                cycles,
                initialCanvasCount,
                passed: leakCheckPassed,
            },
            webglNonBlank: Boolean(amllBgCanvas?.nonBlank),
        });

        const passed = amllWaapi.active && Boolean(amllBgCanvas?.nonBlank) && leakCheckPassed;
        return {
            detail: `waapi=${amllWaapi.active} (${amllWaapi.secondMatchedCount}), fluidBg=${Boolean(amllBgCanvas?.nonBlank)}, fps=${rafStats.fps}, leakCheck=${initialCanvasCount}->${afterCycleCanvasCount}`,
            passed,
        };
    });
};
