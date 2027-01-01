import { expect, it } from 'vitest';

import {
    createQueryActions,
    editorSortFields,
    formatSortEntries,
    newGroup,
    parseSortEntries,
} from '/@/renderer/features/playlists/components/playlist-query';

it('edits only the addressed rule and resets operator and value on field changes', () => {
    let root = newGroup('all');
    const actions = createQueryActions((edit) => {
        root = edit(root);
    });
    actions.onAddRuleGroup({ groupIndex: [] });
    actions.onAddRuleGroup({ groupIndex: [] });
    actions.onAddRuleGroup({ groupIndex: [1] });
    const initial = root;
    const groupIndex = [1, 0];
    const nested = () => root.group[1].group[0];
    const target = { groupIndex, uniqueId: nested().rules[0].uniqueId };
    expect(nested().type).toBe('any');
    actions.onChangeType({ groupIndex, value: 'all' });
    actions.onChangeOperator({ ...target, value: 'between' });
    actions.onChangeValue({ ...target, value: [1970, 1990] });
    expect(nested().rules[0]).toMatchObject({ operator: 'between', value: [1970, 1990] });
    actions.onChangeField({ ...target, value: 'title' });
    expect(nested().rules[0]).toMatchObject({ field: 'title', operator: '', value: '' });
    expect(nested().type).toBe('all');
    expect(initial.group[1].group[0].rules[0].field).toBe('');
    expect(root.group[0]).toBe(initial.group[0]);
    actions.onAddRule({ groupIndex });
    actions.onDeleteRule(target);
    expect(nested().rules.map((rule) => rule.value)).toEqual([null]);
    actions.onDeleteRuleGroup({ groupIndex, uniqueId: nested().uniqueId });
    expect(root.group[1].group).toEqual([]);
    expect(root.group).toHaveLength(2);
});

it.each([
    { expected: '-artist', sort: 'artist' },
    { expected: '-artist,-title', sort: ['artist', 'title'] },
    { expected: '+artist,-title', sort: ['+artist', '-title'] },
    { expected: '+artist,-title', sort: 'artist, -title' },
    { expected: '-year,+artist', sort: ['-year, +artist'] },
    { expected: '+dateAdded', sort: [] },
    { expected: '+dateAdded', sort: undefined },
])('preserves legacy and signed playlist ordering for $sort', ({ expected, sort }) => {
    const fields = editorSortFields(sort, 'desc');
    expect(formatSortEntries(parseSortEntries(fields, 'desc'))).toBe(expected);
});

it('honors the common order on builder input and drops incomplete sort fields', () => {
    expect(formatSortEntries(parseSortEntries(['year', '', 'artist'], 'desc'))).toBe(
        '-year,-artist',
    );
    expect(formatSortEntries(parseSortEntries('  +year, -artist', 'desc'))).toBe('+year,-artist');
});
