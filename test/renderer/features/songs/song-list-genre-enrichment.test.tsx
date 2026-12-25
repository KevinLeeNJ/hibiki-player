// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { useBatchSongGenreEnrichment } from '/@/renderer/features/metadata-enrichment/use-metadata-enrichment';
import {
    clearClassificationsForTest,
    getTrackClassification,
    setManualClassificationsOptimistic,
} from '/@/renderer/features/recommendation/classification-store';

describe('SongListContent batch genre enrichment', () => {
    beforeEach(() => {
        clearClassificationsForTest();
    });

    it('handles empty song lists cleanly while classification-store drives track genres', () => {
        expect(() => renderHook(() => useBatchSongGenreEnrichment([], true))).not.toThrow();
        setManualClassificationsOptimistic('srv-1', ['t1'], 'mandopop');
        expect(getTrackClassification('srv-1', 't1')?.primaryGenre).toBe('mandopop');
        expect(getTrackClassification('srv-1', 't2')).toBeUndefined();
    });
});
