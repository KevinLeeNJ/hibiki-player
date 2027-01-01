import { useQuery } from '@tanstack/react-query';
import {
    forwardRef,
    Ref,
    useCallback,
    useEffect,
    useImperativeHandle,
    useMemo,
    useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import {
    createQueryActions,
    formatSortEntries,
    newGroup,
    parseSortEntries,
} from './playlist-query';

import { QueryBuilder } from '/@/renderer/components/query-builder';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { convertNDQueryToQueryGroup } from '/@/renderer/features/playlists/utils';
import { useCurrentServer } from '/@/renderer/store';
import { useQueryBuilderSettings } from '/@/renderer/store/settings.store';
import {
    NDSongQueryBooleanOperators,
    NDSongQueryDateOperators,
    NDSongQueryFields,
    NDSongQueryNumberOperators,
    NDSongQueryPlaylistOperators,
    NDSongQueryStringOperators,
} from '/@/shared/api/navidrome/navidrome-types';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Flex } from '/@/shared/components/flex/flex';
import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { Stack } from '/@/shared/components/stack/stack';
import { useForm } from '/@/shared/hooks/use-form';
import { PlaylistListSort, SortOrder } from '/@/shared/types/domain-types';
import { QueryBuilderGroup } from '/@/shared/types/types';

interface PlaylistQueryBuilderProps {
    limit?: number;
    limitPercent?: number;
    playlistId?: string;
    query: any;
    sortBy: string | string[];
    sortOrder: 'asc' | 'desc';
}

const DEFAULT_QUERY = newGroup('all');

export type PlaylistQueryBuilderRef = {
    getFilters: () => {
        extraFilters: {
            limit?: number;
            limitPercent?: number;
            sortBy?: string[];
            sortOrder?: string;
        };
        filters: QueryBuilderGroup;
    };
};

