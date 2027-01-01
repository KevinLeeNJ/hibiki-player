/* eslint-disable no-undef, @typescript-eslint/explicit-function-return-type */
// Stage 1F: Local Music Library end-to-end scenarios (peer to music servers).

E2E.runLocalLibraryScenarios = async () => {
    const {
        clickEl,
        closeFullscreen,
        dblClickEl,
        dismissOverlays,
        findButtonByText,
        findInputByLabel,
        findLeafByText,
        getAudioSnapshot,
        hoverEl,
        isHibikiCoverUrl,
        isVisible,
        navigateHash,
        openAppMenu,
        openFullscreenTab,
        pressKey,
        readElapsedSec,
        readStoreJson,
        rightClickEl,
        runStep,
        setInputValue,
        sleep,
        waitFor,
    } = E2E;

    const getLocalServer = () => {
        const list = readStoreJson('store_authentication')?.state?.serverList ?? {};
        return Object.values(list).find(
            (s) => s && s.type === 'local' && s.name === 'Local Fixture',
        );
    };

    const switchServerByName = async (targetName) => {
        const appMenu = await openAppMenu();
        if (!appMenu) return false;
        const trigger =
            appMenu.querySelector('[aria-haspopup="menu"]') ||
            Array.from(appMenu.querySelectorAll('div')).find(
                (el) =>
                    isVisible(el) &&
                    /Mock Parity|Local Fixture/.test(el.textContent || '') &&
                    el.getBoundingClientRect().height < 80,
            );
        if (!trigger) {
            await dismissOverlays();
            return false;
        }
        trigger.click();
        const option = await waitFor(
            () => findButtonByText(document, new RegExp(`^${targetName}$`, 'i')),
            3000,
            60,
        );
        if (!option) {
            await dismissOverlays();
            return false;
        }
        clickEl(option);
        await sleep(500);
        await dismissOverlays();
        return readStoreJson('store_authentication')?.state?.currentServer?.name === targetName;
    };

    // 1. Add Local Music Library via Manage Servers -> Add Server modal and verify scan finishes
    await runStep('localLibraryAddAndScan', async () => {
        await dismissOverlays();
        await closeFullscreen();
        await navigateHash('#/', 350);
        if (!CONFIG.localLibraryDir) {
            return { detail: 'CONFIG.localLibraryDir missing', passed: false };
        }

        const appMenu = await openAppMenu();
        const serverTrigger =
            appMenu?.querySelector('[aria-haspopup="menu"]') ||
            Array.from((appMenu || document).querySelectorAll('div')).find(
                (el) =>
                    isVisible(el) &&
                    el.textContent?.includes('Mock Parity') &&
                    el.getBoundingClientRect().height < 80,
            );
        if (!serverTrigger) {
            await dismissOverlays();
            return { detail: 'Server selector trigger not found', passed: false };
        }
        serverTrigger.click();
        const manageBtn = await waitFor(
            () => findButtonByText(document, /Manage servers/i),
            2500,
            60,
        );
        if (!manageBtn) {
            await dismissOverlays();
            return { detail: 'Manage servers item not found', passed: false };
        }
        manageBtn.click();
        const manageModal = await waitFor(
            () => document.querySelector('.mantine-Modal-content, [role="dialog"]'),
            3500,
        );
        const addServerBtn = manageModal && findButtonByText(manageModal, /Add server/i);
        if (!addServerBtn) {
            await dismissOverlays();
            return { detail: 'Add server button not found in Manage Servers modal', passed: false };
        }
        addServerBtn.click();

        const form = await waitFor(
            () => document.querySelector('.mantine-Modal-content form'),
            4000,
        );
        if (!form) {
            await dismissOverlays();
            return { detail: 'Add server form not found', passed: false };
        }

        const localRadioLabel = Array.from(form.querySelectorAll('label')).find((l) =>
            /^Local$/i.test((l.textContent || '').trim()),
        );
        if (!localRadioLabel) {
            await dismissOverlays();
            return { detail: 'Local server type option not found', passed: false };
        }
        localRadioLabel.click();
        await sleep(250);

        const nameInput = findInputByLabel(form, /Server Name/i);
        setInputValue(nameInput, 'Local Fixture');

        const folderInput =
            form.querySelector('input[aria-label="Music Folders"]') ||
            form.querySelector('input[placeholder*="folder path" i]');
        if (!folderInput) {
            await dismissOverlays();
            return { detail: 'Local folder path input not found', passed: false };
        }
        setInputValue(folderInput, CONFIG.localLibraryDir);
        await sleep(100);

        const addFolderBtn = Array.from(form.querySelectorAll('button')).find(
            (b) => b.type === 'button' && /^Add$/i.test((b.textContent || '').trim()),
        );
        if (!addFolderBtn) {
            await dismissOverlays();
            return { detail: 'Add folder button not found', passed: false };
        }
        addFolderBtn.click();
        const folderAdded = Boolean(
            await waitFor(() => form.textContent?.includes(CONFIG.localLibraryDir), 2500, 60),
        );

        const submitBtn = Array.from(form.querySelectorAll('button')).find(
            (b) => b.type === 'submit' && !b.disabled,
        );
        if (!submitBtn) {
            await dismissOverlays();
            return {
                detail: `Submit disabled or missing (folderAdded=${folderAdded})`,
                passed: false,
            };
        }
        submitBtn.click();

        const added = Boolean(await waitFor(() => getLocalServer(), 10000));
        const localServer = getLocalServer();
        let scanCount = 0;
        let scanDone = false;
        if (localServer && window.api?.hostBridge?.localLibrary?.scanStatus) {
            const settled = await waitFor(async () => {
                const status = await window.api.hostBridge.localLibrary.scanStatus(localServer.id);
                return !status.scanning && status.count >= 3 ? status : null;
            }, 10000);
            scanDone = Boolean(settled);
            scanCount = settled?.count ?? 0;
        }
        if (added) {
            sessionStorage.setItem('hibiki_e2e_local_added', '1');
        }
        await dismissOverlays();
        return {
            detail: `folderAdded=${folderAdded}, serverAdded=${added}, scanDone=${scanDone}, count=${scanCount}`,
            passed: folderAdded && added && scanDone && scanCount >= 3,
        };
    });

    // 2. Browse albums, covers (embedded + folder cover.png), songs, artists, genres, folders, search
    await runStep('localLibraryBrowseAndCovers', async () => {
        const localServer = getLocalServer();
        if (!localServer) {
            return { detail: 'Local Fixture server missing', passed: false };
        }
        await navigateHash('#/library/albums', 500);
        const albumsOk = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('Local Horizon') &&
                    document.body.innerText.includes('Acoustic Field'),
                10000,
            ),
        );
        await sleep(800);
        const imgs = Array.from(document.querySelectorAll('img'));
        const localCoverImgs = imgs.filter(
            (i) => isHibikiCoverUrl(i.src) && i.src.includes('/local/'),
        );
        const loadedLocalCovers = localCoverImgs.filter((i) => i.complete && i.naturalWidth > 0);

        // Open Local Horizon album detail
        const horizonCard = findLeafByText(
            document.getElementById('main-content') || document.body,
            'Local Horizon',
        );
        if (horizonCard) clickEl(horizonCard);
        const detailOk = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('Local Dawn') &&
                    document.body.innerText.includes('Midnight Signal'),
                8000,
            ),
        );

        await navigateHash('#/library/songs', 450);
        const songsOk = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('Local Dawn') &&
                    document.body.innerText.includes('Midnight Signal') &&
                    document.body.innerText.includes('River Song'),
                8000,
            ),
        );

        await navigateHash('#/library/album-artists', 450);
        const artistsOk = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('Haru Local') &&
                    document.body.innerText.includes('River Acoustic'),
                8000,
            ),
        );

        await navigateHash('#/library/genres', 450);
        const genresOk = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('Electronic') &&
                    document.body.innerText.includes('Acoustic'),
                8000,
            ),
        );

        await navigateHash('#/library/folders', 450);
        const rootFolderName =
            CONFIG.localLibraryDir.split(/[\\/]/).filter(Boolean).pop() || 'local-music-fixture';
        const rootFolderFound = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes(rootFolderName) ||
                    document.body.innerText.includes('Haru Local') ||
                    document.body.innerText.includes('River Acoustic'),
                8000,
            ),
        );
        let foldersOk =
            document.body.innerText.includes('Haru Local') ||
            document.body.innerText.includes('River Acoustic');
        if (rootFolderFound && !foldersOk) {
            const rootLeaf = findLeafByText(
                document.getElementById('main-content') || document.body,
                rootFolderName,
            );
            if (rootLeaf) {
                dblClickEl(rootLeaf);
                foldersOk = Boolean(
                    await waitFor(
                        () =>
                            document.body.innerText.includes('Haru Local') ||
                            document.body.innerText.includes('River Acoustic'),
                        6000,
                    ),
                );
                if (!foldersOk) {
                    clickEl(rootLeaf);
                    foldersOk = Boolean(
                        await waitFor(
                            () =>
                                document.body.innerText.includes('Haru Local') ||
                                document.body.innerText.includes('River Acoustic'),
                            4000,
                        ),
                    );
                }
            }
        }

        // Global search routes (matching 01-auth-and-library.js)
        await navigateHash('#/search/album?query=Local', 450);
        const albumSearchOk = Boolean(
            await waitFor(() => document.body.innerText.includes('Local Horizon'), 6000),
        );
        await navigateHash('#/search/song?query=River', 450);
        const songSearchOk = Boolean(
            await waitFor(() => document.body.innerText.includes('River Song'), 6000),
        );
        const searchOk = albumSearchOk && songSearchOk;

        const passed =
            albumsOk &&
            loadedLocalCovers.length >= 2 &&
            detailOk &&
            songsOk &&
            artistsOk &&
            genresOk &&
            foldersOk &&
            searchOk;
        return {
            detail: `albums=${albumsOk}, localCovers=${loadedLocalCovers.length}/${localCoverImgs.length}, detail=${detailOk}, songs=${songsOk}, artists=${artistsOk}, genres=${genresOk}, folders=${foldersOk}, search=${searchOk}`,
            passed,
        };
    });

    // 3. Local file:// playback, elapsed advance, pause/resume, seek, and sidecar .lrc lyrics
    await runStep('localLibraryPlaybackAndLyrics', async () => {
        await navigateHash('#/library/songs', 450);
        await waitFor(() => document.body.innerText.includes('Local Dawn'), 8000);
        const songLeaf = findLeafByText(
            document.getElementById('main-content') || document.body,
            'Local Dawn',
        );
        if (songLeaf) dblClickEl(songLeaf);
        const started = Boolean(
            await waitFor(() => document.querySelector('.player-state-playing'), 6000),
        );
        await waitFor(() => readElapsedSec() >= 1, 4000);
        const t1 = readElapsedSec();
        const snap1 = await getAudioSnapshot();
        const audioPos = snap1?.positionSec ?? snap1?.position ?? snap1?.currentTime;

        // Pause / Resume
        pressKey(' ', 'Space');
        const paused = Boolean(
            await waitFor(() => document.querySelector('.player-state-paused'), 3000),
        );
        pressKey(' ', 'Space');
        const resumed = Boolean(
            await waitFor(() => document.querySelector('.player-state-playing'), 3000),
        );

        // Seek via composited seek slider (~40% into 15s track -> ~6s)
        let soughtOk = false;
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
                await sleep(800);
                soughtOk = readElapsedSec() >= 3.5;
            }
        }

        // Fullscreen sidecar .lrc lyrics check
        await openFullscreenTab('lyrics', /lyrics/i);
        const lyricsOk = Boolean(
            await waitFor(
                () =>
                    document.body.innerText.includes('朝の光が窓に揺れる') ||
                    document.body.innerText.includes('Local dawn breaks over the quiet city'),
                6000,
            ),
        );
        await closeFullscreen();

        const stillPlaying = Boolean(document.querySelector('.player-state-playing'));
        const passed =
            started && (t1 >= 1 || stillPlaying) && paused && resumed && soughtOk && lyricsOk;
        return {
            detail: `started=${started}, t1=${t1.toFixed(1)}s, audioPos=${typeof audioPos === 'number' ? audioPos.toFixed(1) : 'n/a'}, paused=${paused}, resumed=${resumed}, sought=${soughtOk}, lrc=${lyricsOk}`,
            passed,
        };
    });

    // 4. Local user data (rating, favorite), playlist CRUD, queue save/restore, rescan, switch back to Mock Parity
    await runStep('localLibraryUserDataPlaylistsAndSwitch', async () => {
        const localServer = getLocalServer();
        if (!localServer || !window.api?.hostBridge?.localLibrary) {
            return { detail: 'Local Fixture server or bridge missing', passed: false };
        }
        const localApi = window.api.hostBridge.localLibrary;

        const songsRes = await localApi.query(localServer.id, 'getSongs', {
            limit: 10,
            startIndex: 0,
        });
        const songIds = (songsRes?.items ?? []).map((s) => s.id);

        // Star rating roundtrip via localLibrary IPC (UI star widget may be hidden by showRatings=false)
        let ratingOk = false;
        if (songIds.length >= 1) {
            await localApi.query(localServer.id, 'setRating', {
                ids: [songIds[0]],
                itemType: 'song',
                rating: 4,
            });
            const rated = await localApi.query(localServer.id, 'getSongDetail', {
                id: songIds[0],
            });
            ratingOk = rated?.rating === 4;
        }

        // Favorite toggle via context menu
        let favOk = false;
        await navigateHash('#/library/songs', 450);
        await waitFor(() => document.body.innerText.includes('Local Dawn'), 8000);
        const songLeaf = findLeafByText(
            document.getElementById('main-content') || document.body,
            'Local Dawn',
        );
        if (songLeaf) {
            rightClickEl(songLeaf);
            const menu = await waitFor(
                () => document.querySelector('[role="menu"], [data-radix-menu-content]'),
                3000,
                60,
            );
            const favSub = menu && findButtonByText(menu, /^Favorite$/i);
            if (favSub) {
                hoverEl(favSub);
                const addFav = await waitFor(
                    () => findButtonByText(document, /Add to favorites/i),
                    2500,
                    60,
                );
                if (addFav) {
                    clickEl(addFav);
                    await sleep(400);
                    await navigateHash('#/favorites', 450);
                    favOk = Boolean(
                        await waitFor(() => document.body.innerText.includes('Local Dawn'), 6000),
                    );
                }
            }
            await dismissOverlays();
        }

        // Playlist CRUD + play queue save/restore via localLibrary IPC
        const playlistId = `e2e-local-pl-${Date.now()}`;
        await localApi.query(localServer.id, 'createPlaylist', {
            id: playlistId,
            name: 'Local E2E Mix',
            public: false,
            songIds: [],
        });
        let playlistOk = false;
        if (songIds.length >= 2) {
            await localApi.query(localServer.id, 'addToPlaylist', {
                id: playlistId,
                songIds: songIds.slice(0, 2),
            });
            await localApi.query(localServer.id, 'updatePlaylist', {
                id: playlistId,
                name: 'Local E2E Renamed',
            });
            const detail = await localApi.query(localServer.id, 'getPlaylistDetail', {
                id: playlistId,
            });
            playlistOk = detail?.name === 'Local E2E Renamed' && (detail?.songs?.length ?? 0) === 2;
            await localApi.query(localServer.id, 'deletePlaylist', {
                id: playlistId,
            });
        }

        let queueOk = false;
        if (songIds.length >= 2) {
            await localApi.query(localServer.id, 'savePlayQueue', {
                currentIndex: 1,
                positionMs: 2500,
                trackIds: songIds.slice(0, 2),
            });
            const restored = await localApi.query(localServer.id, 'getPlayQueue');
            queueOk =
                restored?.currentIndex === 1 &&
                Array.isArray(restored?.songs) &&
                restored.songs.length === 2;
        }

        // Rescan library
        await localApi.scan(localServer.id, false);
        const rescanned = await waitFor(async () => {
            const st = await localApi.scanStatus(localServer.id);
            return !st.scanning && st.count >= 3 ? st : null;
        }, 8000);
        const rescanOk = Boolean(rescanned);

        // Switch back to Mock Parity and confirm it renders cleanly
        const switchedBack = await switchServerByName('Mock Parity');
        await navigateHash('#/library/albums', 450);
        const mockOk = Boolean(
            switchedBack &&
            (await waitFor(() => document.body.innerText.includes('Starlight Resonance'), 8000)),
        );

        const passed = ratingOk && favOk && playlistOk && queueOk && rescanOk && mockOk;
        return {
            detail: `rating=${ratingOk}, fav=${favOk}, playlist=${playlistOk}, queue=${queueOk}, rescan=${rescanOk}, switchBack=${mockOk}`,
            passed,
        };
    });
};
