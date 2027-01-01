import { expect, test } from '@playwright/test';

import {
    closeFullscreenPlayer,
    loginToMockServer,
    navigateHash,
    openFullscreenPlayer,
    readRuntimeConfig,
    setupDeterministicPage,
    startTrackPlayback,
} from './helpers/app-fixture';

const LEGACY_BLUE_VALUES = new Set(['rgb(0, 122, 255)', 'rgb(53, 116, 252)']);

for (const theme of ['defaultDark', 'defaultLight'] as const) {
    test(`design language runtime contract — ${theme}`, async ({ page }) => {
        const { appUrl, mockUrl } = readRuntimeConfig();
        const errors = await setupDeterministicPage(page, {
            theme,
            viewport: { height: 800, width: 1280 },
        });

        await loginToMockServer(page, appUrl, mockUrl);

        // UI-001 & UI-008a: neutral-first primary token & minimum 12px xs font floor
        await startTrackPlayback(page, { pauseAfterStart: true });
        await navigateHash(page, '#/now-playing', 550);
        await page
            .locator('#main-content [class*="title-combined-column-module-active"]')
            .first()
            .waitFor({ state: 'visible', timeout: 10_000 });

        const themeTokens = await page.evaluate(() => {
            const root = document.documentElement;
            const cs = getComputedStyle(root);
            const probe = document.createElement('div');
            probe.style.color = 'var(--theme-colors-primary)';
            document.body.appendChild(probe);
            const resolvedPrimary = getComputedStyle(probe).color;
            probe.style.color = 'var(--lg-theme-accent)';
            const resolvedAccent = getComputedStyle(probe).color;
            probe.remove();

            const activeTrackTitle = document.querySelector(
                '#main-content [class*="title-combined-column-module-active"]',
            );

            return {
                activeTrackColor: activeTrackTitle
                    ? getComputedStyle(activeTrackTitle).color
                    : null,
                mantineXs: cs.getPropertyValue('--mantine-font-size-xs').trim(),
                resolvedAccent,
                resolvedPrimary,
                themeXs: cs.getPropertyValue('--theme-font-size-xs').trim(),
            };
        });

        expect(LEGACY_BLUE_VALUES.has(themeTokens.resolvedPrimary)).toBe(false);
        expect(themeTokens.resolvedPrimary).toBe(themeTokens.resolvedAccent);
        expect(themeTokens.activeTrackColor).toBe(themeTokens.resolvedAccent);
        expect(themeTokens.mantineXs).toMatch(/^0?\.75rem$/);
        expect(themeTokens.themeXs).toMatch(/^0?\.75rem$/);

        // UI-012a: sticky table header scrim + backdrop-filter on scroll
        await navigateHash(page, '#/library/albums/al-4', 600);
        const stickyHeader = await page.evaluate(async () => {
            const viewports = Array.from(
                document.querySelectorAll(
                    '#main-content [data-overlayscrollbars-viewport], #main-content [class*="scroll-area"]',
                ),
            );
            for (const vp of viewports) {
                if (vp.scrollHeight > vp.clientHeight + 50) {
                    vp.scrollTop = 450;
                    vp.dispatchEvent(new Event('scroll', { bubbles: true }));
                }
            }
            await new Promise((r) => setTimeout(r, 350));
            const el = document.querySelector('[class*="sticky-header"]');
            if (!el) return null;
            const cs = getComputedStyle(el);
            return {
                backdropFilter: cs.backdropFilter,
                backgroundImage: cs.backgroundImage,
                borderBottomWidth: cs.borderBottomWidth,
            };
        });
        expect(stickyHeader).not.toBeNull();
        expect(stickyHeader!.backdropFilter).toContain('blur(28px)');
        expect(stickyHeader!.backgroundImage).toContain('linear-gradient');
        expect(stickyHeader!.borderBottomWidth).toBe('1px');

        // UI-005a: Filter VirtualMultiSelect list-container must be transparent
        await navigateHash(page, '#/library/albums', 600);
        const filterLists = await page.evaluate(() => {
            return Array.from(
                document.querySelectorAll('[class*="virtual-multi-select-module-list-container"]'),
            ).map((el) => getComputedStyle(el).backgroundColor);
        });
        expect(filterLists.length).toBeGreaterThan(0);
        for (const bg of filterLists) {
            expect(bg).toBe('rgba(0, 0, 0, 0)');
        }

        // Sidebar accordion items must not add a second divider above <Divider /> before playlists
        const sidebarAccordionBorders = await page.evaluate(() => {
            return Array.from(
                document.querySelectorAll('#left-sidebar .mantine-Accordion-item'),
            ).map((el) => getComputedStyle(el).borderBottomWidth);
        });
        expect(sidebarAccordionBorders.length).toBeGreaterThan(0);
        for (const width of sidebarAccordionBorders) {
            expect(width).toBe('0px');
        }

        // UI-002 (intentional immersive fade) & UI-009: Fullscreen controls resting opacity 0.2,
        // lyrics actions/settings 0, shadowless 16px cover, and theme-following tokens in fullscreen
        await openFullscreenPlayer(page, /lyrics/i);
        await page.evaluate(() => {
            if (document.activeElement instanceof HTMLElement) {
                document.activeElement.blur();
            }
        });
        await page.mouse.move(-10, -10);
        await page.waitForTimeout(350);

        const fullscreenAudit = await page.evaluate(() => {
            const controls = document.querySelector('.full-screen-player-controls-container');
            const lyricsActions = document.querySelector(
                '[class*="lyrics-container"] [class*="actions-container"]',
            );
            const lyricsSettings = document.querySelector(
                '[class*="lyrics-container"] [class*="settings-icon"]',
            );
            const coverImg = document.querySelector('img.full-screen-player-image');
            const probe = document.createElement('div');
            probe.style.color = 'var(--lg-ink)';
            probe.style.backgroundColor = 'var(--lg-surface-overlay)';
            document.body.appendChild(probe);
            const probeCs = getComputedStyle(probe);
            const resolvedInk = probeCs.color;
            const resolvedOverlay = probeCs.backgroundColor;
            probe.remove();
            return {
                controlsOpacity: controls ? Number(getComputedStyle(controls).opacity) : -1,
                coverBorderRadius: coverImg ? getComputedStyle(coverImg).borderRadius : '',
                coverBoxShadow: coverImg ? getComputedStyle(coverImg).boxShadow : '',
                lyricsActionsOpacity: lyricsActions
                    ? Number(getComputedStyle(lyricsActions).opacity)
                    : -1,
                lyricsSettingsOpacity: lyricsSettings
                    ? Number(getComputedStyle(lyricsSettings).opacity)
                    : -1,
                resolvedInk,
                resolvedOverlay,
            };
        });
        expect(fullscreenAudit.controlsOpacity).toBeGreaterThanOrEqual(0);
        expect(fullscreenAudit.controlsOpacity).toBeLessThanOrEqual(0.25);
        expect(fullscreenAudit.lyricsActionsOpacity).toBe(0);
        expect(fullscreenAudit.lyricsSettingsOpacity).toBe(0);
        expect(fullscreenAudit.coverBoxShadow).toBe('none');
        expect(fullscreenAudit.coverBorderRadius).toBe('16px');
        if (theme === 'defaultLight') {
            expect(fullscreenAudit.resolvedInk).toContain('15, 23, 42');
            expect(fullscreenAudit.resolvedOverlay).not.toContain('16, 18, 22');
        } else {
            expect(fullscreenAudit.resolvedInk).toContain('255, 255, 255');
        }
        await closeFullscreenPlayer(page);

        // UI-008b: Tooltip <= 13px
        const stopButton = page
            .locator('#player-bar [class*="center-controls"] button:visible')
            .first();
        const stopBox = await stopButton.boundingBox();
        expect(stopBox).not.toBeNull();
        await page.mouse.move(stopBox!.x + stopBox!.width / 2, stopBox!.y + stopBox!.height / 2);
        await page.waitForTimeout(350);
        const tooltipFontSize = await page.evaluate(() => {
            const tip = Array.from(
                document.querySelectorAll('[role="tooltip"], .mantine-Tooltip-tooltip'),
            ).find((el) => {
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0 && getComputedStyle(el).opacity !== '0';
            });
            return tip ? parseFloat(getComputedStyle(tip).fontSize) : null;
        });
        expect(tooltipFontSize).not.toBeNull();
        expect(tooltipFontSize!).toBeLessThanOrEqual(13);

        // UI-005b: EmptyQueueDropZone renders visible icon + localized text on transparent bg
        await navigateHash(page, '#/now-playing', 550);
        const clearBtn = page.locator('#main-content [class*="overflow-tier-3"] button').last();
        await clearBtn.click();
        await page.waitForTimeout(350);
        const emptyQueue = await page.evaluate(() => {
            const dropZone = document.querySelector('[class*="drop-zone"]');
            const emptyState = document.querySelector('[class*="empty-state"]');
            return {
                dropZoneBg: dropZone ? getComputedStyle(dropZone).backgroundColor : null,
                emptyIconCount: emptyState ? emptyState.querySelectorAll('svg').length : 0,
                emptyText: emptyState?.textContent?.trim() ?? '',
            };
        });
        expect(emptyQueue.dropZoneBg).toBe('rgba(0, 0, 0, 0)');
        expect(emptyQueue.emptyIconCount).toBeGreaterThanOrEqual(1);
        expect(emptyQueue.emptyText.length).toBeGreaterThan(0);

        // UI-014 & UI-011: Settings Reset button pill/border, 280px control widths, Switch/navigation :focus-visible
        await navigateHash(page, '#/settings', 600);
        const settingsAudit = await page.evaluate(() => {
            const resetBtn = document.querySelector('[class*="reset-button"]');
            const resetCs = resetBtn ? getComputedStyle(resetBtn) : null;
            const selectWidths = Array.from(
                document.querySelectorAll('#main-content .mantine-Select-root'),
            )
                .slice(0, 6)
                .map((el) => Math.round(el.getBoundingClientRect().width));

            return {
                resetBg: resetCs?.backgroundColor ?? null,
                resetBorderWidth: resetCs?.borderTopWidth ?? null,
                resetRadius: resetCs?.borderRadius ?? null,
                selectWidths,
            };
        });
        for (const w of settingsAudit.selectWidths) {
            expect(w).toBe(280);
        }
        expect(settingsAudit.resetRadius).toBe('999px');
        expect(settingsAudit.resetBorderWidth).toBe('1px');
        expect(settingsAudit.resetBg).not.toBe('rgba(0, 0, 0, 0)');

        // Keyboard :focus-visible outline on the switch and category navigation
        const firstSwitch = page.locator('.mantine-Switch-input').first();
        await firstSwitch.focus();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        const switchOutlineWidth = await page.evaluate(() => {
            const track = document.activeElement?.nextElementSibling;
            return track ? getComputedStyle(track).outlineWidth : null;
        });
        expect(switchOutlineWidth).toBe('2px');

        const categories = page.getByRole('navigation', { name: 'Settings' }).getByRole('button');
        await categories.first().focus();
        await page.keyboard.press('Tab');
        await expect(categories.nth(1)).toBeFocused();
        await expect(categories.nth(1)).toHaveCSS('outline-width', '2px');

        expect(errors.pageErrors).toEqual([]);
        expect(errors.consoleErrors).toEqual([]);
    });
}

