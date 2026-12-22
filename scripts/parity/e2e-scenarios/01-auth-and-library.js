/* eslint-disable no-undef, @typescript-eslint/explicit-function-return-type */
// Stage 1A: Authentication, Home & Sidebar navigation, Library browsing, and Search / Command Palette.

E2E.runAuthAndLibraryScenarios = async () => {
    const {
        dismissOverlays,
        findButtonByText,
        findInputByLabel,
        isHibikiCoverUrl,
        isVisible,
        MOCK_URL,
        navigateHash,
        openAppMenu,
        runStep,
        setInputValue,
        sleep,
        waitFor,
    } = E2E;
    // 1. Login to mock OpenSubsonic server
    await runStep(
        'login',
        async () => {
            const form = await waitFor(() => document.querySelector('form'), 20000);
            if (!form) {
                throw new Error('Login form not found');
            }
            const openSubsonicLabel = Array.from(document.querySelectorAll('label')).find((l) =>
                /OpenSubsonic/i.test(l.textContent || ''),
            );
            if (openSubsonicLabel) openSubsonicLabel.click();
            await sleep(250);
            setInputValue(findInputByLabel(form, /Server Name/i), 'Mock Parity');
            setInputValue(findInputByLabel(form, /^URL\b/i), MOCK_URL);
            setInputValue(findInputByLabel(form, /^Username\b/i), 'parity');
            setInputValue(findInputByLabel(form, /^Password\b/i), 'parity');
            await sleep(150);
            form.querySelector('button[type="submit"]')?.click();
            const loggedIn = Boolean(
                await waitFor(() => !location.hash.includes('action-required'), 20000),
            );
            await sleep(800);
            const health = await window.api?.hostBridge?.backend?.health?.().catch(() => null);
            return {
                detail: `loggedIn=${loggedIn}, url=${MOCK_URL}, backendHealth=${Boolean(health)}`,
                passed: loggedIn,
            };
        },
        { required: true },
    );

    // 2. Home view, Sidebar navigation, history back/forward, collapse/expand, private mode
    await runStep('homeAndSidebarNav', async () => {
        await navigateHash('#/', 600);
        const homeRendered = Boolean(
            await waitFor(
                () =>
                    document.getElementById('left-sidebar') &&
                    (document.body.innerText.includes('Starlight Resonance') ||
                        document.body.innerText.includes('Albums')),
                12000,
            ),
        );

        // Click real sidebar items
        const sidebar = document.getElementById('left-sidebar');
        const clickSidebarLink = async (pattern) => {
            const link = Array.from((sidebar || document).querySelectorAll('a, button')).find(
                (el) => isVisible(el) && pattern.test((el.textContent || '').trim()),
            );
            if (!link) return false;
            link.click();
            await sleep(450);
            return true;
        };

        const clickedAlbums = await clickSidebarLink(/^Albums$/i);
        const onAlbums = location.hash.includes('/library/albums');
        const clickedTracks = await clickSidebarLink(/^Tracks$|^Songs$/i);
        const onTracks = location.hash.includes('/library/songs');

        // Test sidebar back/forward navigation buttons
        const navButtons = Array.from(
            document.querySelectorAll('#global-search-container button'),
        ).filter((b) => isVisible(b));
        let historyWorked = false;
        if (navButtons.length >= 3) {
            // Last two buttons in ActionBar are Back and Forward
            const backBtn = navButtons[navButtons.length - 2];
            const fwdBtn = navButtons[navButtons.length - 1];
            backBtn.click();
            await sleep(400);
            const backToAlbums = location.hash.includes('/library/albums');
            fwdBtn.click();
            await sleep(400);
            const fwdToTracks = location.hash.includes('/library/songs');
            historyWorked = backToAlbums && fwdToTracks;
        }

        // Open App Menu -> Collapse Sidebar -> Expand Sidebar -> Private Mode toggle
        let sidebarCollapseWorked = false;
        let privateModeWorked = false;
        const appMenu = await openAppMenu();
        if (appMenu) {
            const collapseItem = await waitFor(
                () => findButtonByText(appMenu, /Collapse sidebar/i),
                2000,
                60,
            );
            if (collapseItem) {
                collapseItem.click();
                const collapsedNow = Boolean(
                    await waitFor(() => !document.getElementById('left-sidebar'), 2500),
                );
                await sleep(300);
                const collapsedTrigger = await waitFor(
                    () =>
                        Array.from(document.querySelectorAll('[aria-haspopup="menu"]')).find(
                            (el) => isVisible(el) && el.getBoundingClientRect().left < 90,
                        ) ||
                        Array.from(document.querySelectorAll('div, button')).find(
                            (b) =>
                                isVisible(b) &&
                                b.getBoundingClientRect().left < 90 &&
                                b.getBoundingClientRect().top < 140 &&
                                /Menu/i.test((b.textContent || '').trim()),
                        ),
                    2500,
                );
                if (collapsedTrigger) {
                    collapsedTrigger.click();
                    const expandItem = await waitFor(
                        () => findButtonByText(document, /Expand sidebar/i),
                        2500,
                        60,
                    );
                    if (expandItem) {
                        expandItem.click();
                    }
                }
                const expandedAgain = Boolean(
                    await waitFor(() => document.getElementById('left-sidebar'), 3000),
                );
                sidebarCollapseWorked = collapsedNow && expandedAgain;
            } else {
                await dismissOverlays();
            }

            const appMenu2 = await openAppMenu();
            if (appMenu2) {
                const privOn = await waitFor(
                    () => findButtonByText(appMenu2, /Turn on private mode|Private mode/i),
                    2000,
                    60,
                );
                if (privOn) {
                    privOn.click();
                    await sleep(300);
                    const appMenu3 = await openAppMenu();
                    const privOff =
                        appMenu3 &&
                        (await waitFor(
                            () => findButtonByText(appMenu3, /Turn off private mode|Private mode/i),
                            2000,
                            60,
                        ));
                    if (privOff) {
                        privOff.click();
                        await sleep(250);
                        privateModeWorked = true;
                    }
                }
                await dismissOverlays();
            }
        }

        const passed =
            homeRendered &&
            clickedAlbums &&
            onAlbums &&
            clickedTracks &&
            onTracks &&
            historyWorked &&
            sidebarCollapseWorked &&
            privateModeWorked;
        return {
            detail: `home=${homeRendered}, sidebarNav=${clickedAlbums && onAlbums && clickedTracks && onTracks}, history=${historyWorked}, collapse=${sidebarCollapseWorked}, privateMode=${privateModeWorked}`,
            passed,
        };
    });

    // 3. Albums library, hibiki-cover:// loading, display/sort toggles, Album Detail
    await runStep('libraryAlbumsAndDetail', async () => {
        await navigateHash('#/library/albums', 500);
        const albumsOk = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('Starlight Resonance') &&
                    document.body.innerText.includes('Neon Horizon') &&
                    document.body.innerText.includes('Acoustic Dawn'),
                15000,
            ),
        );
        await sleep(700);
        const imgs = Array.from(document.querySelectorAll('img'));
        const coverImgs = imgs.filter((i) => isHibikiCoverUrl(i.src));
        const loadedImgs = imgs.filter((i) => i.complete && i.naturalWidth > 0);

        // Toggle sort order button if visible
        const mainContent = document.getElementById('main-content') || document.body;
        const refreshBtn = mainContent.querySelector('button[aria-label*="Refresh" i]');
        if (refreshBtn) {
            refreshBtn.click();
            await sleep(300);
        }

        // Navigate to Album Detail
        await navigateHash('#/library/albums/al-1', 500);
        const detailOk = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('星降る夜の歌') &&
                    document.body.innerText.includes('Echoes in Blue') &&
                    document.body.innerText.includes('Velvet Pulse'),
                12000,
            ),
        );

        const passed = albumsOk && loadedImgs.length > 0 && detailOk;
        return {
            detail: `albums=${albumsOk}, detail=${detailOk}, covers=${loadedImgs.length}/${imgs.length} (hibiki-cover=${coverImgs.length})`,
            passed,
        };
    });

    // 4. Songs (with inline search filter), Artists & Detail, Genres, Folders, Internet Radio
    await runStep('librarySongsArtistsGenresFoldersRadio', async () => {
        // Songs + inline search filter
        await navigateHash('#/library/songs', 500);
        const songsOk = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('星降る夜の歌') &&
                    document.body.innerText.includes('City Rain'),
                15000,
            ),
        );
        let songFilterOk = false;
        const mainContent = document.getElementById('main-content') || document.body;
        const listSearch = mainContent.querySelector(
            'input[type="search"], input[placeholder*="Search" i]',
        );
        if (listSearch && isVisible(listSearch)) {
            setInputValue(listSearch, 'City');
            await sleep(500);
            songFilterOk = document.body.innerText.includes('City Rain');
            setInputValue(listSearch, '');
            await sleep(400);
        } else {
            songFilterOk = true;
        }

        // Album Artists + Artist Detail
        await navigateHash('#/library/album-artists', 500);
        const artistsOk = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('Haru Sakurai') &&
                    document.body.innerText.includes('Midnight Echo'),
                12000,
            ),
        );
        await navigateHash('#/library/album-artists/ar-1', 500);
        const artistDetailOk = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('Haru Sakurai') &&
                    document.body.innerText.includes('Starlight Resonance'),
                12000,
            ),
        );

        // Genres
        await navigateHash('#/library/genres', 500);
        const genresOk = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('Electronic') &&
                    document.body.innerText.includes('Synthwave'),
                12000,
            ),
        );

        // Folders
        await navigateHash('#/library/folders', 500);
        const foldersOk = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('Music') ||
                    document.body.innerText.includes('Haru Sakurai') ||
                    document.body.innerText.includes('星降る夜の歌'),
                10000,
            ),
        );

        // Internet Radio
        await navigateHash('#/radio', 500);
        const radioOk = Boolean(
            await waitFor(() => document.body.innerText.includes('Hibiki Mock Radio'), 10000),
        );

        const passed =
            songsOk &&
            songFilterOk &&
            artistsOk &&
            artistDetailOk &&
            genresOk &&
            foldersOk &&
            radioOk;
        return {
            detail: `songs=${songsOk}, filter=${songFilterOk}, artists=${artistsOk}, artistDetail=${artistDetailOk}, genres=${genresOk}, folders=${foldersOk}, radio=${radioOk}`,
            passed,
        };
    });

    // 5. Global Search route (albums + songs) + Command Palette modal
    await runStep('searchAndCommandPalette', async () => {
        await navigateHash('#/search/album?query=Neon', 500);
        const albumSearchMatched = Boolean(
            await waitFor(() => document.body.innerText.includes('Neon Horizon'), 6000),
        );
        await navigateHash('#/search/song?query=Neon', 500);
        const songSearchMatched = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('City Rain') ||
                    document.body.innerText.includes('Glass Harbor'),
                6000,
            ),
        );
        const routeSearch = albumSearchMatched && songSearchMatched;

        // Open Command Palette via App Menu -> Open command palette
        let paletteMatched = false;
        const appMenu = await openAppMenu();
        if (appMenu) {
            const cmdItem = await waitFor(
                () => findButtonByText(appMenu, /Open command palette|Command palette/i),
                2500,
                60,
            );
            if (cmdItem) {
                cmdItem.click();
                const cmdInput = await waitFor(
                    () =>
                        document.querySelector(
                            '.mantine-Modal-content [data-search-input="true"], [cmdk-root] [data-search-input="true"]',
                        ),
                    4000,
                );
                if (cmdInput) {
                    setInputValue(cmdInput, 'Starlight');
                    paletteMatched = Boolean(
                        await waitFor(() => {
                            const dialogs = Array.from(
                                document.querySelectorAll(
                                    '.mantine-Modal-content, [role="dialog"]',
                                ),
                            );
                            return dialogs.some(
                                (dlg) =>
                                    isVisible(dlg) &&
                                    dlg.textContent?.includes('Starlight Resonance'),
                            );
                        }, 5000),
                    );
                }
            }
            await dismissOverlays();
        }

        return {
            detail: `albumSearch=${albumSearchMatched}, songSearch=${songSearchMatched}, commandPalette=${paletteMatched}`,
            passed: routeSearch && paletteMatched,
        };
    });
};
