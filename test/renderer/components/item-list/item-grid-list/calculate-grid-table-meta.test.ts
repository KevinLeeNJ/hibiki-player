// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { calculateGridTableMeta } from '/@/renderer/components/item-list/item-grid-list/item-grid-list';

describe('calculateGridTableMeta', () => {
    it('returns null when width is non-positive', () => {
        expect(calculateGridTableMeta({ dataLength: 20, width: 0 })).toBeNull();
        expect(calculateGridTableMeta({ dataLength: 20, width: -100 })).toBeNull();
    });

    it('recalculates columnCount, itemHeight, and rowCount immediately as container shrinks', () => {
        const wide = calculateGridTableMeta({ dataLength: 24, rowsCount: 2, width: 1300 });
        expect(wide).toEqual({
            columnCount: 6,
            itemHeight: 1300 / 6 + 52,
            rowCount: 4,
        });

        const mid = calculateGridTableMeta({ dataLength: 24, rowsCount: 2, width: 800 });
        expect(mid).toEqual({
            columnCount: 4,
            itemHeight: 200 + 52,
            rowCount: 6,
        });

        const narrow = calculateGridTableMeta({ dataLength: 24, rowsCount: 2, width: 500 });
        expect(narrow).toEqual({
            columnCount: 2,
            itemHeight: 250 + 52,
            rowCount: 12,
        });
    });

    it('scales large grid cards and omits extra text height for compact cards', () => {
        const large = calculateGridTableMeta({
            dataLength: 10,
            rowsCount: 2,
            size: 'large',
            width: 1000,
        });
        expect(large?.columnCount).toBe(4);

        const compact = calculateGridTableMeta({
            dataLength: 10,
            rowsCount: 3,
            size: 'compact',
            width: 1000,
        });
        expect(compact).toEqual({
            columnCount: 5,
            itemHeight: 200,
            rowCount: 2,
        });
    });
});
