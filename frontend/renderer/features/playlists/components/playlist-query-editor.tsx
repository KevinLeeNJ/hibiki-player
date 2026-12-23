import type { UseSuspenseQueryResult } from '@tanstack/react-query';

import { openModal } from '@mantine/modals';
import { forwardRef, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { editorSortFields } from './playlist-query';

import {
    PlaylistQueryBuilder,
    PlaylistQueryBuilderRef,
} from '/@/renderer/features/playlists/components/playlist-query-builder';
import { convertQueryGroupToNDQuery } from '/@/renderer/features/playlists/utils';
import { JsonPreview } from '/@/renderer/features/shared/components/json-preview';
import { Box } from '/@/shared/components/box/box';
import { Button } from '/@/shared/components/button/button';
import { Flex } from '/@/shared/components/flex/flex';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { JsonInput } from '/@/shared/components/json-input/json-input';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';

export interface PlaylistQueryEditorProps {
    detailQuery: UseSuspenseQueryResult<any, Error>;
    playlistId: string;
}

export type PlaylistQueryEditorRef = { getFiltersForSave: () => null | SaveArgs };
type AppliedJsonState = {
    limit?: number;
    limitPercent?: number;
    query: Record<string, any>;
    sort?: string;
};

type EditorMode = 'builder' | 'json';

type SaveArgs = {
    extraFilters: ReturnType<PlaylistQueryBuilderRef['getFilters']>['extraFilters'];
    filter: Record<string, any>;
};

const serializeRules = ({ extraFilters: { limit, limitPercent, sortBy }, filter }: SaveArgs) => ({
    ...filter,
    ...(limit != null && { limit }),
    ...(limitPercent != null && { limitPercent }),
    ...(sortBy?.[0] && { sort: sortBy[0] }),
});

const parseRulesJsonToSaveArgs = (parsed: Record<string, any>): SaveArgs => {
    const rootKey = parsed.all ? 'all' : 'any';
    const filter = rootKey in parsed ? { [rootKey]: parsed[rootKey] } : { all: [] };
    return {
        extraFilters: {
            ...(parsed.limit != null && { limit: parsed.limit }),
            ...(parsed.limitPercent != null && { limitPercent: parsed.limitPercent }),
            ...(parsed.sort != null && { sortBy: [parsed.sort] }),
        },
        filter,
    };
};

export const PlaylistQueryEditor = forwardRef<PlaylistQueryEditorRef, PlaylistQueryEditorProps>(
    ({ detailQuery, playlistId }, ref) => {
        const { t } = useTranslation();
        const queryBuilderRef = useRef<PlaylistQueryBuilderRef>(null);

        const [editorMode, setEditorMode] = useState<EditorMode>('builder');
        const [jsonText, setJsonText] = useState('');
        const [appliedJsonState, setAppliedJsonState] = useState<AppliedJsonState | null>(null);

        const readBuilder = useCallback((): null | SaveArgs => {
            const filters = queryBuilderRef.current?.getFilters();
            return filters
                ? {
                      extraFilters: filters.extraFilters,
                      filter: convertQueryGroupToNDQuery(filters.filters),
                  }
                : null;
        }, []);

        const getFiltersForSave = useCallback((): null | SaveArgs => {
            if (editorMode === 'json') {
                try {
                    return parseRulesJsonToSaveArgs(JSON.parse(jsonText));
                } catch {
                    toast.error({ message: t('error.invalidJson') });
                    return null;
                }
            }
            return readBuilder();
        }, [editorMode, jsonText, readBuilder, t]);

        useImperativeHandle(ref, () => ({ getFiltersForSave }), [getFiltersForSave]);

        const openPreviewModal = useCallback(() => {
            const payload = getFiltersForSave();
            if (!payload) return;
            openModal({
                children: <JsonPreview value={serializeRules(payload)} />,
                size: 'xl',
                title: t('common.preview'),
            });
        }, [getFiltersForSave, t]);

        const appliedQuery = appliedJsonState?.query;
        const detailQueryRules = detailQuery?.data?.rules;
        const effectiveQuery = useMemo(
            () =>
                appliedQuery ??
                (detailQueryRules?.all
                    ? { all: detailQueryRules.all }
                    : detailQueryRules?.any
                      ? { any: detailQueryRules.any }
                      : detailQueryRules),
            [appliedQuery, detailQueryRules],
        );
        const effectiveLimit = appliedJsonState?.limit ?? detailQuery?.data?.rules?.limit;
        const effectiveLimitPercent =
            appliedJsonState?.limitPercent ?? detailQuery?.data?.rules?.limitPercent;

        const appliedSort = appliedJsonState?.sort;

        const sort = detailQueryRules?.sort;
        const order = detailQueryRules?.order || 'asc';
        const effectiveSortBy = useMemo(
            () => (appliedSort ? [appliedSort] : editorSortFields(sort, order)),
            [appliedSort, sort, order],
        );
        const effectiveSortOrder = appliedSort
            ? appliedSort.startsWith('-')
                ? 'desc'
                : 'asc'
            : typeof sort === 'string' && sort.startsWith('-')
              ? 'desc'
              : order;

        const handleEditorModeChange = useCallback(
            (value: string) => {
                const nextMode = value as EditorMode;
                if (nextMode === 'json') {
                    const filters = readBuilder();
                    if (filters) {
                        setJsonText(JSON.stringify(serializeRules(filters), null, 2));
                    } else {
                        const fallback: Record<string, any> = effectiveQuery
                            ? { ...effectiveQuery }
                            : { all: [] };
                        if (effectiveLimit != null) fallback.limit = effectiveLimit;
                        if (effectiveLimitPercent != null)
                            fallback.limitPercent = effectiveLimitPercent;
                        if (effectiveSortBy?.[0]) fallback.sort = effectiveSortBy[0];
                        if (!fallback.sort) fallback.sort = '+dateAdded';
                        setJsonText(JSON.stringify(fallback, null, 2));
                    }
                    setEditorMode('json');
                } else {
                    if (editorMode === 'json') {
                        try {
                            const parsed = JSON.parse(jsonText) as Record<string, any>;
                            const rootKey = parsed.all ? 'all' : 'any';
                            if (!parsed[rootKey] || !Array.isArray(parsed[rootKey])) {
                                throw new Error('Invalid rules structure');
                            }
                            setAppliedJsonState({
                                limit: parsed.limit,
                                limitPercent: parsed.limitPercent,
                                query: { [rootKey]: parsed[rootKey] },
                                sort: parsed.sort,
                            });
                        } catch {
                            toast.error({
                                message: t('error.invalidJson'),
                            });
                            return;
                        }
                    }
                    setEditorMode('builder');
                }
            },
            [
                editorMode,
                readBuilder,
                effectiveLimit,
                effectiveLimitPercent,
                effectiveQuery,
                effectiveSortBy,
                jsonText,
                t,
            ],
        );

        return (
            <div
                className="query-editor-container"
                style={{ borderTop: '1px solid var(--theme-colors-border)' }}
            >
                <Stack gap={0} h="100%" mah="30dvh" p="sm" w="100%">
                    <Group justify="space-between" wrap="nowrap">
                        <Group gap="sm" wrap="nowrap">
                            <Text fw={500}>{t('form.queryEditor.title')}</Text>
                            <SegmentedControl
                                data={[
                                    {
                                        label: (
                                            <Flex>
                                                <Icon icon="queryBuilder" />
                                            </Flex>
                                        ),
                                        value: 'builder',
                                    },
                                    {
                                        label: (
                                            <Flex>
                                                <Icon icon="json" />
                                            </Flex>
                                        ),
                                        value: 'json',
                                    },
                                ]}
                                onChange={handleEditorModeChange}
                                size="xs"
                                value={editorMode}
                            />
                        </Group>
                        <Button onClick={openPreviewModal} size="sm" variant="subtle">
                            {t('common.preview')}
                        </Button>
                    </Group>
                    <Box
                        py="md"
                        style={{
                            display: 'flex',
                            flex: 1,
                            minHeight: 0,
                            overflow: 'hidden',
                        }}
                    >
                        {editorMode === 'builder' ? (
                            <PlaylistQueryBuilder
                                key={JSON.stringify(appliedJsonState ?? detailQuery?.data?.rules)}
                                limit={effectiveLimit}
                                limitPercent={effectiveLimitPercent}
                                playlistId={playlistId}
                                query={effectiveQuery}
                                ref={queryBuilderRef}
                                sortBy={effectiveSortBy}
                                sortOrder={effectiveSortOrder}
                            />
                        ) : (
                            <ScrollArea style={{ flex: 1, minHeight: 0 }}>
                                <JsonInput
                                    autosize
                                    minRows={8}
                                    onChange={(value) => setJsonText(value)}
                                    placeholder='{ "all": [], "limit": 100, "sort": "+dateAdded" }'
                                    size="lg"
                                    spellCheck={false}
                                    style={{
                                        flex: 1,
                                        minHeight: 0,
                                    }}
                                    value={jsonText}
                                />
                            </ScrollArea>
                        )}
                    </Box>
                </Stack>
            </div>
        );
    },
);

PlaylistQueryEditor.displayName = 'PlaylistQueryEditor';
