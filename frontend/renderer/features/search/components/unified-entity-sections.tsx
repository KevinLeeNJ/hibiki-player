import clsx from 'clsx';
import { type KeyboardEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate } from 'react-router';

import styles from './unified-search-content.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { AppRoute } from '/@/renderer/router/routes';
import { Button } from '/@/shared/components/button/button';
import { type Album, type AlbumArtist, LibraryItem } from '/@/shared/types/domain-types';

const INITIAL_GRID_COUNT = 6;

export function UnifiedAlbumsSection({ albums }: { albums: Album[] }) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [expanded, setExpanded] = useState(false);

    if (albums.length === 0) return null;

    const visible = expanded ? albums : albums.slice(0, INITIAL_GRID_COUNT);
    const hasMore = albums.length > INITIAL_GRID_COUNT;

    return (
        <section className={styles.section} data-testid="search-section-albums">
            <div className={styles.sectionHeader}>
                <div className={styles.sectionTitleGroup}>
                    <h2 className={styles.sectionTitle}>
                        {t('entity.album', { count: 2, defaultValue: 'Albums' })}
                    </h2>
                    <span className={styles.sectionCount}>({albums.length})</span>
                </div>
                {hasMore && (
                    <Button
                        onClick={() => setExpanded((prev) => !prev)}
                        size="compact-xs"
                        variant="subtle"
                    >
                        {expanded
                            ? t('action.viewLess', { defaultValue: 'Show less' })
                            : t('action.viewMore', { defaultValue: 'View all' })}
                    </Button>
                )}
            </div>
            <div className={styles.cardGrid}>
                {visible.map((album) => (
                    <div
                        className={styles.entityCard}
                        key={album.id}
                        onClick={() =>
                            navigate(
                                generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, {
                                    albumId: album.id,
                                }),
                            )
                        }
                        onContextMenu={(event) => {
                            event.preventDefault();
                            void ContextMenuController.call({
                                cmd: { items: [album], type: LibraryItem.ALBUM },
                                event,
                            });
                        }}
                        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                navigate(
                                    generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, {
                                        albumId: album.id,
                                    }),
                                );
                            }
                        }}
                        role="button"
                        tabIndex={0}
                    >
                        <div className={styles.entityCover}>
                            <ItemImage
                                alt={album.name}
                                blurHash={album.blurHash}
                                id={album.imageId}
                                itemType={LibraryItem.ALBUM}
                                src={album.imageUrl}
                                thumbHash={album.thumbHash}
                                type="itemCard"
                            />
                        </div>
                        <span className={styles.entityTitle}>{album.name}</span>
                        <span className={styles.entitySubtitle}>
                            {album.albumArtistName ||
                                album.albumArtists.map((a) => a.name).join(', ')}
                        </span>
                    </div>
                ))}
            </div>
        </section>
    );
}

export function UnifiedArtistsSection({ artists }: { artists: AlbumArtist[] }) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [expanded, setExpanded] = useState(false);

    if (artists.length === 0) return null;

    const visible = expanded ? artists : artists.slice(0, INITIAL_GRID_COUNT);
    const hasMore = artists.length > INITIAL_GRID_COUNT;

    return (
        <section className={styles.section} data-testid="search-section-artists">
            <div className={styles.sectionHeader}>
                <div className={styles.sectionTitleGroup}>
                    <h2 className={styles.sectionTitle}>
                        {t('entity.artist', { count: 2, defaultValue: 'Artists' })}
                    </h2>
                    <span className={styles.sectionCount}>({artists.length})</span>
                </div>
                {hasMore && (
                    <Button
                        onClick={() => setExpanded((prev) => !prev)}
                        size="compact-xs"
                        variant="subtle"
                    >
                        {expanded
                            ? t('action.viewLess', { defaultValue: 'Show less' })
                            : t('action.viewMore', { defaultValue: 'View all' })}
                    </Button>
                )}
            </div>
            <div className={styles.cardGrid}>
                {visible.map((artist) => (
                    <div
                        className={styles.entityCard}
                        key={artist.id}
                        onClick={() =>
                            navigate(
                                generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                                    albumArtistId: artist.id,
                                }),
                            )
                        }
                        onContextMenu={(event) => {
                            event.preventDefault();
                            void ContextMenuController.call({
                                cmd: { items: [artist], type: LibraryItem.ALBUM_ARTIST },
                                event,
                            });
                        }}
                        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                navigate(
                                    generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                                        albumArtistId: artist.id,
                                    }),
                                );
                            }
                        }}
                        role="button"
                        tabIndex={0}
                    >
                        <div className={clsx(styles.entityCover, styles.entityCoverRound)}>
                            <ItemImage
                                alt={artist.name}
                                id={artist.imageId}
                                itemType={LibraryItem.ALBUM_ARTIST}
                                src={artist.imageUrl}
                                type="itemCard"
                            />
                        </div>
                        <span className={styles.entityTitle}>{artist.name}</span>
                        {artist.albumCount != null && (
                            <span className={styles.entitySubtitle}>
                                {t('entity.albumWithCount', { count: artist.albumCount })}
                            </span>
                        )}
                    </div>
                ))}
            </div>
        </section>
    );
}
