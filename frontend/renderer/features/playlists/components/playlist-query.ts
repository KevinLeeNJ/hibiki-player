import type { QueryBuilderGroup, QueryBuilderRule } from '/@/shared/types/types';

import { nanoid } from 'nanoid';

type Change<T> = Target & { value: T };
type Path = { groupIndex: number[] };
type Target = Path & { uniqueId: string };

const newRule = (value: null | string): QueryBuilderRule => ({
    field: '',
    operator: '',
    uniqueId: nanoid(),
    value,
});
export const newGroup = (type: QueryBuilderGroup['type']): QueryBuilderGroup => ({
    group: [],
    rules: [newRule('')],
    type,
    uniqueId: nanoid(),
});

type Edit = (group: QueryBuilderGroup) => QueryBuilderGroup;

type Order = 'asc' | 'desc';

type SortEntry = { field: string; order: Order };

export function createQueryActions(setFilters: (edit: Edit) => void) {
    const update = (path: number[], edit: Edit) => setFilters((root) => editAt(root, path, edit));
    const patch = ({ groupIndex, uniqueId }: Target, changes: Partial<QueryBuilderRule>) =>
        update(groupIndex, (g) => ({
            ...g,
            rules: g.rules.map((rule) =>
                rule.uniqueId === uniqueId ? { ...rule, ...changes } : rule,
            ),
        }));
    return {
        onAddRule: ({ groupIndex }: Path) =>
            update(groupIndex, (g) => ({ ...g, rules: [...g.rules, newRule(null)] })),
        onAddRuleGroup: ({ groupIndex }: Path) =>
            update(groupIndex, (g) => ({ ...g, group: [...g.group, newGroup('any')] })),
        onChangeField: (args: Change<null | string>) =>
            patch(args, { field: args.value, operator: '', value: '' }),
        onChangeOperator: (args: Change<null | string>) => patch(args, { operator: args.value }),
        onChangeType: ({ groupIndex, value }: Path & { value: QueryBuilderGroup['type'] }) =>
            update(groupIndex, (g) => ({ ...g, type: value })),
        onChangeValue: (args: Change<unknown>) => patch(args, { value: args.value }),
        onDeleteRule: ({ groupIndex, uniqueId }: Target) =>
            update(groupIndex, (g) => ({
                ...g,
                rules: g.rules.filter((r) => r.uniqueId !== uniqueId),
            })),
        onDeleteRuleGroup: ({ groupIndex, uniqueId }: Target) =>
            update(groupIndex.slice(0, -1), (g) => ({
                ...g,
                group: g.group.filter((child) => child.uniqueId !== uniqueId),
            })),
    };
}
// Only copy ancestors of the edited group. Other branches retain their identity.
function editAt(
    root: QueryBuilderGroup,
    [index, ...rest]: number[],
    edit: Edit,
): QueryBuilderGroup {
    if (index === undefined) return edit(root);
    if (!root.group[index]) return root;
    const group = root.group.slice();
    group[index] = editAt(group[index], rest, edit);
    return { ...root, group };
}
const signed = (field: string) => field.startsWith('+') || field.startsWith('-');
const parseEntry = (field: string): SortEntry => ({
    field: signed(field) ? field.slice(1) : field,
    order: field.startsWith('-') ? 'desc' : 'asc',
});

export function editorSortFields(sort: unknown, order: Order): string[] {
    const prefix = order === 'desc' ? '-' : '+';
    if (typeof sort === 'string')
        return [signed(sort) || sort.includes(',') ? sort : prefix + sort];
    if (Array.isArray(sort))
        return typeof sort[0] === 'string' && signed(sort[0])
            ? sort
            : sort.map((field) => prefix + field);
    return ['+dateAdded'];
}

export function parseSortEntries(sortBy: string | string[], order: Order): SortEntry[] {
    const fields = Array.isArray(sortBy) ? sortBy : [sortBy];
    if (!fields.length || (!Array.isArray(sortBy) && !sortBy)) return [parseEntry('dateAdded')];
    const first = fields[0];
    if (typeof first !== 'string') return fields.map((field) => ({ field, order }));
    if (first.includes(',') || (!Array.isArray(sortBy) && signed(first)))
        return first.split(',').map((field) => parseEntry(field.trim()));
    return signed(first) ? fields.map(parseEntry) : fields.map((field) => ({ field, order }));
}

export const formatSortEntries = (entries: SortEntry[]) =>
    entries
        .filter((entry) => entry.field)
        .map(({ field, order }) => (order === 'desc' ? '-' : '+') + field)
        .join(',');
