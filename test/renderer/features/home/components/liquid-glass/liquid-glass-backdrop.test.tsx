// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { React?: typeof React }).React = React;

import * as ambientCanvas from '/@/renderer/features/home/components/liquid-glass/ambient-backdrop-canvas';
import { LiquidGlassBackdrop } from '/@/renderer/features/home/components/liquid-glass/liquid-glass-backdrop';
import styles from '/@/renderer/features/home/components/liquid-glass/liquid-glass.module.css';
import * as preblurModule from '/@/renderer/features/home/components/liquid-glass/preblur-artwork';
import {
    isDefaultPlaceholderImageUrl,
    useAmbientBackdropStore,
} from '/@/renderer/store/ambient-backdrop.store';
import { animationProps, LIQUID_EASE } from '/@/shared/components/animations/animation-props';
import { LibraryItem } from '/@/shared/types/domain-types';

const fullScreenMock = vi.hoisted(() => ({
    expanded: false,
}));

const playerSongMock = vi.hoisted(() => ({
    current: null as null | { imageId?: null | string },
    status: 'playing' as string,
}));

vi.mock('/@/renderer/store', () => ({
    useFullScreenPlayerStore: (select?: (state: { expanded: boolean }) => unknown) => {
        return select ? select(fullScreenMock) : fullScreenMock;
    },
    usePlayerSong: () => playerSongMock.current,
    usePlayerStatus: () => playerSongMock.status,
}));

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    useItemImageUrl: ({ id }: { id?: string }) => (id ? `https://example.test/${id}` : undefined),
}));

vi.mock('/@/renderer/hooks', () => ({
    useFastAverageColor: () => ({ background: '#38bdf8', colorId: 'test', isLight: false }),
}));

