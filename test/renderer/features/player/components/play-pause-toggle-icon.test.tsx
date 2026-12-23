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
        expect(buttonCss).toContain('color: var(--lg-theme-accent, var(--lg-ink, #fff));');
        expect(buttonCss).toContain('backdrop-filter: var(--lg-filled-filter');
        const mainBlock = buttonCss.match(/\.main\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
        expect(mainBlock).not.toContain('display: flex;');
    });

    it('fixes light-mode hold-to-shuffle feedback, button/nav text hover, flat row hover, and carousel clipping', () => {
        const globalCss = readRepoFile('frontend/renderer/styles/liquid-glass-global.css');
        const liquidGlassCss = readRepoFile(
            'frontend/renderer/features/home/components/liquid-glass/liquid-glass.module.css',
        );
        const playButtonCss = readRepoFile(
            'frontend/renderer/features/shared/components/play-button.module.css',
        );
        const settingsOptionCss = readRepoFile(
            'frontend/renderer/features/settings/components/settings-option.module.css',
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

        expect(globalCss).toContain('--lg-long-press-fill:');
        expect(globalCss).toContain('--lg-cover-long-press-fill:');
        expect(globalCss).toContain('--lg-recess-shadow-hover: none;');
        expect(globalCss).not.toContain('stroke-width: 2.35;');
        expect(globalCss).not.toContain('translateY(1px)');
        expect(globalCss).toContain('height: 1.5px;');
        expect(globalCss).toContain('--lg-link-hover: var(--lg-theme-accent);');
        expect(globalCss).toContain(".mantine-Tabs-tab[data-active='true']::after");
        expect(globalCss).toContain(".mantine-Pagination-control[data-active='true']::after");
        expect(globalCss).not.toContain('.mantine-Accordion-control:hover svg');
        expect(globalCss).toContain(
            '.mantine-Accordion-control:not(:has(.mantine-ActionIcon-root:hover, .mantine-Button-root:hover)):hover',
        );
        expect(globalCss).toContain('background: var(--theme-colors-row-hover) !important;');

        expect(sidebarItemCss).toContain('color: var(--lg-link-hover, var(--lg-ink));');
        expect(sidebarItemCss).toContain('width: 2.5px;');
        expect(sidebarItemCss).toContain('inset: 8px auto 8px 2px;');
        expect(sidebarItemCss).toContain('filter: none !important;');
        expect(sidebarItemCss).toContain('var(--lg-surface-hover');
        expect(sidebarItemCss).toContain(".mantine-Button-root[data-variant='subtle']");
        expect(sidebarItemCss).toContain('.link::after');
        expect(sidebarItemCss).not.toContain('.link:hover::before');
        expect(sidebarItemCss).not.toContain('stroke-width: 2.35;');
        expect(sidebarItemCss).not.toContain('font-weight: 700;');
        expect(sidebarPlaylistCss).toContain('var(--lg-surface-hover');

        expect(gridCarouselCss).toContain('padding: 6px 4px;');
        expect(gridCarouselCss).toContain('margin: -6px -4px;');

        expect(liquidGlassCss).toContain('.glass-orb:not(.hero-play-primary)');
        expect(liquidGlassCss).not.toContain('.genre-pill:hover .genre-play-orb');
        expect(liquidGlassCss).toContain('.genre-play-orb:hover');
        expect(liquidGlassCss).toContain('var(--lg-long-press-fill');
        expect(liquidGlassCss).toContain('--lg-link-hover');

        expect(playButtonCss).toContain('isolation: isolate;');
        expect(playButtonCss).toContain('rgb(15 23 42 / 34%)');
        expect(playButtonCss).toContain("[data-play-icon='true'] svg");
        expect(playButtonCss).toContain(".text-button[data-play-icon='true'] svg");
        expect(playButtonCss).not.toContain('translateX(0.08em)');
        expect(playButtonCss).toContain('backdrop-filter: var(--lg-filled-filter');
        expect(liquidGlassCss).toContain('backdrop-filter: var(--lg-filled-filter');

        expect(settingsOptionCss).toContain('opacity: 0;');
        expect(actionBarCss).toContain('.divider:has(+ button:hover)');

        expect(textCss).toContain('--lg-link-hover');
        expect(textTitleCss).toContain('--lg-link-hover');
    });
});