export const PlaylistQueryBuilder = forwardRef(
    (
        { limit, limitPercent, playlistId, query, sortBy, sortOrder }: PlaylistQueryBuilderProps,
        ref: Ref<PlaylistQueryBuilderRef>,
    ) => {
        const { t } = useTranslation();
        const server = useCurrentServer();
        const queryBuilderSettings = useQueryBuilderSettings();

        // Memoize initial filters to avoid recalculation
        const initialFilters = useMemo(
            () => (query ? convertNDQueryToQueryGroup(query) : DEFAULT_QUERY),
            [query],
        );

        const [filters, setFilters] = useState<QueryBuilderGroup>(initialFilters);

        // Update filters when query changes
        useEffect(() => {
            if (query) {
                setFilters(initialFilters);
            }
        }, [initialFilters, query]);

        const { data: playlists } = useQuery(
            playlistsQueries.list({
                query: { sortBy: PlaylistListSort.NAME, sortOrder: SortOrder.ASC, startIndex: 0 },
                serverId: server?.id,
            }),
        );

        const playlistData = useMemo(() => {
            if (!playlists) return [];

            return playlists.items
                .filter((p) => !playlistId || p.id !== playlistId)
                .map((p) => ({
                    label: p.name,
                    value: p.id,
                }));
        }, [playlistId, playlists]);

        // Memoize parsed sort entries
        const initialSortEntries = useMemo(
            () => parseSortEntries(sortBy, sortOrder),
            [sortBy, sortOrder],
        );

        const extraFiltersForm = useForm({
            initialValues: {
                limit,
                limitMode: limitPercent != null ? 'limitPercent' : 'limit',
                limitPercent,
                sortEntries: initialSortEntries,
            },
        });

        useImperativeHandle(
            ref,
            () => ({
                getFilters: () => {
                    const sortString = formatSortEntries(extraFiltersForm.values.sortEntries);
                    const isLimitPercent = extraFiltersForm.values.limitMode === 'limitPercent';
                    return {
                        extraFilters: {
                            limit: isLimitPercent ? undefined : extraFiltersForm.values.limit,
                            limitPercent: isLimitPercent
                                ? extraFiltersForm.values.limitPercent
                                : undefined,
                            sortBy: sortString ? [sortString] : undefined,
                        },
                        filters,
                    };
                },
            }),
            [
                extraFiltersForm.values.sortEntries,
                extraFiltersForm.values.limit,
                extraFiltersForm.values.limitMode,
                extraFiltersForm.values.limitPercent,
                filters,
            ],
        );

        const handleResetFilters = useCallback(() => {
            setFilters(query ? convertNDQueryToQueryGroup(query) : DEFAULT_QUERY);
        }, [query]);

        const handleClearFilters = useCallback(() => {
            setFilters(DEFAULT_QUERY);
        }, []);

        const queryActions = useMemo(() => createQueryActions(setFilters), []);
        const groupedFilters = useMemo(() => {
            const customFields = queryBuilderSettings.tag
                .filter((field) => field.value?.trim())
                .map(({ label, type, value }) => ({ label, type, value }));
            if (!customFields.length) return NDSongQueryFields;
            if (!NDSongQueryFields.length) return customFields;
            return [
                { group: t('queryBuilder.customTags'), items: customFields },
                { group: t('queryBuilder.standardTags'), items: NDSongQueryFields },
            ];
        }, [queryBuilderSettings.tag, t]);

        const sortOptions = useMemo(
            () => [
                {
                    label: t('filter.random'),
                    type: 'string',
                    value: 'random',
                },
                ...NDSongQueryFields,
            ],
            [t],
        );

        // Memoize order select data
        const orderSelectData = useMemo(
            () => [
                {
                    label: t('common.ascending'),
                    value: 'asc',
                },
                {
                    label: t('common.descending'),
                    value: 'desc',
                },
            ],
            [t],
        );

        // Memoize operators object
        const operators = useMemo(
            () => ({
                boolean: NDSongQueryBooleanOperators,
                date: NDSongQueryDateOperators,
                number: NDSongQueryNumberOperators,
                playlist: NDSongQueryPlaylistOperators,
                string: NDSongQueryStringOperators,
            }),
            [],
        );

        return (
            <Flex direction="column" h="100%" w="100%">
                <ScrollArea style={{ height: '100%' }}>
                    <Stack gap="md" h="100%" p="1rem">
                        <QueryBuilder
                            data={filters}
                            filters={groupedFilters}
                            groupIndex={[]}
                            level={0}
                            {...queryActions}
                            onClearFilters={handleClearFilters}
                            onResetFilters={handleResetFilters}
                            operators={operators}
                            playlists={playlistData}
                            uniqueId={filters.uniqueId}
                        />
                        <Group align="flex-end" gap="sm" w="100%" wrap="nowrap">
                            <Stack gap="xs" w="100%">
                                {extraFiltersForm.values.sortEntries.map((entry, index) => (
                                    <Group align="flex-end" gap="sm" key={index} wrap="nowrap">
                                        <Select
                                            data={sortOptions}
                                            label={index === 0 ? t('common.sort') : ''}
                                            onChange={(value) =>
                                                extraFiltersForm.setFieldValue(
                                                    `sortEntries.${index}.field`,
                                                    value || '',
                                                )
                                            }
                                            searchable
                                            value={entry.field}
                                            width={200}
                                        />
                                        <Select
                                            data={orderSelectData}
                                            label={index === 0 ? t('common.sortOrder') : ''}
                                            onChange={(value) =>
                                                extraFiltersForm.setFieldValue(
                                                    `sortEntries.${index}.order`,
                                                    value === 'desc' ? 'desc' : 'asc',
                                                )
                                            }
                                            value={entry.order}
                                            width={125}
                                        />
                                        {extraFiltersForm.values.sortEntries.length > 1 && (
                                            <ActionIcon
                                                icon="minus"
                                                onClick={() =>
                                                    extraFiltersForm.removeListItem(
                                                        'sortEntries',
                                                        index,
                                                    )
                                                }
                                                variant="subtle"
                                            />
                                        )}
                                        {index ===
                                            extraFiltersForm.values.sortEntries.length - 1 && (
                                            <ActionIcon
                                                icon="plus"
                                                onClick={() =>
                                                    extraFiltersForm.insertListItem('sortEntries', {
                                                        field: '',
                                                        order: 'asc',
                                                    })
                                                }
                                                variant="subtle"
                                            />
                                        )}
                                    </Group>
                                ))}
                            </Stack>
                            <NumberInput
                                label={
                                    <Group align="center" gap="xs" wrap="nowrap">
                                        {t('common.limit')}
                                        <SegmentedControl
                                            data={[
                                                { label: '#', value: 'limit' },
                                                { label: '%', value: 'limitPercent' },
                                            ]}
                                            onChange={(value) =>
                                                extraFiltersForm.setFieldValue(
                                                    'limitMode',
                                                    value as 'limit' | 'limitPercent',
                                                )
                                            }
                                            size="xs"
                                            value={extraFiltersForm.values.limitMode}
                                        />
                                    </Group>
                                }
                                max={
                                    extraFiltersForm.values.limitMode === 'limitPercent'
                                        ? 100
                                        : undefined
                                }
                                min={
                                    extraFiltersForm.values.limitMode === 'limitPercent'
                                        ? 0
                                        : undefined
                                }
                                onChange={(value) => {
                                    const nextValue =
                                        value === '' || value == null ? undefined : Number(value);
                                    if (extraFiltersForm.values.limitMode === 'limitPercent') {
                                        extraFiltersForm.setFieldValue('limitPercent', nextValue);
                                    } else {
                                        extraFiltersForm.setFieldValue('limit', nextValue);
                                    }
                                }}
                                value={
                                    extraFiltersForm.values.limitMode === 'limitPercent'
                                        ? extraFiltersForm.values.limitPercent
                                        : extraFiltersForm.values.limit
                                }
                                width={75}
                            />
                        </Group>
                    </Stack>
                </ScrollArea>
            </Flex>
        );
    },
);
