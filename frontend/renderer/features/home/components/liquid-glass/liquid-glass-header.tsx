import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import styles from './liquid-glass.module.css';

import { ItemImage } from '/@/renderer/components/item-image/item-image';
import { AppRoute } from '/@/renderer/router/routes';
import { usePlayerSong } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { LibraryItem } from '/@/shared/types/domain-types';

interface LiquidGlassHeaderProps {
    compact?: boolean;
}

function getGreetingPeriod(): 'afternoon' | 'evening' | 'morning' {
    const hour = new Date().getHours();
    if (hour < 12) return 'morning';
    if (hour < 18) return 'afternoon';
    return 'evening';
}

export const LiquidGlassHeader = ({ compact = false }: LiquidGlassHeaderProps) => {
    const { t } = useTranslation();
    const currentSong = usePlayerSong();
    const period = getGreetingPeriod();

    const quickLinks = [
        { icon: 'album' as const, label: t('page.albumList.title'), to: AppRoute.LIBRARY_ALBUMS },
        { icon: 'itemSong' as const, label: t('page.trackList.title'), to: AppRoute.LIBRARY_SONGS },
        {
            icon: 'artist' as const,
            label: t('page.albumArtistList.title'),
            to: AppRoute.LIBRARY_ALBUM_ARTISTS,
        },
        { icon: 'playlist' as const, label: t('page.home.playlists'), to: AppRoute.PLAYLISTS },
        { icon: 'favorite' as const, label: t('page.favorites.title'), to: AppRoute.FAVORITES },
    ];

    return (
        <header className={clsx(styles.headerBar, compact && styles.headerBarCompact)}>
            <div className={styles.greetingBlock}>
                {!compact && (
                    <span className={styles.greetingEyebrow}>
                        {period === 'morning'
                            ? t('page.home.morningSession', { defaultValue: 'MORNING SESSION' })
                            : period === 'afternoon'
                              ? t('page.home.afternoonListening', {
                                    defaultValue: 'AFTERNOON LISTENING',
                                })
                              : t('page.home.eveningLounge', { defaultValue: 'EVENING LOUNGE' })}
                    </span>
                )}
                {compact ? (
                    <h2 className={styles.greetingTitleCompact}>{t('page.home.title')}</h2>
                ) : (
                    <h1 className={styles.greetingTitle}>{t('page.home.title')}</h1>
                )}
            </div>

            <nav
                aria-label={t('page.home.title')}
                className={clsx(styles.quickNavPills, compact && styles.quickNavPillsCompact)}
            >
                {quickLinks.map((item) => (
                    <Link className={styles.glassPill} key={item.to} to={item.to}>
                        <Icon icon={item.icon} size="sm" />
                        <span>{item.label}</span>
                    </Link>
                ))}

                {currentSong && (
                    <Link
                        className={clsx(styles.glassPill, styles.nowPlayingPill)}
                        to={AppRoute.NOW_PLAYING}
                    >
                        <div className={styles.nowPlayingThumb}>
                            <ItemImage
                                enableDebounce={false}
                                enableViewport={false}
                                id={currentSong.imageId}
                                itemType={LibraryItem.SONG}
                                type="table"
                            />
                        </div>
                        <div className={styles.nowPlayingMeta}>
                            <span className={styles.nowPlayingTitle}>{currentSong.name}</span>
                            <span className={styles.nowPlayingArtist}>
                                {currentSong.artistName || currentSong.albumArtistName}
                            </span>
                        </div>
                    </Link>
                )}
            </nav>
        </header>
    );
};
