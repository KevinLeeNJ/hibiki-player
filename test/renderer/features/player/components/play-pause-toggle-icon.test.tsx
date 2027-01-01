// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { React?: typeof React }).React = React;

import { PlayPauseToggleIcon } from '/@/renderer/features/player/components/play-pause-toggle-icon';
import { MainPlayButton } from '/@/renderer/features/player/components/player-button';
import { PlaybackSelectors } from '/@/shared/constants/playback-selectors';

const readRepoFile = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

const renderWithMantine = (ui: React.ReactElement) =>
    render(<MantineProvider>{ui}</MantineProvider>);

describe('PlayPauseToggleIcon & UI polish (wet-rabbit-81, long-press, recess, hover)', () => {
    beforeEach(() => {
        Object.defineProperty(window, 'matchMedia', {
            configurable: true,
            value: (query: string) => ({
                addEventListener: vi.fn(),
                addListener: vi.fn(),
                dispatchEvent: vi.fn(),
                matches: false,
                media: query,
                onchange: null,
                removeEventListener: vi.fn(),
                removeListener: vi.fn(),
            }),
            writable: true,
        });
    });

    afterEach(cleanup);

    it('renders checkbox state synced with isPaused inside PlayPauseToggleIcon', () => {
        const { container, rerender } = render(<PlayPauseToggleIcon isPaused />);
        const getCheckbox = () =>
            container.querySelector('input[type="checkbox"]') as HTMLInputElement;

        expect(getCheckbox().checked).toBe(false);
        expect(container.querySelectorAll('svg')).toHaveLength(2);

        rerender(<PlayPauseToggleIcon isPaused={false} />);
        expect(getCheckbox().checked).toBe(true);
    });

    it('wires PlayPauseToggleIcon into MainPlayButton and preserves playback selectors and click', () => {
        const handleClick = vi.fn();
        const { rerender } = renderWithMantine(<MainPlayButton isPaused onClick={handleClick} />);

        const button = screen.getByRole('button');
        expect(button.className).toContain(PlaybackSelectors.playerStatePaused);
        expect((button.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(
            false,
        );

        fireEvent.click(button);
        expect(handleClick).toHaveBeenCalledTimes(1);

        rerender(
            <MantineProvider>
                <MainPlayButton isPaused={false} onClick={handleClick} />
            </MantineProvider>,
        );
        expect(button.className).toContain(PlaybackSelectors.playerStatePlaying);
        expect((button.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(
            true,
        );
    });

    it('retains Uiverse.io catraco/wet-rabbit-81 credit header', () => {
        const credit = 'From Uiverse.io by catraco - https://uiverse.io/catraco/wet-rabbit-81';
        const license = 'MIT License, Copyright (c) catraco, catraco (Catraco), catraco (Catraco)';

        const tsx = readRepoFile(
            'frontend/renderer/features/player/components/play-pause-toggle-icon.tsx',
        );
        const css = readRepoFile(
            'frontend/renderer/features/player/components/play-pause-toggle-icon.module.css',
        );

        expect(tsx).toContain(credit);
        expect(tsx).toContain(license);
        expect(css).toContain(credit);
        expect(css).toContain(license);
    });

    it('prevents .main svg from overriding play/pause toggle visibility', () => {
        const iconCss = readRepoFile(
            'frontend/renderer/features/player/components/play-pause-toggle-icon.module.css',
        );
        const buttonCss = readRepoFile(
            'frontend/renderer/features/player/components/player-button.module.css',
        );

        expect(iconCss).toMatch(/\.container \.pause\s*\{[^}]*display:\s*none;/);
        expect(iconCss).toMatch(/\.container \.input:checked ~ \.play\s*\{[^}]*display:\s*none;/);
        expect(iconCss).not.toContain('translateX(0.08em)');
        expect(iconCss).toContain('transform: translateX(-0.06em);');
        expect(buttonCss).toContain('color: var(--ink);');
        expect(buttonCss).toContain('backdrop-filter: var(--filled-filter');
        const mainBlock = buttonCss.match(/\.main\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
        expect(mainBlock).not.toContain('display: flex;');
    });

    it('fixes light-mode hold-to-shuffle feedback, button/nav text hover, flat row hover, and carousel clipping', () => {
        const tokensCss = readRepoFile('frontend/shared/styles/tokens.css');
        const buttonCss = readRepoFile('frontend/shared/components/button/button.module.css');
        const accordionCss = readRepoFile(
            'frontend/shared/components/accordion/accordion.module.css',
        );
        const segmentedCss = readRepoFile(
            'frontend/shared/components/segmented-control/segmented-control.module.css',
        );
        const paginationCss = readRepoFile(
            'frontend/shared/components/pagination/pagination.module.css',
        );
        const popoverCss = readRepoFile('frontend/shared/components/popover/popover.module.css');
        const liquidGlassCss = readRepoFile(
            'frontend/renderer/features/home/components/liquid-glass/liquid-glass.module.css',
        );
        const playButtonCss = readRepoFile(
            'frontend/renderer/features/shared/components/play-button.module.css',
        );
        const settingRowCss = readRepoFile(
            'frontend/renderer/features/settings/components/primitives/setting-row.module.css',
        );
        const actionBarCss = readRepoFile(
            'frontend/renderer/features/sidebar/components/action-bar.module.css',
        );
        const sidebarItemCss = readRepoFile(
            'frontend/renderer/features/sidebar/components/sidebar-item.module.css',
        );
        const sidebarPlaylistCss = readRepoFile(
            'frontend/renderer/features/sidebar/components/sidebar-playlist-list.module.css',
        );
        const gridCarouselCss = readRepoFile(
            'frontend/renderer/components/grid-carousel/grid-carousel.module.css',
        );
        const textCss = readRepoFile('frontend/shared/components/text/text.module.css');
        const textTitleCss = readRepoFile(
            'frontend/shared/components/text-title/text-title.module.css',
        );

        expect(tokensCss).toContain('--long-press-fill:');
        expect(tokensCss).toContain('--cover-long-press-fill:');
        expect(tokensCss).toContain('--link-hover: var(--accent);');
        expect(buttonCss).not.toContain('stroke-width: 2.35;');
        expect(buttonCss).not.toContain('translateY(1px)');
        expect(buttonCss).toContain('height: 1.5px;');
        expect(segmentedCss).toContain('height: 1.5px;');
        expect(paginationCss).toContain("[data-active='true']");
        expect(paginationCss).toContain('box-shadow: inset 0 -2px 0 var(--accent);');
        expect(accordionCss).not.toContain('.mantine-Accordion-control:hover svg');
        expect(accordionCss).toContain(':global(.mantine-Accordion-control):not(');
        expect(popoverCss).toContain('background: var(--theme-colors-row-hover);');

        expect(sidebarItemCss).toContain('color: var(--link-hover);');
        expect(sidebarItemCss).toContain('width: 2.5px;');
        expect(sidebarItemCss).toContain('inset: 8px auto 8px 2px;');
        expect(sidebarItemCss).toContain('var(--surface-hover');
        expect(sidebarItemCss).toContain(".mantine-Button-root[data-variant='subtle']");
        expect(sidebarItemCss).toContain('.link:global(.mantine-Button-root)::after');
        expect(sidebarItemCss).not.toContain('.link:hover::before');
        expect(sidebarItemCss).not.toContain('stroke-width: 2.35;');
        expect(sidebarItemCss).not.toContain('font-weight: 700;');
        expect(sidebarPlaylistCss).toContain('var(--surface-hover');

        expect(gridCarouselCss).toContain('padding: 6px 4px;');
        expect(gridCarouselCss).toContain('margin: -6px -4px;');

        expect(liquidGlassCss).toContain('.glass-orb:not(.hero-play-primary)');
        expect(liquidGlassCss).not.toContain('.genre-pill:hover .genre-play-orb');
        expect(liquidGlassCss).toContain('.genre-play-orb:hover');
        expect(liquidGlassCss).toContain('var(--long-press-fill');
        expect(liquidGlassCss).toContain('--link-hover');

        expect(playButtonCss).toContain('isolation: isolate;');
        expect(playButtonCss).toContain('var(--long-press-fill)');
        expect(playButtonCss).toContain("[data-play-icon='true'] svg");
        expect(playButtonCss).toContain(
            ".text-button[data-play-icon='true']:global(.mantine-ActionIcon-root[data-variant]) svg",
        );
        expect(playButtonCss).not.toContain('translateX(0.08em)');
        expect(playButtonCss).not.toContain('backdrop-filter:');
        expect(liquidGlassCss).toContain('backdrop-filter: var(--filled-filter');

        expect(settingRowCss).toMatch(/\.control\s*\{[^}]*gap: var\(--theme-spacing-sm\);/);
        expect(actionBarCss).toContain('.divider:has(+ button:hover)');

        expect(textCss).toContain('--link-hover');
        expect(textTitleCss).toContain('--link-hover');
    });
});
