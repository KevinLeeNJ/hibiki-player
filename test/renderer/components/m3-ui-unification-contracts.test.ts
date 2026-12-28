import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const rendererDir = resolve(process.cwd(), 'frontend/renderer');

function collectCssFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
            out.push(...collectCssFiles(full));
        } else if (full.endsWith('.css') || full.endsWith('.scss')) {
            out.push(full);
        }
    }
    return out;
}

describe('Milestone 3 UI unification contracts', () => {
    it('matches server selector highlights to the settings navigation radius', () => {
        const settings = readFileSync(
            join(rendererDir, 'features/settings/components/settings-content.module.css'),
            'utf8',
        );
        const selector = readFileSync(
            join(rendererDir, 'features/sidebar/components/server-selector.module.css'),
            'utf8',
        );
        const appMenu = readFileSync(
            join(rendererDir, 'features/titlebar/components/app-menu.module.css'),
            'utf8',
        );
        const radius = settings.match(/\.nav-item\s*\{[^}]*?(border-radius:[^;]+;)/)?.[1];
        expect(radius).toBeTruthy();
        const glass = ":global(:root[data-liquid-glass-home='true'])";
        expect(appMenu).toContain(`${glass} .items [role='menuitem'] {
    ${radius}`);
        for (const target of ['.button-group', ".scroll-area [role='menuitem']"]) {
            const rule = selector.split('}').find((block) => block.includes(`${glass} ${target}`));
            expect(rule).toContain(radius);
        }
    });

    it('eliminates broken PostCSS lighten/darken/alpha calls and dead vars in M3 owned CSS modules', () => {
        const ownedDirs = [
            'components',
            'features/albums',
            'features/artists',
            'features/playlists',
            'features/songs',
            'features/genres',
            'features/folders',
            'features/item-details',
            'features/sharing',
            'features/now-playing',
            'features/player',
            'features/lyrics',
            'features/settings',
            'features/shared/components',
        ];

        for (const rel of ownedDirs) {
            for (const file of collectCssFiles(join(rendererDir, rel))) {
                const css = readFileSync(file, 'utf8');
                expect(css, `${file} should not contain lighten()`).not.toMatch(/\blighten\(/);
                expect(css, `${file} should not contain darken()`).not.toMatch(/\bdarken\(/);
                expect(css, `${file} should not contain alpha()`).not.toMatch(/\balpha\(/);
                expect(css, `${file} should not reference --theme-bg-primary`).not.toContain(
                    '--theme-bg-primary',
                );
            }
        }
    });

    it('enforces sticky header scrim, >=12px artist subtitle, shadowless badges/cards, and bottom-hairline album search', () => {
        const tableCss = readFileSync(
            join(rendererDir, 'components/item-list/item-table-list/item-table-list.module.css'),
            'utf8',
        );
        expect(tableCss).toContain('border-bottom: 1px solid var(--lg-border-hairline);');
        expect(tableCss).not.toContain('backdrop-filter');

        const titleCombinedCss = readFileSync(
            join(
                rendererDir,
                'components/item-list/item-table-list/columns/title-combined-column.module.css',
            ),
            'utf8',
        );
        expect(titleCombinedCss).toContain('font-size: 0.75rem !important;');

        const itemCardCss = readFileSync(
            join(rendererDir, 'components/item-card/item-card.module.css'),
            'utf8',
        );
        const itemDetailCss = readFileSync(
            join(rendererDir, 'components/item-list/item-detail-list/item-detail-list.module.css'),
            'utf8',
        );
        expect(itemCardCss).not.toContain('0 0 10px 8px rgb(0 0 0 / 80%)');
        expect(itemCardCss).toContain('var(--lg-cover-control-bg)');
        expect(itemDetailCss).not.toContain('0 0 10px 8px rgb(0 0 0 / 80%)');
        expect(itemDetailCss).toContain('var(--lg-cover-control-bg)');
        expect(itemDetailCss).toContain('rgb(255 255 255 / 2%)');

        const albumDetailCss = readFileSync(
            join(rendererDir, 'features/albums/components/album-detail-content.module.css'),
            'utf8',
        );
        const albumDetailTsx = readFileSync(
            join(rendererDir, 'features/albums/components/album-detail-content.tsx'),
            'utf8',
        );
        expect(albumDetailCss).toContain('border-bottom: 1px solid var(--lg-border-hairline');
        expect(albumDetailTsx).toContain('data-search-input="true"');

        const folderCss = readFileSync(
            join(rendererDir, 'features/folders/components/folder-tree-browser.module.css'),
            'utf8',
        );
        expect(folderCss).toContain('.row:focus-visible');
        expect(folderCss).toContain('2px solid var(--lg-ink)');

        const playlistModalTsx = readFileSync(
            join(rendererDir, 'features/playlists/components/add-to-playlist-context-modal.tsx'),
            'utf8',
        );
        expect(playlistModalTsx).not.toContain("outline: 'none'");
    });

    it('enforces bottom player bar truncation, focus ring, fullscreen control visibility, and settings alignment', () => {
        const leftControlsCss = readFileSync(
            join(rendererDir, 'features/player/components/left-controls.module.css'),
            'utf8',
        );
        expect(leftControlsCss).not.toContain('max-width: 20vw');
        expect(leftControlsCss).toContain('max-width: 100%');

        const playerBtnCss = readFileSync(
            join(rendererDir, 'features/player/components/player-button.module.css'),
            'utf8',
        );
        expect(playerBtnCss).toContain('2px solid var(--lg-ink');
        expect(playerBtnCss).toContain('outline-offset: 2px');

        const fspCss = readFileSync(
            join(rendererDir, 'features/player/components/full-screen-player.module.css'),
            'utf8',
        );
        expect(fspCss).toContain('opacity: 0;');
        expect(fspCss).toContain('background: transparent;');
        expect(fspCss).not.toContain('opacity: 0.68');

        const lyricsCss = readFileSync(
            join(rendererDir, 'features/lyrics/lyrics.module.css'),
            'utf8',
        );
        expect(lyricsCss).toContain('opacity: 0;');
        expect(lyricsCss).not.toContain('opacity: 0.62');

        const globalCss = readFileSync(join(rendererDir, 'styles/liquid-glass-global.css'), 'utf8');
        expect(globalCss).toContain('#left-sidebar .mantine-Accordion-item');
        expect(globalCss).toMatch(
            /#left-sidebar\s+\.mantine-Accordion-item\s*\{\s*border-bottom:\s*none\s*!important;/,
        );

        const fspImageCss = readFileSync(
            join(rendererDir, 'features/player/components/full-screen-player-image.module.css'),
            'utf8',
        );
        expect(fspImageCss).toContain('border-radius: var(--lg-radius-lg, 16px)');
        expect(fspImageCss).toContain('box-shadow: none');

        const fspQueueCss = readFileSync(
            join(rendererDir, 'features/player/components/full-screen-player-queue.module.css'),
            'utf8',
        );
        expect(fspQueueCss).not.toContain('.ag-theme-alpine-dark');
        expect(fspQueueCss).toContain('var(--lg-ease-fluid');

        const settingsHeaderTsx = readFileSync(
            join(rendererDir, 'features/settings/components/settings-header.tsx'),
            'utf8',
        );
        const settingsHeaderCss = readFileSync(
            join(rendererDir, 'features/settings/components/settings-header.module.css'),
            'utf8',
        );
        expect(settingsHeaderTsx).toContain('styles.resetButton');
        expect(settingsHeaderTsx).toContain('variant="secondary"');
        expect(settingsHeaderTsx).not.toContain('variant="outline"');
        expect(settingsHeaderCss).toContain('var(--lg-border-hairline)');
        expect(settingsHeaderCss).toContain('var(--lg-radius-pill');

        const appSettingsTsx = readFileSync(
            join(rendererDir, 'features/settings/components/general/application-settings.tsx'),
            'utf8',
        );
        expect(appSettingsTsx).not.toContain('w={300}');

        const dlnaVolumeTsx = readFileSync(
            join(rendererDir, 'features/player/components/dlna/volume-button.tsx'),
            'utf8',
        );
        const dlnaVolumeCss = readFileSync(
            join(rendererDir, 'features/player/components/dlna/volume-button.module.css'),
            'utf8',
        );
        expect(dlnaVolumeTsx).toContain('<div className={styles.groupPanel}>');
        expect(dlnaVolumeTsx).not.toContain('<Paper');
        expect(dlnaVolumeCss).toContain('var(--lg-surface-overlay');
        expect(dlnaVolumeCss).toContain('var(--lg-vibrancy-filter');

        const albumDetailCss = readFileSync(
            join(rendererDir, 'features/albums/components/album-detail-content.module.css'),
            'utf8',
        );
        expect(albumDetailCss).toContain(
            ":global([data-liquid-glass-home='true']) .disc-group-row-cell",
        );

        const playerbarCss = readFileSync(
            join(rendererDir, 'features/player/components/playerbar.module.css'),
            'utf8',
        );
        expect(playerbarCss).not.toContain('width: 1px;');
        expect(playerbarCss).toContain('border-left: 1px solid var(--lg-bar-divider);');

        const sliderCss = readFileSync(
            join(rendererDir, 'features/player/components/playerbar-slider.module.css'),
            'utf8',
        );
        const waveformCss = readFileSync(
            join(rendererDir, 'features/player/components/playerbar-waveform.module.css'),
            'utf8',
        );
        expect(sliderCss).toContain('var(--lg-surface-overlay');
        expect(sliderCss).not.toContain('4px 4px 10px 0 rgb(0 0 0 / 20%)');
        expect(waveformCss).toContain('var(--lg-surface-overlay');
        expect(waveformCss).not.toContain('4px 4px 10px 0 rgb(0 0 0 / 20%)');

        // P2/P3: zero hover underlines across text/card/detail/search CSS, tile hover feedback on cards
        const noUnderlineFiles = [
            resolve(process.cwd(), 'frontend/shared/components/text/text.module.css'),
            resolve(process.cwd(), 'frontend/shared/components/text-title/text-title.module.css'),
            join(rendererDir, 'components/item-card/item-card.module.css'),
            join(rendererDir, 'components/item-list/item-detail-list/item-detail-list.module.css'),
            join(rendererDir, 'features/sidebar/components/action-bar.module.css'),
        ];
        for (const file of noUnderlineFiles) {
            const css = readFileSync(file, 'utf8');
            expect(css, `${file} should not contain text-decoration: underline`).not.toMatch(
                /text-decoration:\s*underline/,
            );
        }
        const itemCardCss = readFileSync(
            join(rendererDir, 'components/item-card/item-card.module.css'),
            'utf8',
        );
        expect(itemCardCss).toContain('transform: scale(1.04);');
        expect(itemCardCss).toContain('var(--lg-card-hover-bg');
        expect(itemCardCss).toContain('translateY(-4px)');
        expect(itemCardCss).toContain('.container.poster::before');

        const itemCardControlsCss = readFileSync(
            join(rendererDir, 'components/item-card/item-card-controls.module.css'),
            'utf8',
        );
        expect(itemCardControlsCss).not.toContain('stroke: var(--theme-colors-background)');
        expect(itemCardControlsCss).toContain('var(--lg-cover-control-bg');

        const onlineBadgeCss = readFileSync(
            join(rendererDir, 'components/item-card/online-platform-badge.module.css'),
            'utf8',
        );
        expect(onlineBadgeCss).not.toContain('rgb(255 255 255 / 90%)');
        expect(onlineBadgeCss).toContain('box-shadow: none;');

        const paneSyncTs = readFileSync(
            join(rendererDir, 'components/item-list/item-table-list/hooks/use-table-pane-sync.ts'),
            'utf8',
        );
        expect(paneSyncTs).not.toContain('row.scrollHeight <= row.clientHeight');

        // Batch 3: §0 unified 8px radius across menu/combobox/command/search-row controls,
        // no nested backdrop-filter in player-config, no dead LG tokens, >= 0.75rem font floor,
        // and prefers-reduced-motion wiring.
        const radiusAlignedFiles = [
            resolve(
                process.cwd(),
                'frontend/shared/components/dropdown-menu/dropdown-menu.module.css',
            ),
            resolve(
                process.cwd(),
                'frontend/shared/components/context-menu/context-menu.module.css',
            ),
            resolve(process.cwd(), 'frontend/shared/components/select/select.module.css'),
            resolve(
                process.cwd(),
                'frontend/shared/components/multi-select/multi-select.module.css',
            ),
            join(rendererDir, 'features/search/components/command.css'),
            join(rendererDir, 'features/sidebar/components/action-bar.module.css'),
            join(rendererDir, 'features/search/components/unified-search-content.module.css'),
        ];
        for (const file of radiusAlignedFiles) {
            const css = readFileSync(file, 'utf8');
            expect(css, `${file} should align hover highlight radius to --lg-radius-sm`).toContain(
                'var(--lg-radius-sm, 8px)',
            );
        }

        const playerConfigCss = readFileSync(
            join(rendererDir, 'features/player/components/player-config.module.css'),
            'utf8',
        );
        expect(playerConfigCss).not.toContain('backdrop-filter');
        expect(playerConfigCss).not.toMatch(/text-decoration:\s*underline/);

        const noDeadTokenFiles = [
            join(rendererDir, 'features/onboarding/onboarding-wizard.module.css'),
            join(rendererDir, 'features/search/components/unified-search-content.module.css'),
            join(
                rendererDir,
                'features/settings/components/hotkeys/hotkeys-manager-settings.module.css',
            ),
        ];
        for (const file of noDeadTokenFiles) {
            const css = readFileSync(file, 'utf8');
            expect(css).not.toContain('--lg-surface-card');
            expect(css).not.toContain('--lg-surface-subtle');
        }

        const backdropTsx = readFileSync(
            join(rendererDir, 'features/home/components/liquid-glass/liquid-glass-backdrop.tsx'),
            'utf8',
        );
        expect(backdropTsx).toContain('prefers-reduced-motion: reduce');

        const appTsx = readFileSync(join(rendererDir, 'app.tsx'), 'utf8');
        expect(appTsx).toContain('reducedMotion="user"');
    });
});
