// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { React?: typeof React }).React = React;

import { LiquidGlassBackdrop } from './liquid-glass-backdrop';

import { useAmbientBackdropStore } from '/@/renderer/store/ambient-backdrop.store';
import { animationProps, LIQUID_EASE } from '/@/shared/components/animations/animation-props';

const playerSongMock = vi.hoisted(() => ({
    current: null as null | { imageId?: null | string },
}));

vi.mock('/@/renderer/store', () => ({
    useFullScreenPlayerStore: (
        select?: (state: { expanded: boolean; visualizerExpanded: boolean }) => unknown,
    ) => {
        const state = { expanded: false, visualizerExpanded: false };
        return select ? select(state) : state;
    },
    usePlayerSong: () => playerSongMock.current,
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
        useAmbientBackdropStore.setState({ fallbackImageId: null });
        delete document.documentElement.dataset.liquidGlass;
        delete document.documentElement.dataset.liquidGlassHome;
    });

    afterEach(() => {
        cleanup();
    });

    it('mounts global dataset attributes, uses ambient fallback store, and cleans up on unmount', () => {
        useAmbientBackdropStore.setState({ fallbackImageId: 'album-cover-1' });

        const { container, unmount } = render(<LiquidGlassBackdrop />);

        expect(document.documentElement.dataset.liquidGlass).toBe('true');
        expect(document.documentElement.dataset.liquidGlassHome).toBe('true');
        expect(document.documentElement.style.getPropertyValue('--lg-ambient-accent')).toBe(
            '#38bdf8',
        );
        expect(container.innerHTML).toContain('https://example.test/album-cover-1');

        act(() => {
            useAmbientBackdropStore.getState().setFallbackImageId('album-cover-2');
        });

        unmount();
        expect(document.documentElement.dataset.liquidGlass).toBeUndefined();
        expect(document.documentElement.dataset.liquidGlassHome).toBeUndefined();
        expect(document.documentElement.style.getPropertyValue('--lg-ambient-accent')).toBe('');
    });

    it('prioritizes currently playing song cover over ambient fallback', () => {
        playerSongMock.current = { imageId: 'playing-song-9' };
        useAmbientBackdropStore.setState({ fallbackImageId: 'album-cover-1' });

        const { container } = render(<LiquidGlassBackdrop />);

        expect(container.innerHTML).toContain('https://example.test/playing-song-9');
    });

    it('does not mutate or clear global dataset attributes when rendered in embedded mode', () => {
        document.documentElement.dataset.liquidGlass = 'true';
        document.documentElement.dataset.liquidGlassHome = 'true';

        const { container, unmount } = render(<LiquidGlassBackdrop embedded />);
        expect(container.querySelector('[data-testid="liquid-glass-noise"]')).toBeTruthy();
        unmount();

        expect(document.documentElement.dataset.liquidGlass).toBe('true');
        expect(document.documentElement.dataset.liquidGlassHome).toBe('true');
    });

    it('renders monochrome noise dithering layer and derives ambient orbs without hardcoded purple/blue', () => {
        useAmbientBackdropStore.setState({ fallbackImageId: 'album-cover-1' });

        const { container } = render(<LiquidGlassBackdrop />);

        expect(container.querySelector('[data-testid="liquid-glass-noise"]')).toBeTruthy();
        expect(container.innerHTML).not.toContain('#8b5cf6');
        expect(container.innerHTML).not.toContain('#3b82f6');
    });

    it('enforces unified full-window backdrop, shadowless artwork cards, top-lit recess, and smooth sticky header CSS', () => {
        const rendererDir = resolve(process.cwd(), 'src/renderer');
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

        expect(globalCss).toContain('--lg-vibrancy-filter: blur(40px) saturate(180%);');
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
        expect(globalCss).toContain('--lg-glow-hover: radial-gradient(');
        expect(globalCss).toContain('--lg-surface-submenu:');
        expect(globalCss).toContain('rgb(16 18 22 / 96%)');
        expect(globalCss).toContain('.mantine-Menu-dropdown .mantine-Menu-dropdown');
        expect(globalCss).toContain('--os-size: 6px;');
        expect(globalCss).toContain('--os-padding-perpendicular: 2px;');
        expect(globalCss).toContain('--os-handle-border-radius: 0;');
        expect(globalCss).toContain('--lg-recess-shadow-hover: none;');
        expect(globalCss).toContain('--lg-filled-rest-shadow: none;');
        expect(globalCss).not.toContain('rgb(0 0 0 / 58%)');

        expect(backdropCss).toContain('filter: blur(80px) saturate(185%) brightness(0.84);');
        expect(backdropCss).toContain('transform: scale(1.75);');
        expect(backdropCss).not.toContain('brightness(0.48)');
        expect(backdropCss).toContain('background: rgb(14 16 20 / 56%);');
        expect(backdropCss).toContain('background: rgb(248 250 252 / 78%);');
        expect(backdropCss).toContain('opacity: 0.62;');
        expect(backdropCss).toContain("([data-mantine-color-scheme='light']) .hero-dot");
        expect(backdropCss).toContain('feTurbulence');
        expect(backdropCss).toContain('feColorMatrix');
        expect(backdropCss).toContain('opacity: 0.025;');

        expect(backdropCss).toContain('--lg-shadow-card: none;');
        expect(backdropCss).toContain('display: none;');
        expect(backdropCss).toContain('box-shadow: none;');
        expect(backdropCss).toContain('padding-left: 0.4rem;\n    overflow: visible;');
        expect(backdropCss).toContain('border-left-color: var(--genre-tint, var(--lg-divider));');
        expect(backdropCss).toContain(
            '.greeting-title-compact {\n    margin: 0;\n    font-size: clamp(1.6rem, 2.4cqi, 2.15rem);',
        );
        expect(backdropCss).toContain('animation-play-state: paused;');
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
        expect(pageHeaderCss).toContain(".container[data-sticky='true']::before");
        expect(pageHeaderCss).toContain('mask-image:');

        expect(leftControlsCss).toContain('background: var(--lg-cover-control-bg) !important;');
        expect(leftControlsCss).toContain('color: #fff !important;');
        expect(sidebarCss).toContain('.collapse-image-button');
        expect(sidebarCss).toContain('background: var(--lg-cover-control-bg) !important;');
        expect(backdropCss).toContain('background: var(--lg-cover-control-bg);');
        expect(tableImageCss).toContain('background: var(--lg-cover-control-bg) !important;');
        expect(tableCombinedCss).toContain('background: var(--lg-cover-control-bg) !important;');
        expect(detailImageCss).toContain('background: var(--lg-cover-control-bg) !important;');
        expect(libraryHeaderCss).toContain('background: var(--lg-cover-control-bg) !important;');
    });

    it('keeps LiquidGlassBackdrop mounted at app root and enables Liquid Glass from initial load', () => {
        const rendererDir = resolve(process.cwd(), 'src/renderer');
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
});
