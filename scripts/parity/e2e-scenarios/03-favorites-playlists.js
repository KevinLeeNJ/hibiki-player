/* eslint-disable no-undef */
// Stage 1C: Favorites, Star Ratings, and full Playlist CRUD workflows.

E2E.runFavoritesAndPlaylistsScenarios = async () => {
    const {
        clickEl,
        dismissOverlays,
        ensureAlbum1Playing,
        findButtonByText,
        findInputByLabel,
        findLeafByText,
        getMockStats,
        hoverEl,
        isVisible,
        navigateHash,
        rightClickEl,
        runStep,
        selectMantineOption,
        setInputValue,
        sleep,
        waitFor,
    } = E2E;

    // 10. Favorites toggle (unstar -> star), Star Rating (setRating), and Favorites views
    await runStep('favoritesAndRatings', async () => {
        if (!document.querySelector('.player-state-playing')) {
            await ensureAlbum1Playing();
            await sleep(450);
        }

        const statsBefore = await getMockStats();
        const unstarBefore = statsBefore.counts?.unstar ?? 0;
        const starBefore = statsBefore.counts?.star ?? 0;
        const ratingBefore = statsBefore.counts?.setRating ?? 0;

        // Set 4-star rating in playerbar
        const mediaPlayer = document.querySelector('.media-player');
        let ratingWorked = false;
        const ratingRoot = mediaPlayer?.querySelector('.mantine-Rating-root');
        if (ratingRoot) {
            const labels = Array.from(ratingRoot.querySelectorAll('label.mantine-Rating-label'));
            if (labels.length >= 4) {
                labels[3].click();
                ratingWorked = Boolean(
                    await waitFor(
                        async () => ((await getMockStats()).counts?.setRating ?? 0) > ratingBefore,
                        4000,
                    ),
                );
            }
        }

        // Toggle favorite via song row context menu -> hover Favorite submenu -> Remove / Add
        let favToggled = false;
        await navigateHash('#/library/albums/al-1', 500);
        await waitFor(() => document.body.innerText.includes('星降る夜の歌'), 8000);
        await sleep(300);
        const songLeaf = findLeafByText(
            document.getElementById('main-content') || document.body,
            '星降る夜の歌',
        );
        if (songLeaf) {
            rightClickEl(songLeaf);
            const menu = await waitFor(
                () => document.querySelector('[role="menu"], [data-radix-menu-content]'),
                3000,
                60,
            );
            const favSubTrigger = menu && findButtonByText(menu, /^Favorite$/i);
            if (favSubTrigger) {
                hoverEl(favSubTrigger);
                const removeFav = await waitFor(
                    () => findButtonByText(document, /Remove from favorites/i),
                    2500,
                    60,
                );
                if (removeFav) {
                    clickEl(removeFav);
                    const unstarred = Boolean(
                        await waitFor(
                            async () => ((await getMockStats()).counts?.unstar ?? 0) > unstarBefore,
                            4000,
                        ),
                    );
                    await sleep(350);
                    rightClickEl(songLeaf);
                    const menu2 = await waitFor(
                        () => document.querySelector('[role="menu"], [data-radix-menu-content]'),
                        3000,
                        60,
                    );
                    const favSub2 = menu2 && findButtonByText(menu2, /^Favorite$/i);
                    if (favSub2) {
                        hoverEl(favSub2);
                        const addFav = await waitFor(
                            () => findButtonByText(document, /Add to favorites/i),
                            2500,
                            60,
                        );
                        if (addFav) {
                            clickEl(addFav);
                            const restarred = Boolean(
                                await waitFor(
                                    async () =>
                                        ((await getMockStats()).counts?.star ?? 0) > starBefore,
                                    4000,
                                ),
                            );
                            favToggled = unstarred && restarred;
                        }
                    }
                }
            }
            await dismissOverlays();
        }

        // Verify Favorites route across Songs, Albums, and Album Artists tabs
        await navigateHash('#/favorites', 500);
        const favSongsOk = Boolean(
            await waitFor(() => document.body.innerText.includes('星降る夜の歌'), 8000),
        );
        await navigateHash('#/favorites?type=album', 500);
        const favAlbumsOk = Boolean(
            await waitFor(() => document.body.innerText.includes('Starlight Resonance'), 8000),
        );
        await navigateHash('#/favorites?type=albumArtist', 500);
        const favArtistsOk = Boolean(
            await waitFor(() => document.body.innerText.includes('Haru Sakurai'), 8000),
        );

        const passed = favToggled && ratingWorked && favSongsOk && favAlbumsOk && favArtistsOk;
        return {
            detail: `favToggle=${favToggled}, rating=${ratingWorked}, favSongs=${favSongsOk}, favAlbums=${favAlbumsOk}, favArtists=${favArtistsOk}`,
            passed,
        };
    });

    // 11. Playlists CRUD: list, detail, create modal, add song via context menu, edit, delete
    await runStep('playlistsCrud', async () => {
        await navigateHash('#/playlists', 500);
        const listOk = Boolean(
            await waitFor(() => document.body.innerText.includes('Parity Favorites'), 10000),
        );

        // Open existing playlist detail
        await navigateHash('#/playlists/pl-1/songs', 500);
        const detailOk = Boolean(
            await waitFor(() => document.body.innerText.includes('星降る夜の歌'), 10000),
        );

        // Create a new playlist via UI modal
        await navigateHash('#/playlists', 500);
        await waitFor(() => document.body.innerText.includes('Parity Favorites'), 8000);
        const createBtn = findButtonByText(
            document.getElementById('main-content') || document.body,
            /Create playlist/i,
        );
        let createdOk = false;
        if (createBtn) {
            createBtn.click();
            const modal = await waitFor(
                () => document.querySelector('.mantine-Modal-content, [role="dialog"]'),
                4000,
            );
            if (modal) {
                const nameInput =
                    findInputByLabel(modal, /^Name/i) ||
                    modal.querySelector('input[type="text"], input:not([type="checkbox"])');
                setInputValue(nameInput, 'E2E Auto Playlist');
                await sleep(150);
                modal.querySelector('button[type="submit"]')?.click();
                createdOk = Boolean(
                    await waitFor(async () => {
                        const st = await getMockStats();
                        return (st.counts?.createPlaylist ?? 0) >= 1 && st.playlistCount >= 2;
                    }, 6000),
                );
                await sleep(450);
            }
        }
        await dismissOverlays();

        // Add track "City Rain" to "E2E Auto Playlist" via song context menu -> hover Add to playlist submenu -> click playlist
        let addTrackOk = false;
        if (createdOk) {
            await navigateHash('#/library/albums/al-2', 500);
            await waitFor(() => document.body.innerText.includes('City Rain'), 8000);
            await sleep(250);
            const cityEl = findLeafByText(
                document.getElementById('main-content') || document.body,
                'City Rain',
            );
            if (cityEl) {
                rightClickEl(cityEl);
                const menu = await waitFor(
                    () => document.querySelector('[role="menu"], [data-radix-menu-content]'),
                    3000,
                    60,
                );
                const addToPlItem = menu && findButtonByText(menu, /Add to playlist/i);
                if (addToPlItem) {
                    hoverEl(addToPlItem);
                    const plSubItem = await waitFor(
                        () => findButtonByText(document, /E2E Auto Playlist/i),
                        3000,
                        60,
                    );
                    if (plSubItem) {
                        clickEl(plSubItem);
                        addTrackOk = Boolean(
                            await waitFor(
                                async () =>
                                    ((await getMockStats()).counts?.updatePlaylist ?? 0) >= 1,
                                5000,
                            ),
                        );
                    } else {
                        // Fallback: click Add to playlist to open modal
                        clickEl(addToPlItem);
                        const modal = await waitFor(
                            () => document.querySelector('.mantine-Modal-content, [role="dialog"]'),
                            3000,
                        );
                        if (modal) {
                            const selectInput = modal.querySelector('input');
                            if (selectInput) {
                                await selectMantineOption(selectInput, /E2E Auto Playlist/i);
                            }
                            modal.querySelector('button[type="submit"]')?.click();
                            addTrackOk = Boolean(
                                await waitFor(
                                    async () =>
                                        ((await getMockStats()).counts?.updatePlaylist ?? 0) >= 1,
                                    5000,
                                ),
                            );
                        }
                    }
                    await sleep(400);
                }
            }
            await dismissOverlays();
        }

        // Rename & Delete "E2E Auto Playlist" from playlists page (or sidebar) via context menu
        let editOk = false;
        let editDetail = 'skipped';
        let deleteOk = false;
        if (createdOk) {
            await navigateHash('#/playlists', 500);
            // Click ListRefreshButton (3rd button in FilterBar left group) so infinite loader refreshes
            const mainRoot = document.getElementById('main-content') || document.body;
            const filterBtns = Array.from(mainRoot.querySelectorAll('button')).filter((b) =>
                isVisible(b),
            );
            // Refresh button sits right after sort-by & sort-order buttons in FilterBar
            const refreshBtn = filterBtns.find(
                (b) =>
                    b.getBoundingClientRect().top > 60 &&
                    b.getBoundingClientRect().top < 200 &&
                    (b.textContent || '').trim() === '' &&
                    b.getBoundingClientRect().left > 180 &&
                    b.getBoundingClientRect().left < 520,
            );
            if (refreshBtn) {
                refreshBtn.click();
                await sleep(500);
            }
            const plLeaf = await waitFor(
                () =>
                    findLeafByText(
                        document.getElementById('main-content') || document.body,
                        'E2E Auto Playlist',
                    ) || findLeafByText(document.body, 'E2E Auto Playlist'),
                6000,
            );
            if (plLeaf) {
                rightClickEl(plLeaf);
                const menu = await waitFor(
                    () => document.querySelector('[role="menu"], [data-radix-menu-content]'),
                    3000,
                    60,
                );
                const editBtn = menu && findButtonByText(menu, /Edit playlist/i);
                if (editBtn) {
                    clickEl(editBtn);
                    const form = await waitFor(
                        () => document.querySelector('.mantine-Modal-content form'),
                        4000,
                    );
                    if (form) {
                        const beforeUpdate = (await getMockStats()).counts?.updatePlaylist ?? 0;
                        const nameInput =
                            findInputByLabel(form, /^Name/i) ||
                            form.querySelector('input[type="text"]');
                        setInputValue(nameInput, 'E2E Renamed Playlist');
                        await sleep(150);
                        const submitBtn = form.querySelector('button[type="submit"]');
                        submitBtn?.click();
                        const serverUpdated = Boolean(
                            await waitFor(
                                async () =>
                                    ((await getMockStats()).counts?.updatePlaylist ?? 0) >
                                    beforeUpdate,
                                5000,
                            ),
                        );
                        await sleep(300);
                        if (refreshBtn && refreshBtn.isConnected) {
                            refreshBtn.click();
                            await sleep(400);
                        }
                        const renamedVisible = Boolean(
                            await waitFor(
                                () => document.body.innerText.includes('E2E Renamed Playlist'),
                                5000,
                            ),
                        );
                        editOk = serverUpdated && renamedVisible;
                        editDetail = `server=${serverUpdated},vis=${renamedVisible},input=${Boolean(nameInput)},submit=${Boolean(submitBtn)},dis=${Boolean(submitBtn?.disabled)}`;
                        await sleep(250);
                    } else {
                        editDetail = 'no-form';
                    }
                } else {
                    editDetail = menu ? 'no-edit-btn' : 'no-menu';
                    await dismissOverlays();
                }
            } else {
                editDetail = 'no-pl-leaf';
            }

            const targetName = editOk ? 'E2E Renamed Playlist' : 'E2E Auto Playlist';
            const delLeaf = await waitFor(
                () =>
                    findLeafByText(
                        document.getElementById('main-content') || document.body,
                        targetName,
                    ),
                6000,
            );
            if (delLeaf) {
                rightClickEl(delLeaf);
                const menu = await waitFor(
                    () => document.querySelector('[role="menu"], [data-radix-menu-content]'),
                    3000,
                    60,
                );
                const delBtn = menu && findButtonByText(menu, /Delete playlist/i);
                if (delBtn) {
                    clickEl(delBtn);
                    const confirmModal = await waitFor(
                        () => document.querySelector('.mantine-Modal-content, [role="dialog"]'),
                        4000,
                    );
                    if (confirmModal) {
                        const confirmBtn =
                            findButtonByText(confirmModal, /Confirm|Delete|Yes|OK/i) ||
                            confirmModal.querySelector('button[type="submit"]');
                        confirmBtn?.click();
                        deleteOk = Boolean(
                            await waitFor(async () => {
                                const st = await getMockStats();
                                return (
                                    (st.counts?.deletePlaylist ?? 0) >= 1 && st.playlistCount === 1
                                );
                            }, 6000),
                        );
                        await sleep(300);
                    }
                } else {
                    await dismissOverlays();
                }
            }
        }
        await dismissOverlays();

        const passed = listOk && detailOk && createdOk && addTrackOk && editOk && deleteOk;
        return {
            detail: `list=${listOk}, detail=${detailOk}, create=${createdOk}, addTrack=${addTrackOk}, edit=${editOk}(${editDetail}), delete=${deleteOk}`,
            passed,
        };
    });
};
