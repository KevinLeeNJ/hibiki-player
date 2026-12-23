// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { getDetailListCellComponent } from '/@/renderer/components/item-list/item-detail-list/columns';
import { Song } from '/@/shared/types/domain-types';
import { TableColumn } from '/@/shared/types/types';

const renderColumn = (column: string, values: Record<string, unknown>) => {
    const Cell = getDetailListCellComponent(column);
    return renderToStaticMarkup(<Cell song={values as Song} />);
};

it('retains the per-column treatment of zero and empty values', () => {
    expect(renderColumn(TableColumn.CHANNELS, { channels: 0 })).toBe('0');
    expect(renderColumn(TableColumn.BIT_RATE, { bitRate: 0 })).toBe('0 kbps');
    expect(renderColumn(TableColumn.BPM, { bpm: 0 })).toBe('0');
    expect(renderColumn(TableColumn.PLAY_COUNT, { playCount: 0 })).toBe('\u00a0');
    expect(renderColumn(TableColumn.BIT_DEPTH, {})).toBe('');
    expect(renderColumn(TableColumn.DISC_NUMBER, {})).toBe('1');
});

it('keeps units, metadata fallbacks and custom fields', () => {
    expect(renderColumn(TableColumn.SAMPLE_RATE, { sampleRate: 44100 })).toBe('44100 Hz');
    expect(renderColumn(TableColumn.CODEC, { codec: null, container: 'flac' })).toBe('flac');
    expect(
        renderColumn(TableColumn.COMPOSER, {
            participants: { composer: [{ name: 'A' }, { name: 'B' }] },
        }),
    ).toBe('A, B');
    expect(renderColumn(TableColumn.DURATION, { duration: 61000 })).toBe('1:01');
    expect(renderColumn('custom', { custom: 'notes' })).toBe('notes');
});