for (const theme of ['defaultDark', 'defaultLight']) {
    test(`home navigation dividers — ${theme}`, async ({ page }) => {
        const { appUrl, mockUrl } = readRuntimeConfig();
        await setupDeterministicPage(page, { theme });
        await loginToMockServer(page, appUrl, mockUrl);

        for (const language of ['en', 'zh-Hans']) {
            if (language === 'zh-Hans') {
                await navigateHash(page, '#/settings');
                await page.locator('input[value="English (en)"]').click();
                await page.getByRole('option', { name: '简体中文 (zh-Hans)' }).click();
            }
            await navigateHash(page, '#/');
            for (const width of [1280, 960]) {
                await page.setViewportSize({ height: 800, width });
                for (const name of [/^Next featured album$/, /^Scroll .+ right$/]) {
                    const button = page.getByRole('button', { name }).first();
                    await expect(button).toBeVisible();
                    const styles = await button.evaluate((el) => {
                        const line = getComputedStyle(el, '::before');
                        const group = getComputedStyle(el.parentElement!);
                        return [
                            group.display,
                            group.alignItems,
                            group.gap,
                            line.height,
                            line.borderLeftWidth,
                            line.pointerEvents,
                        ];
                    });
                    expect(styles).toEqual(['flex', 'center', '4px', '12px', '1px', 'none']);
                }
            }
        }
    });
}