describe('Global LiquidGlassBackdrop & Fluid Motion', () => {
    beforeEach(() => {
        playerSongMock.current = null;
        playerSongMock.status = 'playing';
        fullScreenMock.expanded = false;
        useAmbientBackdropStore.setState({ detailOverride: null, fallbackImageId: null });
        delete document.documentElement.dataset.liquidGlass;
        delete document.documentElement.dataset.liquidGlassHome;
        delete document.documentElement.dataset.liquidGlassFullscreen;
    });

    afterEach(() => {
        cleanup();
    });

    it.each([true, false])(
        'renders vignette without specular highlight or pointermove listener when canvas support is %s',
        (isSupported) => {
            const setState = vi.fn();
            const addEventListenerSpy = vi.spyOn(window, 'addEventListener');
            const renderer = vi
                .spyOn(ambientCanvas, 'createAmbientBackdropRenderer')
                .mockReturnValue({
                    dispose: vi.fn(),
                    isSupported,
                    setState,
                });
            try {
                const { container } = render(<LiquidGlassBackdrop />);
                const backdrop = container.firstElementChild!;
                expect(backdrop.querySelector('canvas')?.style.display).toBe(
                    isSupported ? '' : 'none',
                );
                expect(backdrop.lastElementChild?.className).toBe(styles.backdropVignette);
                expect(backdrop.querySelector(`.${styles.backdropSpecular}`)).toBeNull();
                expect(
                    addEventListenerSpy.mock.calls.filter(([event]) => event === 'pointermove'),
                ).toHaveLength(0);
            } finally {
                addEventListenerSpy.mockRestore();
                renderer.mockRestore();
            }
        },
    );

    it('sets animateFlow to false in normal browse mode and true in fullscreen or embedded mode', () => {
        const setState = vi.fn();
        const renderer = vi.spyOn(ambientCanvas, 'createAmbientBackdropRenderer').mockReturnValue({
            dispose: vi.fn(),
            isSupported: true,
            setState,
        });
        try {
            const normal = render(<LiquidGlassBackdrop />);
            expect(setState).toHaveBeenCalledWith(expect.objectContaining({ animateFlow: false }));
            normal.unmount();

            setState.mockClear();
            fullScreenMock.expanded = true;
            const fullscreen = render(<LiquidGlassBackdrop />);
            expect(setState).toHaveBeenCalledWith(expect.objectContaining({ animateFlow: true }));
            fullscreen.unmount();

            setState.mockClear();
            fullScreenMock.expanded = false;
            const embedded = render(<LiquidGlassBackdrop embedded />);
            expect(setState).toHaveBeenCalledWith(expect.objectContaining({ animateFlow: true }));
            embedded.unmount();
        } finally {
            renderer.mockRestore();
        }
    });

    it('mounts global dataset attributes, uses ambient fallback store, and cleans up on unmount', () => {
        useAmbientBackdropStore.setState({ fallbackImageId: 'album-cover-1' });

        const { container, unmount } = render(<LiquidGlassBackdrop />);

        expect(document.documentElement.dataset.liquidGlass).toBe('true');
        expect(document.documentElement.dataset.liquidGlassHome).toBe('true');
        expect(document.documentElement.style.getPropertyValue('--lg-ambient-accent')).toBe(
            '#38bdf8',
        );
        expect(document.documentElement.style.getPropertyValue('--lg-theme-accent-dark')).toMatch(
            /^#[0-9a-f]{6}$/,
        );
        expect(document.documentElement.style.getPropertyValue('--lg-theme-accent-light')).toMatch(
            /^#[0-9a-f]{6}$/,
        );
        expect(container.innerHTML).toContain('https://example.test/album-cover-1');

        act(() => {
            useAmbientBackdropStore.getState().setFallbackImageId('album-cover-2');
        });

        unmount();
        expect(document.documentElement.dataset.liquidGlass).toBeUndefined();
        expect(document.documentElement.dataset.liquidGlassHome).toBeUndefined();
        expect(document.documentElement.style.getPropertyValue('--lg-ambient-accent')).toBe('');
        expect(document.documentElement.style.getPropertyValue('--lg-theme-accent-dark')).toBe('');
        expect(document.documentElement.style.getPropertyValue('--lg-theme-accent-light')).toBe('');
    });

    it('prioritizes currently playing song cover over ambient fallback', () => {
        playerSongMock.current = { imageId: 'playing-song-9' };
        useAmbientBackdropStore.setState({ fallbackImageId: 'album-cover-1' });

        const { container } = render(<LiquidGlassBackdrop />);

        expect(container.innerHTML).toContain('https://example.test/playing-song-9');
    });

    it('prioritizes detailOverride over playing song and fallback in normal view, ignores it in fullscreen/embedded mode', () => {
        playerSongMock.current = { imageId: 'playing-song-9' };
        useAmbientBackdropStore.setState({
            detailOverride: {
                imageId: 'detail-artist-7',
                itemType: LibraryItem.ALBUM_ARTIST,
            },
            fallbackImageId: 'album-cover-1',
        });

        const normal = render(<LiquidGlassBackdrop />);
        expect(normal.container.innerHTML).toContain('https://example.test/detail-artist-7');
        normal.unmount();

        fullScreenMock.expanded = true;
        const fullscreen = render(<LiquidGlassBackdrop />);
        expect(fullscreen.container.innerHTML).toContain('https://example.test/playing-song-9');
        expect(fullscreen.container.innerHTML).not.toContain('detail-artist-7');
        fullscreen.unmount();

        fullScreenMock.expanded = false;
        const embedded = render(<LiquidGlassBackdrop embedded />);
        expect(embedded.container.innerHTML).toContain('https://example.test/playing-song-9');
        expect(embedded.container.innerHTML).not.toContain('detail-artist-7');
    });

    it('detects default placeholder image URLs', () => {
        expect(isDefaultPlaceholderImageUrl(null)).toBe(true);
        expect(isDefaultPlaceholderImageUrl('')).toBe(true);
        expect(
            isDefaultPlaceholderImageUrl(
                'https://lastfm.test/2a96cbd8b46e442fc41c2b86b821562f.png',
            ),
        ).toBe(true);
        expect(isDefaultPlaceholderImageUrl('https://example.test/default-artist.png')).toBe(true);
        expect(isDefaultPlaceholderImageUrl('https://example.test/cover/ar-1.jpg')).toBe(false);
    });

    it('does not mutate or clear global dataset attributes when rendered in embedded mode', () => {
        document.documentElement.dataset.liquidGlass = 'true';
        document.documentElement.dataset.liquidGlassHome = 'true';

        const { container, unmount } = render(<LiquidGlassBackdrop embedded />);
        expect(container.querySelector('[data-testid="liquid-glass-noise"]')).toBeNull();
        unmount();

        expect(document.documentElement.dataset.liquidGlass).toBe('true');
        expect(document.documentElement.dataset.liquidGlassHome).toBe('true');
    });

    it('renders without full-viewport noise overlay and derives ambient orbs without hardcoded purple/blue', () => {
        useAmbientBackdropStore.setState({ fallbackImageId: 'album-cover-1' });

        const { container } = render(<LiquidGlassBackdrop />);

        expect(container.querySelector('[data-testid="liquid-glass-noise"]')).toBeNull();
        const canvasEl = container.querySelector('canvas');
        expect(canvasEl).toBeTruthy();
        expect(canvasEl?.style.display).toBe('none');
        expect(container.innerHTML).not.toContain('#8b5cf6');
        expect(container.innerHTML).not.toContain('#3b82f6');
    });

    it('enforces unified full-window backdrop, shadowless artwork cards, top-lit recess, and smooth sticky header CSS', () => {
        const rendererDir = resolve(process.cwd(), 'frontend/renderer');
        const globalCss = readFileSync(
            resolve(rendererDir, 'styles/liquid-glass-global.css'),
            'utf8',
        );
        const backdropCss = readFileSync(
            resolve(rendererDir, 'features/home/components/liquid-glass/liquid-glass.module.css'),
            'utf8',
        );
        const leftSidebarCss = readFileSync(
            resolve(rendererDir, 'layouts/default-layout/left-sidebar.module.css'),
            'utf8',
        );
        const rightSidebarCss = readFileSync(
            resolve(rendererDir, 'layouts/default-layout/right-sidebar.module.css'),
            'utf8',
        );
        const playerBarCss = readFileSync(
            resolve(rendererDir, 'layouts/default-layout/player-bar.module.css'),
            'utf8',
        );
        const windowBarCss = readFileSync(
            resolve(rendererDir, 'layouts/window-bar.module.css'),
            'utf8',
        );
        const libraryHeaderCss = readFileSync(
            resolve(rendererDir, 'features/shared/components/library-header.module.css'),
            'utf8',
        );
        const pageHeaderCss = readFileSync(
            resolve(rendererDir, 'components/page-header/page-header.module.css'),
            'utf8',
        );
        const leftControlsCss = readFileSync(
            resolve(rendererDir, 'features/player/components/left-controls.module.css'),
            'utf8',
        );
        const sidebarCss = readFileSync(
            resolve(rendererDir, 'features/sidebar/components/sidebar.module.css'),
            'utf8',
        );
        const tableImageCss = readFileSync(
            resolve(
                rendererDir,
                'components/item-list/item-table-list/columns/image-column.module.css',
            ),
            'utf8',
        );
        const tableCombinedCss = readFileSync(
            resolve(
                rendererDir,
                'components/item-list/item-table-list/columns/title-combined-column.module.css',
            ),
            'utf8',
        );
        const detailImageCss = readFileSync(
            resolve(
                rendererDir,
                'components/item-list/item-detail-list/columns/image-column.module.css',
            ),
            'utf8',
        );
        const inlineSearchTsx = readFileSync(
            resolve(rendererDir, 'features/sidebar/components/inline-sidebar-search.tsx'),
            'utf8',
        );
        const searchInputTsx = readFileSync(
            resolve(rendererDir, 'features/shared/components/search-input.tsx'),
            'utf8',
        );
        const commandPaletteTsx = readFileSync(
            resolve(rendererDir, 'features/search/components/command-palette.tsx'),
            'utf8',
        );

        expect(globalCss).toContain('--lg-vibrancy-filter: blur(20px) saturate(180%);');
        expect(globalCss).toContain('--lg-sidebar-bg: transparent;');
        expect(globalCss).toContain('--lg-bar-bg: transparent;');
        expect(globalCss).toContain('--lg-border-hairline: rgb(255 255 255 / 10%);');
        expect(globalCss).toContain('--lg-cover-control-bg: rgb(14 16 20 / 68%);');
        expect(globalCss).toContain('--lg-ink-muted: rgb(255 255 255 / 78%);');
        expect(globalCss).toContain('--mantine-color-dimmed: var(--lg-ink-muted);');
        expect(globalCss).toContain('--mantine-color-placeholder: var(--lg-ink-subtle);');
        expect(globalCss).toContain('::placeholder');
        expect(globalCss).toContain(':is(a, button, select, [tabindex]):focus-visible');
        expect(globalCss).toContain("[data-search-input='true']");
        expect(globalCss).toContain('border-bottom: 1px solid var(--lg-border-hairline);');
        expect(globalCss).toContain(
            'border-bottom: 1px solid var(--lg-border-hairline) !important;',
        );
        expect(globalCss).toContain('input[cmdk-input]');
        expect(globalCss).toContain('prefers-contrast: more');

        expect(inlineSearchTsx).toContain('data-search-input="true"');
        expect(searchInputTsx).toContain('data-search-input="true"');
        expect(commandPaletteTsx).toContain('data-search-input="true"');
        expect(globalCss).toContain('--lg-glow-hover: var(--theme-colors-row-hover);');
        expect(globalCss).toContain('--lg-surface-submenu:');
        expect(globalCss).toContain('rgb(16 18 22 / 96%)');
        expect(globalCss).toContain('.mantine-Menu-dropdown .mantine-Menu-dropdown');
        expect(globalCss).toContain('--os-size: 6px;');
        expect(globalCss).toContain('--os-padding-perpendicular: 2px;');
        expect(globalCss).toContain('--os-handle-border-radius: 0;');
        expect(globalCss).toContain('--lg-recess-shadow-hover: none;');
        expect(globalCss).toContain('--lg-filled-filter: blur(16px) saturate(180%);');
        expect(globalCss).toContain('--lg-filled-border: transparent;');
        expect(globalCss).toContain('--lg-cover-control-border: transparent;');
        expect(globalCss).toContain('--lg-filled-rest-shadow: none;');
        expect(globalCss).not.toContain('rgb(0 0 0 / 58%)');

        expect(backdropCss).toContain('filter: blur(48px) saturate(185%) brightness(0.84);');
        expect(backdropCss).toContain('transform: scale(1.35);');
        expect(backdropCss).toContain(".backdrop-artwork[data-preblurred='true']");
        expect(backdropCss).toContain('filter: none;');
        expect(backdropCss).toContain('transform: scale(1.06);');
        expect(backdropCss).toContain('will-change: auto;');
        expect(backdropCss).toContain('transform: translate3d(0, 0, 0) scale(4);');
        expect(backdropCss).not.toContain('brightness(0.48)');
        expect(backdropCss).toContain('background: rgb(0 0 0 / 73%);');
        expect(backdropCss).toContain('background: rgb(255 255 255 / 84%);');
        expect(backdropCss).toContain('--lg-backdrop-vignette-bg: rgb(8 10 16 / 78%);');
        expect(backdropCss).toContain('background: rgb(255 255 255 / 92%);');
        expect(backdropCss).toContain('filter: blur(48px) saturate(165%) brightness(1.12);');
        expect(backdropCss).toContain('opacity: 0.58;');
        expect(backdropCss).not.toContain('.backdrop-specular');
        expect(backdropCss).not.toContain('saturate(180%) brightness(1.06)');
        expect(backdropCss).toContain(':not(.backdrop-layer-embedded)');
        expect(backdropCss).not.toContain(
            ":not([data-fullscreen='true'], .backdrop-layer-embedded)",
        );
        expect(globalCss).not.toContain("[data-liquid-glass-fullscreen='true']");
        expect(globalCss).toContain('--lg-rim-highlight: inset 0 1px 0 rgb(255 255 255 / 85%);');
        expect(globalCss).toContain('rgb(255 255 255 / 38%)');
        expect(globalCss).toContain('rgb(255 255 255 / 52%)');
        expect(globalCss).toContain('rgb(255 255 255 / 88%)');
        expect(globalCss).toContain('rgb(255 255 255 / 95%)');
        expect(globalCss).toContain('--lg-border-hairline: rgb(15 23 42 / 9%);');
        expect(globalCss).toContain('--lg-ink-muted: rgb(15 23 42 / 74%);');
        expect(globalCss).toContain('--lg-ink-subtle: rgb(15 23 42 / 58%);');
        expect(backdropCss).toContain('opacity: 0.62;');
        expect(backdropCss).toContain("([data-mantine-color-scheme='light']) .hero-dot");
        expect(backdropCss).toContain('.backdrop-noise');
        expect(backdropCss).not.toContain('feTurbulence');
        expect(backdropCss).not.toContain('will-change: transform, opacity;');
        expect(backdropCss).toContain('opacity: 0.012;');

        expect(backdropCss).toContain('--lg-shadow-card: none;');
        expect(backdropCss).toContain('display: none;');
        expect(backdropCss).toContain('box-shadow: none;');
        expect(backdropCss).toContain('padding-left: 0.4rem;\n    overflow: visible;');
        expect(backdropCss).toContain('border-left-color: var(--genre-tint, var(--lg-divider));');
        expect(backdropCss).toContain(
            '.greeting-title-compact {\n    margin: 0;\n    font-size: clamp(1.6rem, 2.4cqi, 2.15rem);',
        );
        expect(backdropCss).toContain('animation-play-state: paused;');
        expect(backdropCss).toContain('radial-gradient(');
        expect(backdropCss).not.toContain('filter: blur(120px)');
        expect(libraryHeaderCss).toContain('filter: none;');

        expect(leftSidebarCss).toContain('background: transparent;');
        expect(leftSidebarCss).toContain('border-radius: 0 !important;');
        expect(leftSidebarCss).not.toContain('backdrop-filter:');
        expect(rightSidebarCss).toContain('background: transparent;');
        expect(rightSidebarCss).not.toContain('backdrop-filter:');
        expect(playerBarCss).toContain('background: transparent;');
        expect(playerBarCss).not.toContain('backdrop-filter:');
        expect(windowBarCss).toContain('background: transparent;');
        expect(windowBarCss).not.toContain('backdrop-filter:');

        expect(pageHeaderCss).toContain('translate3d(0, -6px, 0)');
        expect(pageHeaderCss).toContain('rgb(255 255 255 / 72%) 0%');
        expect(pageHeaderCss).toContain('rgb(255 255 255 / 28%) 68%');
        expect(pageHeaderCss).toContain(".container[data-sticky='true']::before");
        expect(pageHeaderCss).toContain('mask-image:');

        expect(leftControlsCss).toContain('background: var(--lg-cover-control-bg) !important;');
        expect(leftControlsCss).toContain('color: #fff !important;');
        expect(sidebarCss).toContain('.collapse-image-button');
        expect(sidebarCss).toContain('background: var(--lg-cover-control-bg) !important;');
        expect(backdropCss).toContain('background: var(--lg-filled-bg);');
        expect(tableImageCss).toContain('.play-button-overlay');
        expect(tableImageCss).not.toContain('var(--lg-cover-control-bg)');
        expect(tableCombinedCss).toContain('.play-button-overlay');
        expect(tableCombinedCss).not.toContain('var(--lg-cover-control-bg)');
        expect(detailImageCss).toContain('.play-button-overlay');
        expect(detailImageCss).not.toContain('var(--lg-cover-control-bg)');
        expect(libraryHeaderCss).toContain('background: var(--lg-cover-control-bg) !important;');
    });

    it('keeps LiquidGlassBackdrop mounted at app root and enables Liquid Glass from initial load', () => {
        const rendererDir = resolve(process.cwd(), 'frontend/renderer');
        const appTsx = readFileSync(resolve(rendererDir, 'app.tsx'), 'utf8');
        const defaultLayoutTsx = readFileSync(
            resolve(rendererDir, 'layouts/default-layout.tsx'),
            'utf8',
        );
        const mobileLayoutTsx = readFileSync(
            resolve(rendererDir, 'layouts/mobile-layout/mobile-layout.tsx'),
            'utf8',
        );
        const indexHtml = readFileSync(resolve(rendererDir, 'index.html'), 'utf8');
        const authOutletTsx = readFileSync(
            resolve(rendererDir, 'layouts/authentication-outlet.tsx'),
            'utf8',
        );

        expect(appTsx).toContain('<LiquidGlassBackdrop />');
        expect(defaultLayoutTsx).not.toContain('LiquidGlassBackdrop');
        expect(mobileLayoutTsx).not.toContain('LiquidGlassBackdrop');
        expect(indexHtml).toContain('data-liquid-glass="true"');
        expect(indexHtml).toContain('data-liquid-glass-home="true"');
        expect(indexHtml).not.toContain('background-color: #000');
        expect(authOutletTsx).toContain('zIndex: 1');
    });

    it('exports low-fragmentation fluid motion presets', () => {
        expect(LIQUID_EASE).toEqual([0.22, 1, 0.36, 1]);
        expect((animationProps.fadeInUp.variants?.hidden as { y?: number })?.y).toBeLessThanOrEqual(
            16,
        );
        expect(
            (animationProps.slideInRight.variants?.hidden as { x?: number })?.x,
        ).toBeLessThanOrEqual(16);
    });

    it('keeps global backdrop active with data-fullscreen when fullscreen player is expanded', () => {
        fullScreenMock.expanded = true;
        const { container: globalContainer, rerender, unmount } = render(<LiquidGlassBackdrop />);
        expect(globalContainer.firstElementChild?.getAttribute('data-paused')).toBeNull();
        expect(globalContainer.firstElementChild?.getAttribute('data-fullscreen')).toBe('true');
        expect(globalContainer.firstElementChild?.getAttribute('data-hidden-backdrop')).toBeNull();
        expect(document.documentElement.dataset.liquidGlassFullscreen).toBe('true');

        const { container: embeddedContainer } = render(<LiquidGlassBackdrop embedded />);
        expect(embeddedContainer.firstElementChild?.getAttribute('data-paused')).toBeNull();

        fullScreenMock.expanded = false;
        rerender(<LiquidGlassBackdrop />);
        expect(document.documentElement.dataset.liquidGlassFullscreen).toBeUndefined();

        fullScreenMock.expanded = true;
        rerender(<LiquidGlassBackdrop />);
        expect(document.documentElement.dataset.liquidGlassFullscreen).toBe('true');
        unmount();
        expect(document.documentElement.dataset.liquidGlassFullscreen).toBeUndefined();
    });

    it('merges fullscreen backdrop into AppShell and uses translate3d instead of width transitions', () => {
        const fullscreenTsx = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/player/components/full-screen-player.tsx',
            ),
            'utf8',
        );
        const fullscreenCss = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/player/components/full-screen-player.module.css',
            ),
            'utf8',
        );
        expect(fullscreenTsx).not.toContain('<LiquidGlassBackdrop');
        expect(fullscreenCss).toContain('translate3d(50%, 0, 0)');
        expect(fullscreenCss).not.toContain('transition: width');
    });

    it('applies data-preblurred="true" when preblurArtwork resolves and falls back when it returns null', async () => {
        playerSongMock.current = { imageId: 'song-preblur-1' };
        const spy = vi
            .spyOn(preblurModule, 'preblurArtwork')
            .mockResolvedValueOnce('data:image/webp;base64,preblurred');

        const { container, unmount } = render(<LiquidGlassBackdrop />);

        await act(async () => {
            await Promise.resolve();
        });

        const preblurredEl = container.querySelector('[data-preblurred="true"]');
        expect(preblurredEl).toBeTruthy();
        expect(preblurredEl?.getAttribute('style')).toContain('data:image/webp;base64,preblurred');
        unmount();

        spy.mockResolvedValueOnce(null);
        const { container: fallbackContainer } = render(<LiquidGlassBackdrop />);
        await act(async () => {
            await Promise.resolve();
        });
        expect(fallbackContainer.querySelector('[data-preblurred="true"]')).toBeNull();
        expect(fallbackContainer.innerHTML).toContain('https://example.test/song-preblur-1');
        spy.mockRestore();
    });

    it('unifies SegmentedControl, Combobox options, Sliders, EQ, and Settings alignment under Liquid Glass hairline grammar', () => {
        const globalCss = readFileSync(
            resolve(process.cwd(), 'frontend/renderer/styles/liquid-glass-global.css'),
            'utf8',
        );
        const segmentedTsx = readFileSync(
            resolve(
                process.cwd(),
                'frontend/shared/components/segmented-control/segmented-control.tsx',
            ),
            'utf8',
        );
        const segmentedCss = readFileSync(
            resolve(
                process.cwd(),
                'frontend/shared/components/segmented-control/segmented-control.module.css',
            ),
            'utf8',
        );
        const settingsSectionCss = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/settings/components/settings-section.module.css',
            ),
            'utf8',
        );
        const settingsOptionCss = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/settings/components/settings-option.module.css',
            ),
            'utf8',
        );
        const eqSettingsTsx = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/settings/components/playback/eq-settings.tsx',
            ),
            'utf8',
        );

        expect(globalCss).toContain('--lg-radius-xs: 6px;');
        expect(globalCss).toContain('--theme-radius-lg: var(--lg-radius-lg);');
        expect(globalCss).toContain('--lg-slider-track-bg:');
        expect(globalCss).toContain('.mantine-SegmentedControl-root');
        expect(globalCss).toContain(
            'border-bottom: 1px solid var(--lg-border-hairline) !important;',
        );
        expect(globalCss).toContain('border-left: 1px solid var(--lg-divider-line);');
        expect(globalCss).toContain(
            'box-shadow: inset 0 -2px 0 var(--lg-theme-accent) !important;',
        );
        expect(globalCss).toContain('.mantine-Combobox-option:hover');
        expect(globalCss).toContain('.mantine-Slider-bar');

        expect(segmentedTsx).toContain('data-size={size}');
        expect(segmentedTsx).toContain('cubic-bezier(0.22, 1, 0.36, 1)');
        expect(segmentedCss).not.toContain('display: none');
        expect(segmentedCss).not.toContain('--lg-segmented-padding');

        expect(settingsSectionCss).toContain('container-type: inline-size;');
        expect(settingsOptionCss).toContain('--lg-settings-control-width, 280px');
        expect(settingsOptionCss).toContain('var(--lg-divider-line');

        expect(eqSettingsTsx).toContain('--lg-slider-bar-bg');
        expect(eqSettingsTsx).not.toContain('--mantine-color-blue-filled');

        const modalTsx = readFileSync(
            resolve(process.cwd(), 'frontend/shared/components/modal/modal.tsx'),
            'utf8',
        );
        const settingsSectionTsx = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/settings/components/settings-section.tsx',
            ),
            'utf8',
        );
        const codeCss = readFileSync(
            resolve(process.cwd(), 'frontend/shared/components/code/code.module.css'),
            'utf8',
        );
        const stylesSettingsTsx = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/settings/components/advanced/styles-settings.tsx',
            ),
            'utf8',
        );
        const artResSettingsTsx = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/settings/components/general/art-resolution-settings.tsx',
            ),
            'utf8',
        );
        const pathSettingsTsx = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/settings/components/general/path-settings.tsx',
            ),
            'utf8',
        );
        const hotkeySettingsTsx = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/settings/components/hotkeys/hotkey-manager-settings.tsx',
            ),
            'utf8',
        );
        const listConfigCss = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/shared/components/list-config-menu.module.css',
            ),
            'utf8',
        );

        expect(modalTsx).not.toContain('scrollAreaComponent');
        expect(settingsSectionTsx).not.toContain('px="xl"');
        expect(settingsOptionCss).toContain('--lg-settings-number-width, 120px');
        expect(settingsOptionCss).toContain('.mantine-Button-root + .mantine-Button-root');
        expect(codeCss).toContain('border-left: 2px solid');
        expect(codeCss).toContain('border-radius: 0;');
        expect(globalCss).toContain('.mantine-Code-root');
        expect(globalCss).toContain('.mantine-Kbd-root');
        expect(globalCss).toContain('.mantine-Pagination-control');
        expect(globalCss).toContain('.mantine-Dialog-root');
        expect(globalCss).toContain('.mantine-Autocomplete-input');
        expect(stylesSettingsTsx).toContain('<SettingsSection');
        expect(artResSettingsTsx).toContain('<SettingsSection');
        expect(pathSettingsTsx).toContain('<SettingsSection');
        expect(hotkeySettingsTsx).not.toContain('withColumnBorders');
        expect(hotkeySettingsTsx).not.toContain('1px dashed red');
        expect(listConfigCss).toContain('vertical-align: middle;');
        expect(listConfigCss).not.toContain('vertical-align: center');
    });
});
