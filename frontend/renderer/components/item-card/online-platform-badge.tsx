import type { OnlinePlatformSource } from '/@/renderer/features/artists/api/merge-streaming';

import clsx from 'clsx';
import { useTranslation } from 'react-i18next';

import styles from './online-platform-badge.module.css';

import { type AppIconSelection, Icon } from '/@/shared/components/icon/icon';

const PLATFORM_META: Record<
    OnlinePlatformSource,
    { fallbackLabel: string; icon: AppIconSelection; labelKey: string }
> = {
    bili: {
        fallbackLabel: 'Bilibili',
        icon: 'brandBilibili',
        labelKey: 'setting.onlineSearch.platforms.bili',
    },
    kg: {
        fallbackLabel: 'Kugou',
        icon: 'brandKugou',
        labelKey: 'setting.onlineSearch.platforms.kg',
    },
    kw: {
        fallbackLabel: 'Kuwo',
        icon: 'brandKuwo',
        labelKey: 'setting.onlineSearch.platforms.kw',
    },
    lastfm: {
        fallbackLabel: 'Last.fm',
        icon: 'brandLastfm',
        labelKey: 'setting.onlineSearch.platforms.lastfm',
    },
    mg: {
        fallbackLabel: 'Migu',
        icon: 'brandMigu',
        labelKey: 'setting.onlineSearch.platforms.mg',
    },
    tx: {
        fallbackLabel: 'QQ Music',
        icon: 'brandQqMusic',
        labelKey: 'setting.onlineSearch.platforms.tx',
    },
    wy: {
        fallbackLabel: 'NetEase',
        icon: 'brandNetease',
        labelKey: 'setting.onlineSearch.platforms.wy',
    },
};

export interface OnlinePlatformBadgeProps {
    className?: string;
    isRound?: boolean;
    platform: OnlinePlatformSource;
    variant?: 'compact' | 'default' | 'poster';
}

export const OnlinePlatformBadge = ({
    className,
    isRound,
    platform,
    variant = 'poster',
}: OnlinePlatformBadgeProps) => {
    const { t } = useTranslation();
    const meta = PLATFORM_META[platform];
    const label = t(meta.labelKey, { defaultValue: meta.fallbackLabel });

    return (
        <span
            aria-label={label}
            className={clsx(
                styles.badge,
                {
                    [styles.compact]: variant === 'compact',
                    [styles.round]: isRound,
                },
                className,
            )}
            data-online-platform={platform}
            data-testid="online-platform-badge"
            title={label}
        >
            <Icon icon={meta.icon} size={variant === 'compact' ? 12 : 13} />
        </span>
    );
};
