import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
    initReactI18next: { init: () => undefined, type: '3rdParty' },
    useTranslation: () => ({
        t: (key: string, opts?: { defaultValue?: string }) => {
            if (key === 'genre.j_pop') return 'J-Pop';
            return opts?.defaultValue ?? key;
        },
    }),
}));

vi.mock('/@/shared/components/action-icon/action-icon', () => ({
    ActionIcon: ({
        'aria-label': ariaLabel,
        'aria-selected': ariaSelected,
        'data-active': dataActive,
        'data-testid': dataTestId,
        icon,
        iconProps,
        onClick,
        role,
    }: {
        'aria-label'?: string;
        'aria-selected'?: boolean;
        'data-active'?: string;
        'data-testid'?: string;
        icon: string;
        iconProps?: { color?: string; size?: string };
        onClick?: () => void;
        role?: string;
    }) => (
        <button
            aria-label={ariaLabel}
            aria-selected={ariaSelected}
            data-active={dataActive}
            data-icon={icon}
            data-icon-color={iconProps?.color}
            data-testid={dataTestId}
            onClick={onClick}
            role={role}
            type="button"
        />
    ),
}));

import { getTitlePath } from '/@/renderer/components/item-list/helpers/get-title-path';
import { useResolvedRowGenres } from '/@/renderer/components/item-list/shared/genre-column-shared';
import {
    clearClassificationsForTest,
    setManualClassificationsOptimistic,
} from '/@/renderer/features/recommendation/classification-store';
import { SourceIconTabs } from '/@/renderer/features/shared/components/source-icon-tabs';
import { LibraryItem, ServerType } from '/@/shared/types/domain-types';

afterEach(cleanup);
afterEach(clearClassificationsForTest);

describe('list unification bug fixes', () => {
    it('routes online playlists and local playlists to playlist detail songs view', () => {
        expect(getTitlePath(LibraryItem.PLAYLIST, 'online:wy:playlist:123')).toBe(
            '/playlists/online%3Awy%3Aplaylist%3A123/songs',
        );
        expect(getTitlePath(LibraryItem.PLAYLIST, 'pl-1')).toBe('/playlists/pl-1/songs');
    });

    it('updates the localized song label when the classification changes', () => {
        const rowItem = { _itemType: LibraryItem.SONG, _serverId: 'lib', id: 'track' };
        const { result } = renderHook(() => useResolvedRowGenres({ rawGenres: [], rowItem }));
        expect(result.current.genres).toEqual([]);
        act(() => setManualClassificationsOptimistic('lib', ['track'], 'j_pop'));
        expect(result.current.genres).toMatchObject([
            { id: 'j_pop', isLocked: true, name: 'J-Pop' },
        ]);
    });

    it('resolves canonical album genre names instead of opaque server IDs', () => {
        const albumRow = { _itemType: LibraryItem.ALBUM, id: 'alb-1' };
        const { result } = renderHook(() =>
            useResolvedRowGenres({
                canonicalFilter: true,
                rawGenres: [
                    {
                        _itemType: LibraryItem.GENRE,
                        _serverId: 'srv-1',
                        _serverType: ServerType.NAVIDROME,
                        albumCount: null,
                        id: '04gcUa1xYzRi9Q3rnsebAv',
                        imageId: null,
                        imageUrl: null,
                        name: 'J-Pop',
                        songCount: null,
                    },
                ],
                rowItem: albumRow,
            }),
        );

        expect(result.current.genres).toHaveLength(1);
        expect(result.current.genres[0].name).toBe('J-Pop');
        expect(result.current.genres[0].id).toBe('04gcUa1xYzRi9Q3rnsebAv');
    });

    it('keeps frosted backdrop blur on sticky PageHeader and sticky table header', () => {
        const pageHeaderCss = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/components/page-header/page-header.module.css',
            ),
            'utf8',
        );
        const tableCss = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/components/item-list/item-table-list/item-table-list.module.css',
            ),
            'utf8',
        );
        expect(pageHeaderCss).toContain('backdrop-filter');
        expect(pageHeaderCss).not.toContain(
            'mask-image: linear-gradient(180deg, #000 0%, #000 66%, transparent 100%)',
        );
        expect(tableCss).toContain('backdrop-filter: var(--vibrancy-filter);');
        expect(tableCss).toContain('var(--surface-header-sticky)');
        expect(tableCss).not.toContain('--lg-ambient-accent');
    });

    it('renders SourceIconTabs without dividers, with tab semantics and primary highlight CSS', () => {
        const onChange = vi.fn();
        const { container } = render(
            <SourceIconTabs
                items={[
                    { icon: 'library', label: 'Library', value: 'library' },
                    { icon: 'brandNetease', label: 'NetEase', value: 'wy' },
                ]}
                onChange={onChange}
                value="library"
            />,
        );

        expect(container.querySelectorAll('span[aria-hidden="true"]')).toHaveLength(0);
        const libraryTab = screen.getByTestId('source-tab-library');
        const wyTab = screen.getByTestId('source-tab-wy');
        expect(libraryTab.getAttribute('role')).toBe('tab');
        expect(libraryTab.getAttribute('aria-selected')).toBe('true');
        expect(libraryTab.getAttribute('data-active')).toBe('true');
        expect(libraryTab.getAttribute('data-icon-color')).toBe('primary');
        expect(wyTab.getAttribute('aria-selected')).toBe('false');
        expect(wyTab.getAttribute('data-active')).toBeNull();
        expect(wyTab.getAttribute('data-icon-color')).toBeNull();
        fireEvent.click(wyTab);
        expect(onChange).toHaveBeenCalledWith('wy');

        const sourceTabsCss = readFileSync(
            resolve(
                process.cwd(),
                'frontend/renderer/features/shared/components/source-icon-tabs.module.css',
            ),
            'utf8',
        );
        expect(sourceTabsCss).not.toContain('border-left:');
        expect(sourceTabsCss).not.toContain('.divider');
        expect(sourceTabsCss).not.toContain('inset 0 -2px 0');
        expect(sourceTabsCss).toContain('--brand-glyph: currentcolor;');
        expect(sourceTabsCss).toContain('color: var(--theme-colors-primary-filled);');
    });
});
