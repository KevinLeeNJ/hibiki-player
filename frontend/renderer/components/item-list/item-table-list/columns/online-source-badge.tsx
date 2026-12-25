import type { OnlineSearchRow } from '/@/renderer/features/search/utils/streaming-track-to-song';
import type { StreamingPlatform } from '/@/shared/backend/streaming';

import { useTranslation } from 'react-i18next';

import { getOnlinePlatform } from '/@/renderer/features/artists/api/merge-streaming';
import { type AppIconSelection, Icon } from '/@/shared/components/icon/icon';

export const ONLINE_PLATFORM_LABELS: Record<StreamingPlatform, string> = {
    bili: 'setting.onlineSearch.platforms.bili',
    kg: 'setting.onlineSearch.platforms.kg',
    kw: 'setting.onlineSearch.platforms.kw',
    mg: 'setting.onlineSearch.platforms.mg',
    tx: 'setting.onlineSearch.platforms.tx',
    wy: 'setting.onlineSearch.platforms.wy',
};

export const ONLINE_PLATFORM_ICONS: Record<StreamingPlatform, AppIconSelection> = {
    bili: 'brandBilibili',
    kg: 'brandKugou',
    kw: 'brandKuwo',
    mg: 'brandMigu',
    tx: 'brandQqMusic',
    wy: 'brandNetease',
};

export function OnlineSourceIconBadge({
    item,
}: {
    item?: null | { _serverId?: null | string; id?: null | string };
}) {
    const { t } = useTranslation();
    const row = item as null | Partial<OnlineSearchRow>;
    const track = row?._onlineTrack;
    const platform = track?.platform ?? getOnlinePlatform(item);

    if (!platform || platform === 'lastfm') {
        return null;
    }

    const qualitySummary = track?.qualities?.map((q) => q.label).join(' · ');
    const title = [t(ONLINE_PLATFORM_LABELS[platform]), qualitySummary].filter(Boolean).join(' — ');

    return (
        <span
            aria-label={title}
            data-online-platform={platform}
            style={{
                alignItems: 'center',
                display: 'inline-flex',
                flexShrink: 0,
                marginRight: '0.35rem',
                opacity: 0.72,
                verticalAlign: '-0.125em',
            }}
            title={title}
        >
            <Icon icon={ONLINE_PLATFORM_ICONS[platform]} size={13} />
        </span>
    );
}
