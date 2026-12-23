import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, Link } from 'react-router';

import styles from './album-artist-detail-content.module.css';
import { ArtistSongTable } from './artist-song-table';

import { SONG_TABLE_COLUMNS } from '/@/renderer/components/item-list/item-table-list/default-columns';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { PlayActions } from '/@/renderer/features/shared/components/item-row-play-controls';
import {
    ListConfigMenu,
    SONG_DISPLAY_TYPES,
} from '/@/renderer/features/shared/components/list-config-menu';
import { searchLibraryItems } from '/@/renderer/features/shared/utils';
import { AppRoute } from '/@/renderer/router/routes';
import { useSettingsStore } from '/@/renderer/store/settings.store';
import { sortSongList } from '/@/shared/api/utils';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Grid } from '/@/shared/components/grid/grid';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';
import { LibraryItem, Song, SongListSort, SortOrder } from '/@/shared/types/domain-types';
import { ItemListKey, ListDisplayType } from '/@/shared/types/types';
const emptySongs: Song[] = [];
interface SectionProps {
    children: React.ReactNode;
    loading: boolean;
    order?: number;
    route:
        | AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_FAVORITE_SONGS
        | AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_TOP_SONGS;
    routeId: string;
    songs?: Song[];
    sort?: { sortBy: SongListSort; sortOrder: SortOrder };
    title: string;
    visible: boolean;
}

export function ArtistSongSection(props: SectionProps) {
    const { children, loading, order, songs = emptySongs, sort, visible } = props;
    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearchTerm] = useDebouncedValue(searchTerm, 300);

    const hasTable = useSettingsStore((state) => !!state.lists[ItemListKey.SONG]?.table);
    const filteredSongs = useMemo(() => {
        const matches = searchLibraryItems(songs, debouncedSearchTerm, LibraryItem.SONG);
        return sort ? sortSongList(matches, sort.sortBy, sort.sortOrder) : matches;
    }, [songs, debouncedSearchTerm, sort]);
    if (!visible || (!loading && !hasTable)) return null;
    return (
        <Grid.Col order={order} span={12}>
            <section>
                <Stack gap="md">
                    <SectionHeader {...props} />
                    {loading ? (
                        <Group justify="center" py="md">
                            <Spinner
                                container={
                                    props.route === AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_TOP_SONGS
                                }
                            />
                        </Group>
                    ) : (
                        <>
                            <Group gap="sm" w="100%">
                                <SearchField onChange={setSearchTerm} value={searchTerm} />
                                {children}
                                <ListConfigMenu
                                    displayTypes={[
                                        { hidden: true, value: ListDisplayType.GRID },
                                        ...SONG_DISPLAY_TYPES,
                                    ]}
                                    listKey={ItemListKey.SONG}
                                    optionsConfig={{
                                        table: {
                                            itemsPerPage: { hidden: true },
                                            pagination: { hidden: true },
                                        },
                                    }}
                                    tableColumnsData={SONG_TABLE_COLUMNS}
                                />
                            </Group>

                            <ArtistSongTable preview songs={filteredSongs} />
                        </>
                    )}
                </Stack>
            </section>
        </Grid.Col>
    );
}

function SearchField({ onChange, value }: { onChange: (value: string) => void; value: string }) {
    const { t } = useTranslation();
    return (
        <TextInput
            flex={1}
            leftSection={<Icon icon="search" />}
            onChange={(e) => onChange(e.target.value)}
            placeholder={t('common.search')}
            radius="xl"
            rightSection={
                value ? (
                    <ActionIcon
                        icon="x"
                        onClick={() => onChange('')}
                        size="sm"
                        variant="transparent"
                    />
                ) : null
            }
            styles={{
                input: {
                    background: 'transparent',
                    border: '1px solid rgba(255, 255, 255, 0.05)',
                },
            }}
            value={value}
        />
    );
}

function SectionHeader({
    loading,
    route,
    routeId,
    songs = emptySongs,
    title,
}: Pick<SectionProps, 'loading' | 'route' | 'routeId' | 'songs' | 'title'>) {
    const { t } = useTranslation();
    const player = usePlayer();
    return (
        <div className={styles.albumSectionTitle}>
            <Group>
                <TextTitle fw={700} order={3}>
                    {title}
                </TextTitle>
                {!loading && <Badge>{songs.length}</Badge>}
            </Group>
            <div className={styles.albumSectionDividerContainer}>
                <div className={styles.albumSectionDivider} />
                {songs.length > 0 && (
                    <Button
                        component={Link}
                        size="compact-md"
                        to={generatePath(route, {
                            albumArtistId: routeId,
                        })}
                        uppercase
                        variant="subtle"
                    >
                        {t('page.albumArtistDetail.viewAll')}
                    </Button>
                )}
                {songs.length > 0 && (
                    <PlayActions
                        disabled={loading}
                        onPlay={(type) => player.addToQueueByData(songs, type)}
                    />
                )}
            </div>
        </div>
    );
}