for (const theme of ['defaultDark', 'defaultLight']) {
    for (const waveform of [false, true]) {
        test(`playback accent — ${theme}, ${waveform ? 'waveform' : 'sliders'}`, async ({
            page,
        }) => {
            const { appUrl, mockUrl } = readRuntimeConfig();
            const accent = theme === 'defaultDark' ? '#ff3366' : '#087b45';
            await setupDeterministicPage(page, { accent, theme, waveform });
            await loginToMockServer(page, appUrl, mockUrl);
            await startTrackPlayback(page, { pauseAfterStart: true });

            const primary = await page.evaluate(() => {
                const css = getComputedStyle(document.documentElement);
                const probe = document.createElement('span');
                probe.style.color = 'var(--theme-colors-primary)';
                document.body.appendChild(probe);
                const rgb = getComputedStyle(probe).color;
                probe.remove();
                return { hex: css.getPropertyValue('--theme-colors-primary').trim(), rgb };
            });
            expect(primary.hex).toMatch(/^#[a-f0-9]{6}$/i);
            await expect(page.locator('html')).toHaveAttribute('data-custom-accent', '');
            if (waveform) {
                const wave = page.getByTestId('native-playerbar-waveform');
                const fill = () =>
                    wave
                        .locator('canvas')
                        .last()
                        .evaluate(
                            (canvas: HTMLCanvasElement) => canvas.getContext('2d')?.fillStyle,
                        );
                const idle = await fill();
                await wave.hover();
                await expect.poll(fill).toBe(primary.hex);
                await page.evaluate(() =>
                    document.documentElement.style.setProperty('--theme-colors-primary', '#45b49a'),
                );
                await expect.poll(fill).toBe('#45b49a');
                await page.mouse.down();
                await page.mouse.move(5, 5);
                await expect.poll(fill).toBe('#45b49a');
                await page.mouse.up();
                await expect.poll(fill).toBe(idle);
                return;
            }
            for (const selector of ['[data-composited-seek]', '[data-volume-slider]']) {
                const control = page.locator(`#player-bar ${selector}`).first();
                const bar = control.locator('.mantine-Slider-bar');
                const idle = await bar.evaluate((el) => getComputedStyle(el).backgroundColor);
                expect(idle).not.toBe(primary.rgb);
                await control.locator('.mantine-Slider-track').hover();
                await expect(bar).toHaveCSS('background-color', primary.rgb);
                await page.mouse.down();
                await page.mouse.move(5, 5);
                await expect(bar).toHaveCSS('background-color', primary.rgb);
                await page.mouse.up();
                await expect(bar).toHaveCSS('background-color', idle);
            }
        });
    }
}

test('the playlist dialog keeps keyboard focus when the track menu exits', async ({ page }) => {
    const { appUrl, mockUrl } = readRuntimeConfig();
    await setupDeterministicPage(page, { viewport: { height: 640, width: 960 } });
    await loginToMockServer(page, appUrl, mockUrl);
    await navigateHash(page, '#/library/albums/al-1');
    const song = page.getByText('星降る夜の歌').first();
    await song.click();
    const selected = page
        .locator('[data-row-index][class*="row-selected"]')
        .filter({
            hasText: '星降る夜の歌',
        })
        .first();
    await expect(selected).toBeVisible();
    await expect(selected).toHaveAttribute('data-row-hovered', 'true');
    expect(
        await selected.evaluate((row) => {
            const css = getComputedStyle(row);
            return (
                css.getPropertyValue('--row-overlay-color') ===
                css.getPropertyValue('--theme-colors-row-selected')
            );
        }),
    ).toBe(true);
    const trigger = await page.locator(':focus').elementHandle();
    await song.click({ button: 'right' });
    await page
        .getByText(/^Add to playlist$/i)
        .first()
        .click();
    const dialog = page.getByRole('dialog');
    await expect(page.locator('[data-radix-menu-content]')).toHaveCount(0);
    await expect(dialog.getByRole('textbox')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect.poll(() => trigger?.evaluate((el) => el === document.activeElement)).toBe(true);
});
