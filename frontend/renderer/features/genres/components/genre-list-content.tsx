import { useQuery, UseSuspenseQueryOptions } from '@tanstack/react-query';
import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '/@/renderer/api';
import { genresQueries } from '/@/renderer/features/genres/api/genres-api';
import { useGenreListFilters } from '/@/renderer/features/genres/hooks/use-genre-list-filters';
import { useLibraryClassificationCount } from '/@/renderer/features/recommendation/classification-store';
import { getRecommendationGenres } from '/@/renderer/features/recommendation/recommendation-client';
import { openSettingsModal } from '/@/renderer/features/settings/utils/open-settings-modal';
import { LibraryList } from '/@/renderer/features/shared/components/library-list-view';
import {
    ItemListSettings,
    useCurrentServer,
    useListSettings,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Center } from '/@/shared/components/center/center';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { LibraryItem, ServerType } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const listKey = ItemListKey.GENRE;

export function GenreListContent() {
    const settings = useListSettings(listKey);
    return (
        <Suspense fallback={<Spinner container />}>
            <GenreListView {...settings} />
        </Suspense>
    );
}

function GenreEmptyState() {
    const { t } = useTranslation();
    const { setSettings } = useSettingsStoreActions();

    const handleGoToAnalysis = () => {
        setSettings({ tab: 'playback' });
        openSettingsModal();
    };

    return (
        <Center h="100%" mih={320} p="xl">
            <Stack align="center" gap="md" maw={440} ta="center">
                <Icon color="muted" icon="audioLines" size="3xl" />
                <Text fw={600} size="lg">
                    {t('genreUi.emptyTitle')}
                </Text>
                <Text isMuted size="sm">
                    {t('genreUi.emptyDescription')}
                </Text>
                <Button onClick={handleGoToAnalysis} variant="filled">
                    {t('action.goToAudioAnalysis')}
                </Button>
            </Stack>
        </Center>
    );
}

function GenreListView(settings: ItemListSettings) {
    const server = useCurrentServer();
    const serverId = server?.id ?? '';
    const { query } = useGenreListFilters();
    const itemsPerPage = settings.itemsPerPage ?? 100;
    const classificationCount = useLibraryClassificationCount(serverId);

    const classifiedQuery = useQuery({
        enabled: Boolean(serverId),
        queryFn: () => getRecommendationGenres(serverId, server?.type ?? ServerType.LOCAL),
        queryKey: ['recommendation', 'genres', serverId, server?.type, classificationCount],
        staleTime: 1000 * 30,
    });

    if (classifiedQuery.isSuccess && (classifiedQuery.data?.length ?? 0) === 0) {
        return <GenreEmptyState />;
    }

    const listCountQuery = genresQueries.listCount({
        query,
        serverId,
    }) as UseSuspenseQueryOptions<number, Error, number, readonly unknown[]>;

    return (
        <LibraryList
            key={`${serverId}:${classificationCount}`}
            listKey={listKey}
            loader={{
                eventKey: listKey,
                itemsPerPage,
                itemType: LibraryItem.GENRE,
                listCountQuery,
                listQueryFn: api.controller.getGenreList,
                query,
                serverId,
            }}
            settings={settings}
        />
    );
}
