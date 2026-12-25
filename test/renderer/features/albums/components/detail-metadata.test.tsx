// @vitest-environment jsdom
import { Grid, MantineProvider } from '@mantine/core';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { AlbumMetadataTags } from '/@/renderer/features/albums/components/album-metadata-tags';
import { DetailGenres } from '/@/renderer/features/albums/components/detail-metadata';
import { FILTER_KEYS } from '/@/renderer/features/shared/utils';
import { Album, ServerType } from '/@/shared/types/domain-types';

beforeEach(() =>
    vi.stubGlobal('matchMedia', () => ({
        addEventListener: vi.fn(),
        matches: false,
        removeEventListener: vi.fn(),
    })),
);
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

it.each([
    [ServerType.NAVIDROME, ['recordlabel', 'grouping']],
    [ServerType.JELLYFIN, ['Studios']],
    [ServerType.LOCAL, []],
    [ServerType.SUBSONIC, []],
] as const)('keeps label and grouping filters for %s', (server, fields) => {
    const album = {
        _serverType: server,
        recordLabels: ['A & B'],
        tags: { grouping: ['Group'], mood: ['Calm'] },
    } as unknown as Album;
    render(
        <MantineProvider>
            <MemoryRouter>
                <AlbumMetadataTags album={album} />
            </MemoryRouter>
        </MantineProvider>,
    );
    const links = screen.queryAllByRole('link');
    expect(links).toHaveLength(fields.length);
    fields.forEach((field, index) => {
        const url = new URL((links[index] as HTMLAnchorElement).href);
        expect(url.searchParams.get(FILTER_KEYS.ALBUM._CUSTOM)).toBe(
            JSON.stringify({ [field]: [index ? 'Group' : 'A & B'] }),
        );
    });
    expect(screen.getByText('Calm').tagName).toBe('SPAN');
    expect(screen.getByText('Group').tagName).toBe(fields.length === 2 ? 'A' : 'SPAN');
});

it('prefers server genres in the artist grid', () => {
    const props = { fallback: ['Fallback'], order: 0, styles: {} };
    render(
        <MantineProvider>
            <MemoryRouter>
                <Grid>
                    <DetailGenres {...props} genres={[{ id: 'g1', name: 'Jazz' }]} />
                </Grid>
            </MemoryRouter>
        </MantineProvider>,
    );
    expect((screen.getByRole('link') as HTMLAnchorElement).href).toContain('g1');
    expect(screen.queryByText('Fallback')).toBeNull();
});
