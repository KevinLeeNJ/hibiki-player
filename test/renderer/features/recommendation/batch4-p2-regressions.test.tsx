// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
    clearClassificationsForTest,
    setOnlineClassificationOptimistic,
    useTrackClassification,
} from '/@/renderer/features/recommendation/classification-store';

function TrackGenreProbe({
    libraryId,
    onRender,
    trackId,
}: {
    libraryId: string;
    onRender: () => void;
    trackId: string;
}) {
    onRender();
    const cls = useTrackClassification(libraryId, trackId);
    return <span data-testid={`genre-${trackId}`}>{cls?.primaryGenre ?? 'none'}</span>;
}

describe('Batch 4 P2 regressions', () => {
    afterEach(() => {
        clearClassificationsForTest();
    });

    it('useTrackClassification does not re-render unrelated track rows when another track updates', () => {
        let rendersA = 0;
        let rendersB = 0;

        render(
            <>
                <TrackGenreProbe libraryId="lib-1" onRender={() => (rendersA += 1)} trackId="t-a" />
                <TrackGenreProbe libraryId="lib-1" onRender={() => (rendersB += 1)} trackId="t-b" />
            </>,
        );

        expect(rendersA).toBe(1);
        expect(rendersB).toBe(1);

        act(() => {
            setOnlineClassificationOptimistic('lib-1', 't-a', 'jpop');
        });
        expect(screen.getByTestId('genre-t-a').textContent).toBe('jpop');
        expect(rendersA).toBe(2);
        expect(rendersB).toBe(1);

        act(() => {
            setOnlineClassificationOptimistic('lib-1', 't-b', 'rock');
        });
        expect(screen.getByTestId('genre-t-b').textContent).toBe('rock');
        expect(rendersA).toBe(2);
        expect(rendersB).toBe(2);
    });

    it('prevents genre list flicker and Hero premature left-collapse at mid widths', () => {
        const genreListSrc = readFileSync(
            resolve('frontend/renderer/features/genres/components/genre-list-content.tsx'),
            'utf8',
        );
        expect(genreListSrc).toContain('placeholderData: keepPreviousData');
        expect(genreListSrc).not.toContain('key={`${serverId}:${classificationCount}`}');

        const homeGenresSrc = readFileSync(
            resolve(
                'frontend/renderer/features/home/components/liquid-glass/liquid-glass-genres.tsx',
            ),
            'utf8',
        );
        expect(homeGenresSrc).toContain('placeholderData: keepPreviousData');
        expect(homeGenresSrc).not.toContain("import shuffle from 'lodash/shuffle'");

        const homeCss = readFileSync(
            resolve(
                'frontend/renderer/features/home/components/liquid-glass/liquid-glass.module.css',
            ),
            'utf8',
        );
        expect(homeCss).toContain('@container (width <= 540px)');
        expect(homeCss).toContain('clamp(152px, 24cqi, 232px)');
    });

    it('keeps forbidden ease: anticipate removed and safari18 target configured', () => {
        const gridSrc = readFileSync(
            resolve('frontend/renderer/components/item-list/item-grid-list/item-grid-list.tsx'),
            'utf8',
        );
        const tableSrc = readFileSync(
            resolve('frontend/renderer/components/item-list/item-table-list/item-table-list.tsx'),
            'utf8',
        );
        const viteSrc = readFileSync(resolve('vite.config.ts'), 'utf8');

        expect(gridSrc).not.toContain("ease: 'anticipate'");
        expect(tableSrc).not.toContain("ease: 'anticipate'");
        expect(viteSrc).toContain("target: ['chrome132', 'safari18']");
    });
});
